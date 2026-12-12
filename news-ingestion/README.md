# news-ingestion

BrandFit module 3 — **News Ingestion & Live Feed**.

Fetches news about tracked creators from trusted sources only, stores it locally in a
standardized format, and feeds that store to the UI and to Data Processing
(graph / cluster / CAZIER risk profile).

Full architecture rationale: [Wire Room](https://claude.ai/artifact/7iS9dgQuvb3Qho9ms49e58)

---

## What this module is for

BrandFit vets influencers and artists before a brand or label partners with them.
Transcripts tell you what a creator said; **news tells you what the world said about
them**. This module is the second half of that evidence base.

It answers one question for every tracked creator, on demand and continuously:

> What has the trusted press published about this person in the last two months,
> and what came out in the last five minutes?

It does **not** score risk, cluster, or decide anything. It produces evidence with
provenance. Judgement happens downstream.

---

## Where it sits

```
influencer-monitoring ──┐
video-transcription ────┤
                        ├──► DATA PROCESSING ──► UI
news-ingestion ─────────┘    graph / cluster
   (this module)              CAZIER risk profile
```

The arrow out of this module is **not a function call or an HTTP API**. It is a
directory of files:

```
news-ingestion/data/  ◄── we are the only writer
                      ◄── UI reads it
                      ◄── Data Processing reads it
```

That is the whole integration. Data Processing can be Python, the UI can be
Next.js, and neither needs to import our code, run our runtime, or wait for our
server to be up.

---

## The two rules that explain every design decision

### 1. Files are the truth. SQLite is a cache you may delete.

Every article is one line of JSON on disk. The SQLite index exists only to answer
*"have I seen this URL?"* and *"what's new since `t`?"* quickly, and
`npm run reindex` rebuilds it from the JSONL.

Consequences worth knowing:

- No teammate is ever blocked by a corrupted database.
- Data Processing reads our output in one line:
  `pd.read_json("data/articles/example-artist-one/2026-12.jsonl", lines=True)`
- You can zip `data/` and hand it to someone. It works on their machine.
- The index uses Node's **built-in `node:sqlite`** — no native build, no Visual
  Studio toolchain on Windows. (This is why `better-sqlite3` is not a dependency.)

### 2. Forty outlets reprinting one wire story is **one** event, not forty.

This is the most valuable thing this module does for the risk profile.

Syndication is the default state of entertainment news — one label statement
becomes 40 near-identical articles within six hours. If we hand those over as 40
rows, **every downstream risk score inflates by an order of magnitude on volume
alone**, and the graph module clusters noise instead of signal.

So we assign a `cluster_id` at ingest, before anything leaves this module. Verified
end to end: ingesting the Reuters wire fixture then the Billboard reprint yields
**2 articles in 1 cluster** (Jaccard 0.547), with the tier-2 reprint correctly not
taking canonicality from the tier-1 wire.

> **Data Processing: count `dedup.cluster_id`, not rows.**

---

## Layout

```
news-ingestion/
├── config/                   hand-written, REVIEWED, in git
│   ├── sources.yaml          the trusted allowlist — deny by default
│   └── entities.yaml         tracked creators + aliases + query terms
│
├── src/
│   ├── schema.ts             THE CONTRACT. zod schemas + SCHEMA_VERSION
│   ├── paths.ts              the on-disk layout, expressed once as code
│   ├── store.ts              the only writer. append() and atomic()
│   ├── config.ts             loads + validates yaml; builds the trust gate
│   ├── adapters/types.ts     SourceAdapter — the discovery boundary
│   ├── index/seen.ts         the rebuildable cache (node:sqlite)
│   ├── pipeline/
│   │   ├── ingest.ts         ingestOne() — the nine stages composed
│   │   ├── url.ts            01 canonicalize
│   │   ├── fetch.ts          04 fetch: robots, backoff, per-domain queue
│   │   ├── extract.ts        05 extract: JSON-LD → extractor → OpenGraph
│   │   ├── neardup.ts        06 simhash + MinHash/Jaccard clustering
│   │   ├── match.ts          07 alias matching with character offsets
│   │   └── media.ts          08 content-addressed images
│   └── scripts/              CLI entry points
│
├── fixtures/articles/        hand-made valid records; the contract's test
├── fixtures/html/            saved pages for offline pipeline runs
└── data/                     GENERATED. git-ignored. rebuildable.
    ├── articles/<entity_id>/<YYYY-MM>.jsonl
    ├── media/<ab>/<sha256>.jpg + .json sidecar
    ├── raw/<ab>/<id>.html.gz
    ├── index/seen.sqlite  (cache)  +  feed.jsonl  (the UI tails this)
    ├── state/cursors.json + backfill.json
    ├── quarantine/<YYYY-MM>.jsonl   untrusted source, kept for review
    └── dlq/<YYYY-MM>.jsonl          a stage threw; replayable
```

Why these specific choices:

| Choice | Reason |
|---|---|
| JSONL, not file-per-article | 60 days × 40 creators is tens of thousands of files; Windows directory enumeration and git both suffer. Appending a line is atomic under `O_APPEND` for a single writer. |
| Partitioned by **publish** month | "Last 2 months" becomes a two-file read instead of a full scan — exactly the query Data Processing issues. |
| Images content-addressed by sha256 | The same promo photo appears in 30 syndicated copies. Hashing bytes dedupes for free, so re-running the backfill writes zero new image data. |
| `raw/` keeps gzipped HTML | Extraction logic always needs a second pass. Without it, improving the extractor means re-crawling 60 days — rude to publishers, and some URLs will be gone. |
| `quarantine/`, never a silent drop | "Trusted sources only" is a filter **plus** an auditable reject pile. When a story is missing from the demo you can prove why in one `grep`. |

---

## How ingestion works

Backfill and live ingestion differ **only in how a URL is discovered**. Everything
after that is one shared code path.

```
   DISCOVERY                       SHARED PIPELINE              OUTPUT
┌─────────────────┐
│ GNewsAdapter    │  60d, once  ┐
├─────────────────┤             │                         ┌─ articles/*.jsonl
│ RssAdapter      │  forever    ├──►  ingestOne()  ──────►├─ media/<sha256>
├─────────────────┤             │     01..09              └─ index/feed.jsonl
│ SitemapAdapter  │  fallback   ┘
└─────────────────┘
```

That boundary is the insurance policy on the vendor question: if the news API caps
free history at 30 days, or the key dies mid-demo, you write **one adapter** and
the store, the schema and both consumer modules are untouched.

### The nine stages

| # | Stage | What it does, and the trap it avoids |
|---|---|---|
| 01 | `canonicalize` | Strip `utm_*`/`fbclid`, resolve redirects, honor `rel=canonical`. `id = sha256(canonical_url)`. **Root cause of most duplicate rows if wrong** — the same story arrives with three query strings from three paths. |
| 02 | `trust` | Registrable-domain match via public-suffix list, **not substring**. `reuters.com.evil.co` must fail, `uk.reuters.com` must pass; `includes()` gets both wrong. |
| 03 | `seen` | Exact-id index hit → done, zero network. This is what makes backfill idempotent. |
| 04 | `fetch` | `robots.txt`, identifying UA, timeout, backoff on 429/5xx, per-domain concurrency 2. Writes `raw/` **before** parsing. |
| 05 | `extract` | `@extractus/article-extractor`, falling back to JSON-LD `NewsArticle` then OpenGraph. Records a confidence score — extraction is not binary. |
| 06 | `neardup` | 3-gram Jaccard (MinHash K=64) ≥ 0.35 → `cluster_id`, behind a simhash pre-filter. **The stage that protects every downstream score** — see the calibration note below. |
| 07 | `match` | Alias matching, diacritic-folded, word-boundary anchored, gated by `requires_context`. Emits character **offsets**, not a boolean. |
| 08 | `media` | Download lead + inline images, cap dims with `sharp`, hash bytes, write once. Skips SVG and anything under ~10KB (tracking pixels). |
| 09 | `persist` | zod-validate → append to month partition → update index → append `FeedEvent`. |

### Historical backfill (60 days, run first)

```bash
npm run backfill -- --days 60
```

No API key. The primary path is **each publisher's own sitemap** — its complete,
dated list of everything it published — walked in two steps:

1. **Walk.** List every article URL in the window. Only sitemap XML is fetched, and
   the period a child sitemap covers is read from its *name*, so an archive is cheap:
   HotNews exposes 8,324 daily sitemaps and exactly 63 are requested. The result is
   cached on disk as the **URL index** (`data/index/urls/<source>.jsonl`).
2. **Match.** Keep the URLs whose slug or news title names a tracked creator, as whole
   tokens (`selly` matches `/selly-a-anuntat-…`, never `/miselly-…`). Only those go to
   the pipeline.

Measured on the first full run: **141,285 article URLs** from 19 sources indexed in
about a minute, of which **19** named a creator. Fetching all 141,285 to find those 19
would have taken hours and hammered every outlet on the list.

Step 2 is a deliberate trade: a creator named only deep in a body is not found this
way. That is the "passing mention" the relevance gate would label as not-their-story
anyway, so the cheap filter and the expensive gate agree on what matters. Two
complements cover full text: the search feed of any outlet that has a real one
(`--probe` tells you which), and a news API if `NEWS_API_KEY` is ever set. Nothing
depends on either.

- **Walk once, match many.** A creator added tomorrow, or a corrected name, is another
  filter over the cached index — seconds, not a re-crawl. The UI's search uses it too.
- **Resumable.** Each source is a checkpointed cell in `state/backfill.json`, written
  only after that source's own articles are stored. The key carries a fingerprint of
  the roster, so changing a name re-runs the match without re-walking anything.
- **Sitemap shapes handled** (all seen on the configured sources): month-named,
  day-in-query-string, quarter-named, numbered with `<lastmod>`, Google News sitemaps,
  gzip. Undated indexes with thousands of children (Adevărul has 7,121) are not crawled
  blind; their news sitemap is used instead.

### Live feed (runs forever)

```bash
npm run live
```

- One long-lived worker, one scheduler. Poll interval comes from tier
  (t1 = 2 min, t2 = 5 min, t3 = 15 min) with jitter.
- **Conditional requests are the whole trick.** Stored `ETag` / `If-Modified-Since`
  means an unchanged feed costs a `304` and almost no bandwidth. That is what makes
  2-minute polling of 50 sources reasonable rather than abusive.
- RSS carries only ~20–50 recent items — *days* of history, not months. That is
  precisely why backfill is a separate sitemap-driven job. Don't make one mechanism do both.
- `npm start` runs the 60-day backfill and then stays up as this watcher.
- **Appending to `index/feed.jsonl` is the notification.** The UI tails that one file.
  No websocket, no API, no access to our internals.

---

## How the other modules consume it

### Data Processing (Python)

```python
import pandas as pd, pathlib

# 1. Everything about one creator in the last two months
months = ["2026-11", "2026-12"]
df = pd.concat([
    pd.read_json(p, lines=True)
    for m in months
    if (p := pathlib.Path(f"news-ingestion/data/articles/example-artist-one/{m}.jsonl")).exists()
])

# 2. ALWAYS collapse syndication before counting anything.
#    Keeping only cluster canonicals turns 40 reprints back into 1 event.
events = df[df["dedup"].apply(lambda d: d["is_canonical_in_cluster"])].copy()

# 3. Weight by source trust; opinion is not reporting
TIER_WEIGHT = {1: 1.0, 2: 0.75, 3: 0.4}
events["weight"] = events.apply(
    lambda r: TIER_WEIGHT[r["source"]["tier"]] * (0.5 if r["quality"]["is_opinion"] else 1.0),
    axis=1,
)

# 4. Score the sentence around the name, not the whole article
for _, row in events.iterrows():
    for m in row["mentions"]:
        for start, end in m["offsets"]:
            window = row["body_text"][max(0, start - 300): end + 300]
            ...  # sentiment / risk classification on `window`
```

**The four fields to depend on:**

| Field | Why |
|---|---|
| `dedup.cluster_id` | Collapse syndication before counting. Non-negotiable. |
| `mentions[].offsets` | Score the sentence around the name. An article mentioning the artist in paragraph 14 is not a story about the artist. |
| `source.tier` + `quality.is_opinion` | Trust weighting. A tier-1 wire report and a tier-3 blog op-ed must not carry equal weight in a risk profile about a real person. |
| `published_at` | UTC with offset, always. The time axis for every trend, spike and cluster. |

### UI (live feed)

Tail one file; each line is a `FeedEvent` with everything a feed card needs:

```ts
// data/index/feed.jsonl — newest last
{ article_id, entity_ids, cluster_id, is_new_cluster, title,
  source_id, tier, published_at, appended_at, article_path }
```

Render `is_new_cluster: true` as a new story and `false` as "+N more outlets" on the
existing one — that single flag turns a firehose into a readable feed.

Then read `article_path` for the full record when a card is opened.

> **Display rule: full text is stored for analysis, never republished.** Show
> headline, excerpt, image and an outbound link — not `body_text`. Cheap to decide
> now, awkward to retrofit.

---

## Commands

First run, in this order:

```bash
cd news-ingestion
npm install                     # no native build needed (uses node:sqlite)
npm run validate                # config + trust gate + fixtures
npm run backfill -- --days 60   # 1. history: populates data/ for the team
npm run live                    # 2. then stay up and append what is published
# or both in sequence:
npm start
```

Everything else:

```bash
npm test             # offline checks: sitemap dates, name matching, relevance gate
npm run typecheck    # tsc --noEmit
npm run roster       # regenerate config/entities.yaml from tools/download/accounts.txt
npm run roster -- --check        # exit 1 if the two lists disagree (use after a merge)
npm run names                    # give handle-only creators their press names, one by one
npm run names -- --all           # ...and review names taken from profiles (unverified)
npm run names -- --list          # every creator, name status, stored stories
npm run names -- --set coloab=-  # "no press name": track the handle only

npm run signals                          # TF-IDF + sentiment per article (local, free)
npm run signals -- --show selly          # ...and list one creator's articles by salience
npm run signals -- --show selly --sort sentiment

npm run brief -- --entity selly --dry-run   # what the AI would read, and the cost
npm run brief -- --entity selly             # the press brief (one API call)
npm run brief -- --all                      # every creator with coverage (≈ $2.40 today)
npm run brief -- --rescore                  # re-rate from config/categories.yaml, no API

npm run backfill -- --probe      # what each source exposes: sitemaps, search feeds
npm run backfill -- --dry-run    # walk + match, report per creator, ingest nothing
npm run backfill -- --refresh    # re-walk sitemaps even if the URL index is fresh
npm run backfill -- --entity selly --source cancan
npm run backfill -- --reset      # forget checkpoints and sweep again

npm run live -- --once           # one sweep of every feed, then exit
npm run live -- --once --dry-run # feed health check: which feeds respond
npm run live -- --source digi24

npm run query                             # every creator, with counts
npm run query -- --entity selly           # one creator's stories (subject only)
npm run query -- --entity selly --all --json   # everything, as JSON Lines

npm run ingest -- <url>              # one URL through all nine stages, verbosely
npm run ingest -- <url> --html <f>   # replay from saved HTML, no network
npm run ui                           # the local inspector on :4321
npm run reindex                      # rebuild index/ from articles/ — proves rule 1
```

Every script declared in `package.json` exists and runs. (For a while `reindex` and
`query` were declared and referenced in these docs without having been written; both
are real now.)

---

### Feed health, measured

`npm run live -- --once --dry-run` is the audit for `sources.yaml`. Run against the first
draft it found 3 of 10 feeds dead, which is why the config now says `rss: []` for three
tier-1 sources:

| Source | Finding | Resolution |
|---|---|---|
| Reuters | `404` — public RSS retired | domain + sitemap only; contributes nothing live |
| AP | `403` via an rsshub proxy | domain only — we will not trust a third party for AP content |
| Agerpres | connection fails | domain only until someone confirms the real feed path |

Three Romanian feeds that *do* respond were added in their place (`mediafax` t1,
`adevarul` t2, `libertatea` t3), which directly addresses the ro-language coverage gap.
Libertatea is tabloid-leaning and sits at tier 3 deliberately: included for **coverage**,
discounted for **trust** (weight 0.40), so it can surface a story without driving a risk
score on its own.

Current state: **10 live feeds, 0 errors**, and on the second sweep 4 of them answered
`304 Not Modified` — the conditional-request path working, which is what makes 2-minute
polling defensible.

### Why stage 06 is Jaccard, not simhash

The textbook recipe is simhash with Hamming ≤ 3. Measured on the fixtures (a wire
story and a realistic reprint of it), that recipe **misses the reprint completely**:

| metric | reprint | unrelated articles |
|---|---|---|
| simhash / 3-gram, Hamming | 14 | 24 – 35 |
| simhash / unigram, Hamming | 7 | 24 – 33 |
| **Jaccard over 3-grams** | **0.586** | **0.000 – 0.014** |

Syndicated copy is lightly rewritten, and one changed word moves three shingles, so
bit-level distance degrades fast on short articles. Retuning Hamming to ~20 would
catch it, but 14-vs-24 is a thin margin to hang every downstream risk score on.
Jaccard separates the same pair by two orders of magnitude, so the decision is made
there — estimated from a 64-value MinHash signature in the index (K=64 estimated
0.609 against an exact 0.586). simhash is still computed and stored as the article's
stable fingerprint and as a cheap pre-filter.

`npm run validate` is the one to run before every commit touching `schema.ts` or
either config file. It proves the contract holds with **no network and no API key**:

```
config
  ok    10 trusted sources, 3 tracked entities
  ok    tiers: t1=6 t2=3 t3=1
trust gate
  ok    lookalike - substring match would wrongly pass
  ...
fixtures
  ok    wire-canonical.json  (reuters t1, 66w, cluster syn-a1b2c3d4)
  ok    wire-syndicated.json (billboard t2, 54w, cluster syn-a1b2c3d4)
Phase 1 contract holds. Data Processing can code against these files.
```

---

## Status and build order

| Phase | State | Deliverable |
|---|---|---|
| 1. Freeze the contract | **done** | `schema.ts`, both configs, layout, 4 validating fixtures |
| 2. Pipeline, one URL | **done** | stages 01–09 behind `npm run ingest -- <url>`, verified live and offline |
| 3. RSS live loop | **done** | `npm run live`, ETag/304 conditional polling, per-tier intervals, verified on 10 live feeds |
| 4. Historical backfill | **done** | `npm run backfill`: sitemap walk + URL index + slug/title match, checkpointed per source; search feeds and an optional news API as complements |
| 5. Relevance gate | **done** | schema v2: `prominence`, `is_primary`, article-level `relevance` |
| 6. Local inspector | **done** | `npm run ui` — browse the store, add a creator, watch a live search |
| 7. Read surface for the team | **done** | `npm run query` (table or JSON Lines), `npm run reindex`, `npm run roster` |
| 8. Remote read API | | read-only Fastify, only if the UI stops reading local files |

Phase 1 landing first is deliberate: **the schema is the integration**, so Data
Processing gets real files to code against on hour one instead of day two.

---

## What limits coverage now

History is no longer the constraint. The sitemap walk reaches the full 60 days on 19
of 24 sources with no key and no quota. What is left:

1. **Names, not reach.** Across 141,285 article URLs in 60 days, the slug or title
   named **5 of the 48** tracked creators. The other 43 are either genuinely not
   written about by these outlets, or tracked under a TikTok handle the press never
   uses. The second group is fixable in minutes by anyone who knows the names — see
   the next section.

2. **Five sources cannot be walked.** Reuters disallows its sitemaps in robots.txt
   (respected); InfoMusic and Știrile Pro TV answer 403 / 429 to a non-browser client;
   Agerpres redirects its sitemap and feed through a third-party proxy; Radio Impuls
   declares RSS files as sitemaps. All five stay on the allowlist — an article that
   arrives by another path is still trusted — and three of them still work live.

3. **Body-only mentions need full-text search.** The slug/title match does not see a
   creator named in paragraph 14. One outlet (Mediafax) has a search feed that really
   filters; `npm run backfill -- --probe` re-tests that claim rather than trusting it,
   by comparing a real query against a nonsense one. A news API key would widen this,
   and is optional.

4. **Google News RSS is not a usable path.** Its windowed search works, but `<link>` is
   a `news.google.com/rss/articles/CBMi…` wrapper whose payload is an opaque token, not
   the article URL. Rejected on purpose.

---

## The roster, and why most of it finds nothing

`config/entities.yaml` is **generated from `tools/download/accounts.txt`** by
`npm run roster` — the same 48 TikTok accounts the data team downloads and
transcribes. Keeping one list matters: if the two drift, the news module and the
video module are building dossiers on different people. `npm run roster -- --check`
exits non-zero when they disagree.

The catch is that the source file holds **only TikTok handles**, and the press
does not write `@scsiulia` — it writes the person's name. So every entry
carries a confidence label:

| `confidence` | count | meaning | coverage found |
|---|---|---|---|
| `confirmed` | 2 | name established independently | 2 of 2 (Selly, Mircea Bravo) |
| `derived` | 20 | the handle is plainly a full name, split mechanically | 2 of 20 (Iustin Chiroiu, Melek Minca) |
| `handle` | 26 | a nickname or mononym — no press name can be inferred | 0 of 26 |

`confidence` is a real field on each entry (and a badge in the UI), not a comment,
so a consumer can tell "no coverage" for a confirmed name — a finding — from "no
coverage" for a handle — a missing input.

**`derived` entries are an inference, not a fact.** They are included because a
first-plus-last name is specific enough that the risk of catching a different
person is low — but if an entry shows articles that clearly are not about that
creator, the *name* is wrong, not the pipeline. Fix `display_name` and
regenerate.

**`handle` entries will find close to nothing, and that is the correct
result.** Searching the press for `nebunulajokuri77777` returns nothing because
no outlet writes that. An empty row in the UI for those creators is **a request
for information, not a bug**: someone on the team has to supply the real name
before news coverage can exist for them.

Two things keep a wrong guess from becoming a wrong accusation: the trust gate
(only allowlisted outlets are ever fetched) and the relevance gate below (a
chance match is labelled `passing`, never `subject`).

Nicknames carry a `requires_context` list and names do not, and both halves were
learned from the data: `azteca` matched a report on the Mexico earthquake, so a
nickname only counts next to creator vocabulary; but the same list applied to Selly
silently dropped two genuine "iubita lui Selly" articles that used none of those
words, so confirmed and derived names are matched without it.

> Regenerate with `npm run roster` after `accounts.txt` changes. Hand-edited names,
> aliases and confidence are preserved; the list of people is not edited here.

---

## Article signals: TF-IDF salience and sentiment (local, no API)

`data/analysis/article_signals.jsonl` holds one line per stored article (schema
`ArticleSignals` in `src/schema.ts`; join on `article_id`). It is rebuilt at the
end of every backfill, every 10 minutes by `live` when something new was
stored, and by `npm run signals`. About 13 s for 3,000 articles, all local code.

```jsonc
{ "article_id": "…", "cluster_id": "syn-…", "entity_ids": ["selly"], "published_at": "…",
  "tfidf": { "top_terms": [{ "term": "nibiru", "weight": 0.31 }, …],   // 10 heaviest
             "salience": { "selly": 0.153 } },                        // 0..1 per creator
  "sentiment": {
    "article": { "positive": 0.5, "negative": 0.17, "score": 0.33, "label": "positive",
                 "pos_hits": 3, "neg_hits": 1, "words": 412,
                 "terms": { "positive": { "succes": 2 }, "negative": { "acuzat": 1 } } },
    "around": { "selly": { … same shape, only the text within 300 chars of the name … } } },
  "computed_at": "…" }
```

**TF-IDF matches the team's.** Same tokenizer, stop words and parameters as the
topic labels in `tools/dataset/build.py` (`TOKEN`, `stop_words()`, `tfidf_text()`,
`ngram_range=(1,2)`, `min_df=3`, `max_df=0.5`, `sublinear_tf`, smooth idf, l2). The
Romanian list is read straight from `tools/dataset/stopwords.txt`, and the English one is
a copy of scikit-learn's in `config/stopwords-en.txt`. Checked against scikit-learn on
the real store: the same weights to 4 decimals. One document per syndication
cluster, so reprints do not make a story's words look common.

- `top_terms` are the article's heaviest terms (the pruned vocabulary, as in `build.py`).
- `salience[creator]` is how much of the article's TF-IDF weight sits on that creator's
  name: all aliases, unigrams and bigrams, over the full vocabulary. Use it to tell a
  profile from a name-drop. It is not an identity check: a namesake scores just as high.

**Sentiment** is a word list (`config/sentiment.txt`, in the same `[category]` /
`term*` format as `tools/dataset/lexicons.txt`, Romanian and English). It ignores case
and diacritics, and negation reaches 4 words within a clause: "nu a fost un succes"
counts as negative, while "nu a fost condamnat" counts as neither. The formula is
`positive = pos/(pos+neg+2)`, `negative = neg/(pos+neg+2)` and `score = positive − negative`.
Fewer than 2 words gives `neutral`; otherwise ±0.25 gives `positive`/`negative`, and two or
more words on each side gives `mixed`. `around` scores only the text next to the
creator's name, because a crime report is negative whoever it is about. **It is the tone of the
words, not a judgment of the person.** It is not a risk input (see `CONTRACT-PROPOSAL.md`).
Health, religion, orientation, ethnicity and politics words are left out of the lists on
purpose (`doc/04-criterii.md`).

**Press-tone note** (`src/signals/tone.ts`, shown in the UI and by `--show`). One number
per creator, on the 1–10 scale, computed on read and never stored:
`note = 5.5 + 4.5 × mean(score)`, one score per story cluster where the creator is the
subject (the canonical article's `around` score, or `article` when the mentions have no
offsets). 5.5 is neutral. Fewer than 3 such stories gives no note (`insufficient`),
because little coverage is not good coverage. A name that a person has not confirmed
shows the note as `6.4?`, since a namesake's stories may be in it. Like the scores it
averages, it is the tone of the words, not a verdict and not a risk input. In the UI, the
**Run sentiment analysis** button (`POST /api/signals?entity=<id>`) rebuilds the file for
the whole store, then returns that creator's note. A search in the UI runs it on its own
when it stored something.

---

## When a site, or the connection, fails

`src/pipeline/net.ts`, used by every fetcher. A long run keeps going and picks up
where it stopped.

| What happens | What the pipeline does |
|---|---|
| One site times out, 5xx, 429 or 403, **4 attempts in a row** | Skips that site for 2 min (doubling, max 30), logs one line ("other sites continue"), and moves on to the next site or creator. |
| ...in a backfill | Its unfinished cells are retried **once at the end of the phase**, after the cooldown. Anything still failing stays un-checkpointed, so the next run retries **only that**. |
| An article fetch fails for a passing reason | Goes to `dlq/` with `error_kind`. Its discovery cell is not checkpointed, so it is retried later. Stored articles are never fetched twice. |
| **Our connection drops** (every site fails, and a TCP probe of sites that answered recently fails too) | Pauses **all** requests in one place. No site is blamed and no feed backs off. Rechecks every 5 s→60 s, then resumes the same requests. |
| ...for too long | backfill: stops after 30 min (`OFFLINE_MAX_WAIT_MS`), exit code 3, checkpoints intact, and running the same command continues. live: waits forever, then re-polls every feed at once, and suggests `backfill --days N` if the outage outlasted the feeds. UI: waits 20 s, then reports. |
| robots.txt unreachable because we are offline | Not cached as "no rules". It is fetched again when the connection is back. |
| The browser closes a live search | The server stops asking publishers for pages. Stored articles are kept. |
| `npm run ui` is stopped or restarted | The page shows a banner, retries, and reloads the view when the server is back. |
| A site hangs up mid-download over HTTP/2 (`SocketError: other side closed`, `UND_ERR_SOCKET`) | Node's fetch raises this as an *uncaught exception*, which the request's own `try/catch` never sees. It used to end the process (the UI crashed this way on 2026-12-12). `survivePeerDisconnects()` in `net.ts`, installed by `ui`, `live` and `backfill`, logs one line and keeps going. Any other uncaught error still exits. |

`data/state/hosts.json` lists the sites that failed, how, when, and when they will be
retried. Knobs: `HOST_FAILURE_LIMIT`, `HOST_COOLDOWN_MS`, `OFFLINE_MAX_WAIT_MS`,
`NET_PROBE_HOSTS` (only used before any site has answered; TCP connect only, nothing sent).

---

## Names: the biggest lever on coverage, and on mistakes

The press writes "Cristian Chifoi", never "@cristianchifoi". So a creator tracked
only by handle finds nothing - and a creator tracked under the **wrong** name
finds somebody else. Both happened: the first deep scrape filed 51 articles about
a Moldovan ex-intelligence chief under @coloab, because "Alexandru Bălan" is the
name on that TikTok profile *and* his.

Names now come from three files, in rising order of authority:

| file | what | written by |
|---|---|---|
| `tools/download/accounts.txt` | who (the handles) | the data team |
| `config/profile-names.tsv` | what each creator calls themselves on their profile - a first guess | pulled from the video metadata on computebox |
| `config/press-names.tsv` | the name a **person** checked | `npm run names`, or the form in the UI |

`npm run names` walks you through the creators that need a person's judgement,
showing what is stored for each ("are these about THIS creator?"). Each answer:

1. is saved to `press-names.tsv` (so stopping halfway loses nothing),
2. regenerates `entities.yaml` (`confidence: confirmed`),
3. re-checks that creator's stored articles against the new name and **moves**
   the ones that no longer mention them to `data/unmatched/<id>.jsonl` - moved,
   never deleted, with the old name recorded.

Answer `-` when no press name exists, or when the profile name is someone
else's: the creator is then tracked by handle only. The UI shows the same form
above every unverified creator. Afterwards, `npm run backfill` searches under
the new names; only the changed creators cost time.

---

## The press brief (AI): what a brand should know before sponsoring

`npm run brief -- --entity <id>` (command line only; the UI button was removed
on 2026-12-12, since it needs an API key) turns a
creator's stored coverage into a one-page brief: an overview, a list of
findings (controversies, legal trouble, sanctions...), positive signals,
reported brand partnerships, and a **rating for each of 10 product
categories** from adults-only (gambling, alcohol, nicotine, crypto) to
all-ages (food, family & kids). Output: `data/briefs/<id>.json`, which anyone
can read.

### How it works

```
stored articles ──select──▶ Claude (one call) ──▶ validate in code ──▶ score in code ──▶ data/briefs/<id>.json
   subject first,            identity check per      every citation and      per category, from
   then prominence,          article, findings       quote checked;          config/categories.yaml
   tier, recency             with verbatim quotes    failures dropped
```

1. **Select.** The creator's stories (one per syndication cluster), subject
   stories first. Up to 200 stories / ~130k tokens; what is left out is
   reported, never silently cut.
2. **Ask.** One call to `claude-opus-5-5` via `@anthropic-ai/sdk` (the team's
   stack, `doc/01-arhitectura.md`), streaming, with a **structured output**
   schema (`src/brief/schema.ts`), so the answer always has the right shape.
   If the model declines, the API's server-side fallback reruns the request.
3. **Identity first.** The model must judge, for *every* article, whether it
   is about this creator or a namesake. Only "yes" articles can support
   anything. On the @coloab data that is the difference between "spy scandal"
   and "nothing found".
4. **Validate in code** (`src/brief/validate.ts`). Every finding needs a quote
   that appears **verbatim** in an article judged to be about the creator;
   unknown article ids, paraphrased quotes and namesake citations are dropped
   and listed under `rejected` in the file, with the reason.
5. **Score in code** (`src/brief/score.ts`), never by the model - the team rule
   "numbers come from code; the LLM only extracts evidence":

   ```
   risk(category)  = Σ weight[type] × severity × status × recency × source strength
   score           = 100 × exp(−risk / 2.5)        100 = nothing found
   ```
   severity low .4 / medium 1 / high 2 · status alleged .6 / confirmed 1 /
   resolved .3 · recency halves per year · source = noisy-OR of outlet tiers.
   Bands: ≥80 go · 60–79 caution · 40–59 review · <40 avoid. A **hard stop**
   (e.g. minors' safety for family brands, scams for crypto) forces "avoid".
   Edit `config/categories.yaml` and `npm run brief -- --rescore` re-rates
   every stored brief for free.

### Rules it keeps

- **Absence is not a clean record.** Under 3 articles about the creator, every
  category says "not enough press", never 100.
- **No inferring who someone is.** The finding types (`src/brief/issues.ts`)
  are things a creator *did* or that *happened*. Health, religion, sexual
  orientation, ethnicity, political beliefs and age are never reported
  (`doc/04-criterii.md`). Adults-only categories always say that age must be
  verified by a person.
- **Allegations stay allegations**, and claims only in tier-3 tabloids are
  marked as such.
- **Only the articles.** The model is told not to add what it "knows" about the
  person, so every line is checkable against a source.

### Cost and running it

About $0.10–0.80 per creator at list price (Selly, the largest, ≈ $0.80);
`--dry-run` prints the estimate without calling anything. A brief is rebuilt
only when its inputs changed (articles, prompt, model). Credentials:
`ant auth login`, or `ANTHROPIC_API_KEY=` in `news-ingestion/.env` (git-ignored;
see `.env.example`).

### For the team

- `doc/05-dosar-influencer.md` says the dossier carries no risk; risk comes from
  a campaign brief. This is consistent: the press brief is the news module's
  own artifact, and each product category is effectively a **preset brief**.
  A real campaign brief can reuse the same findings with its own exclusions.
- No HTTP endpoint: `/api/brief` was removed from the UI server with the button.
- Open decisions: the category weights are a first proposal - tune them in
  `categories.yaml`; whether to run briefs through the Batches API (half
  price, results within hours) once the roster is large.

---

## The relevance gate (schema v2)

The first real backfill stored genuine articles **and** a pile of false positives: a
dozen "Gala MEDIAFAX 35" round-ups matched `selly` because he appears in an attendee
list, and three Nuțu Cămătaru court-case articles matched `tzanca-uraganu` on one
passing mention each.

For a tool that flags PR risk on named people, that is not a tidiness problem. A
court case that merely name-drops an artist must never read as *his* court case.

Each mention now carries three new fields, and the article carries a `relevance`
block derived from them:

| field | meaning |
|---|---|
| `first_offset_ratio` | where the first mention falls, as a fraction of body length |
| `prominence` | 0–1 centrality, for **ranking** |
| `is_primary` | the **gate**: is the story about them? |

`is_primary` is deliberately an explicit two-clause rule rather than a threshold on
`prominence`, because it decides whether a story gets attributed to a named person
and someone has to be able to read it and agree:

1. named in the headline or lede → their story, **or**
2. first named in the opening 15% **and** mentioned more than once → still their
   story (for headlines that name an event rather than a person)

Everything else is a passing mention. Measured on the first sweep:

| | clusters | what they are |
|---|---|---|
| `is_primary_subject: true` | 5 | the four real Selly stories, plus the festival-sabotage piece naming Tzancă early and twice |
| `is_primary_subject: false` | 13 | all ten gala round-ups, all three Cămătaru court cases |

The margin is comfortable: the lowest-scoring subject is `p=0.321`, the
highest-scoring passing mention `p=0.133`.

**Nothing is discarded.** `quarantine/` exists precisely so this module never drops
silently, and a passing mention can itself be worth knowing — a label may well care
that an artist is name-dropped in an organized-crime story. The two cases are
*labelled differently*, and consumers filter on `is_primary_subject` by default.

> Readers must switch on `schema_version`. v1 records have no `relevance` block.

---

## The local inspector

```
npm run ui          # http://127.0.0.1:4321
npm run ui -- --port 8080
```

A small `node:http` server — no framework, no new dependencies — that reads the store
through the same helpers Data Processing uses, so what it shows is exactly what they
get.

Three columns that **scroll separately**: the page itself never scrolls, so moving
through the creator list never loses your place in the stories, and the reverse.
Below 1180 px the live-search log becomes a panel opened with **Log**.

- **Creator list** (left): a filter box (name, handle, aliases; diacritics ignored),
  sorting by coverage, lowest or highest tone note, or name, and per creator the
  subject/cluster counts and the **press-tone note** (`6.4`, `6.4?` for an unchecked
  name, `few` under 3 stories, `–` for none). **Analyse notes** at the top re-runs the
  sentiment analysis over the whole store and refreshes every note.
- **Max new stories** (top of the list, remembered by the browser): every search stops
  after storing that many NEW stories for a creator (already-stored ones do not count;
  empty = no limit). Parallel outlet searches never overshoot it.
- **Search selected**: tick creators (or **tick all shown**, after filtering) and search
  them one after another, then run the sentiment analysis once. A second click stops.
- **Switching creators** clears the previous creator's stories at once and shows
  "loading"; if the server does not answer, it says so instead of leaving the old
  stories under the new name. A late answer for a creator you already left is dropped.
- **Press tone** panel: the note, the positive / neutral / mixed / negative split,
  stories added since the last analysis, and **Run sentiment analysis**.
- **Cluster cards** showing tier, prominence, mention count and position, syndication
  (`+N other outlets carried this`), quality flags (opinion, paywalled, partial), and the
  story's **tone** (top right; `not analysed` if stored after the last run)
- **Subject only** toggle, on by default; stories sort by newest, most negative tone,
  most positive tone, or salience
- **Add a creator** (folds out under the list) — writes to `config/entities.yaml`
  (preserving its comments), runs a live search, then the sentiment analysis, so the
  new creator gets a note without another click
- **Remove stories** — moves every stored story of this creator out of the store, for
  a store that filled with a namesake's news or to start a creator over. Two clicks (the
  first arms the button for 6 s). Nothing is deleted; see below.
- **Live search** streamed over Server-Sent Events, stage by stage, so you can watch
  the trust gate, the matcher and the clusterer make their decisions

It binds to `127.0.0.1` only, has no auth, and it **writes** — adding a creator edits
config, searching ingests articles. Do not expose it.

Two API endpoints are worth knowing because the team's Next.js frontend can call them
directly during the hackathon:

```
GET /api/overview                      # store stats, creators (each with `tone`), source roster
GET /api/clusters?entity=<id>&days=60  # clusters with canonical + members, and `tone` for the window
GET /api/feed                          # recent ingest events
GET /api/search?entity=<id>[&max=<n>]  # SSE: live search, streamed; stops after n new stories (done carries limited: n)
POST /api/entities                     # { display_name, kind, requires_context[] }
POST /api/signals?entity=<id>          # rebuild article_signals.jsonl; returns that creator's `tone`
DELETE /api/articles?entity=<id>       # "Remove stories" (409 while a search for them runs)
```

### Removing a creator's stories (`src/remove.ts`)

Same rule as the name fix (`rematch.ts`): **records are moved, never deleted.**

| What | What happens |
|---|---|
| `articles/<id>/*.jsonl` | Every line is appended to `unmatched/<id>.jsonl` with `reason: "removed_by_user"`, then the partitions are removed. Copies filed under another creator (an article about two people) stay. |
| `index/seen.sqlite` | Ids no longer stored under any creator are dropped (`SeenIndex.forget`), so the next search stores them again instead of skipping them as duplicates. |
| `state/backfill.json` | The creator's search-page cells (`page\|<source>\|<id>\|<term>`) are cleared, so the next backfill searches again. Sitemap cells are shared by all creators and stay; a UI search re-reads the sitemap index anyway. |
| `briefs/<id>.json` | Moved to `unmatched/briefs/<id>-<time>.json`: it cites stories that are gone. |
| `analysis/article_signals.jsonl` | Rebuilt in the background. |

**To undo:** stop `npm run ui`, put the `article` field of each `removed_by_user` line
back in `articles/<id>/<YYYY-MM>.jsonl` (the month of `published_at`), then run
`npm run reindex` and `npm run signals`. Do not remove while a `backfill` or `live` for
the same creator is running in another terminal: the UI only knows about its own work.

---

## A note on provenance

This module feeds a risk profile about identifiable people, so every record carries
`provenance` and nothing we synthesize is ever stored as though it were reported.

The reason is practical as much as ethical: when a label asks *"why is this artist
flagged?"*, the answer has to be a publisher, a URL and a timestamp, or the score is
useless in the conversation it exists to inform. Keep `quarantine/`, `is_opinion` and
`source.tier` honest and the UI can always show its work.
