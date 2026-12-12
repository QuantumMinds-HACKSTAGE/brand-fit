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

### Historical backfill (60 days, run once)

```bash
npm run backfill -- --days 60
```

- Work matrix is `entities × query_terms × 7-day windows` — for 40 creators with 3
  aliases over 60 days, ~1,080 enumerable, checkpointable cells.
- **7-day windows, never one 60-day query.** Every news API caps results per query
  (often 100). A single 60-day request for a busy artist silently truncates and you
  never learn what you lost. A window returning *at* the cap is the signal to split it.
- Checkpoints to `state/backfill.json` after each window → crash-resumable, and
  re-running costs API calls only for windows that never checkpointed.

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
  precisely why backfill is a separate API-driven job. Don't make one mechanism do both.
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

```bash
npm install          # no native build needed (uses node:sqlite)

npm run validate     # Phase 1 acceptance: config + fixtures + trust gate
npm run typecheck    # tsc --noEmit
npm run layout       # create the data/ skeleton (idempotent)

npm run ingest -- <url>              # one URL through all nine stages
npm run ingest -- <url> --html <f>   # replay from saved HTML, no network
npm run ingest -- <url> --skip-media # skip image downloads

npm run live                         # the poller, until Ctrl+C
npm run live -- --once               # one sweep of every feed, then exit
npm run live -- --once --dry-run     # feed health check: which feeds respond
npm run live -- --source digi24      # restrict to one source

# --- Phase 4+ : scripts declared, implementations not written yet ---
npm run backfill -- --days 60  # historical sweep, resumable
npm run backfill -- --probe    # which search feeds actually filter?
npm run backfill -- --reset    # drop checkpoints and sweep again
npm run ui                     # the local inspector on :4321
npm run live                   # the poller
npm run reindex                # rebuild index/ from articles/ — proves rule 1
npm run query -- --entity <id> --since 2026-10-01
```

The three commands under the Phase 4+ marker are **declared in `package.json` but
not yet implemented** — they are there so the CLI surface is agreed before anyone
writes it, and they will fail with a missing-file error until their phase lands.
`validate`, `typecheck`, `layout`, `ingest` and `live` all run today.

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
| 4. Historical backfill | **done** | `npm run backfill`, 7-day window matrix, per-cell checkpoints, search-feed probing |
| 5. Relevance gate | **done** | schema v2: `prominence`, `is_primary`, article-level `relevance` |
| 6. Local inspector | **done** | `npm run ui` — browse the store, add a creator, watch a live search |
| 7. Read surface for the team | | `reindex`, `query`, read-only Fastify once the UI is remote |

Phase 1 landing first is deliberate: **the schema is the integration**, so Data
Processing gets real files to code against on hour one instead of day two.

---

## What still limits historical reach

1. **Only one source has a working search feed.** Probing all 22 (`npm run backfill
   -- --probe`) found exactly one — Mediafax — that actually filters by query rather
   than ignoring the parameter and returning its front page. That is why
   `probeSearchFeed()` compares a real query against a nonsense one and refuses to
   trust a feed that returns the same count for both: a feed that silently ignores
   `?s=` would otherwise flood the store with unrelated articles that all pass the
   trust gate.

2. **Google News RSS is not a usable backfill path.** Its windowed search works
   (`q=<name> after:… before:…` returns real results), but `<link>` is a
   `news.google.com/rss/articles/CBMi…` wrapper whose base64 payload is an opaque
   token, not the article URL. Recovering real URLs means fighting a redirect
   service. Rejected on purpose. Its `<source url>` elements were still useful —
   they revealed which outlets actually cover these creators, and that list is where
   nine of the current sources came from.

3. **A news API key is the real fix, and the code is ready for it.** Set
   `NEWS_API_KEY` and `NEWS_API_PROVIDER` in `.env` and `newsApiSearch()` takes over
   historical discovery for every source. Note that free GNews / NewsAPI tiers
   commonly cap at **30 days, not 60** — test a day-59 query before trusting the
   window.

4. **Tier 3 covers the creators the wires ignore.** `gami` returns zero results from
   Mediafax, because a business wire does not write about gaming creators. His
   coverage lives in tier-3 entertainment outlets, which have feeds but no search —
   so he accumulates coverage going forward via `npm run live`, not retroactively.
   That asymmetry is worth stating to the team rather than hiding: **backfill depth
   varies by creator**, and the UI shows the real count rather than implying
   completeness.

---

## The roster, and why most of it finds nothing

`config/entities.yaml` is **generated from `tools/download/accounts.txt`** — the
same 48 TikTok accounts the data team downloads and transcribes. Keeping one
list matters: if the two drift, the news module and the video module are
building dossiers on different people.

The catch is that the source file holds **only TikTok handles**, and the press
does not write `@scsiulia` — it writes the person's name. So every entry
carries a confidence label:

| label | count | meaning |
|---|---|---|
| `confirmed` | 2 | name established independently |
| `derived` | 20 | the handle is plainly a full name, split mechanically |
| `handle` | 26 | a nickname or mononym — no press name can be inferred |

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

> Regenerate after `accounts.txt` changes. Do not hand-edit one and not the other.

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

- **Creator list** with cluster counts and how many are subject vs passing
- **Cluster cards** showing tier, prominence, mention count and position, syndication
  (`+N other outlets carried this`), and quality flags (opinion, paywalled, partial)
- **Subject only** toggle, on by default
- **Add a creator** — writes to `config/entities.yaml` (preserving its comments) and
  immediately runs a live search
- **Live search** streamed over Server-Sent Events, stage by stage, so you can watch
  the trust gate, the matcher and the clusterer make their decisions

It binds to `127.0.0.1` only, has no auth, and it **writes** — adding a creator edits
config, searching ingests articles. Do not expose it.

Two API endpoints are worth knowing because the team's Next.js frontend can call them
directly during the hackathon:

```
GET /api/overview                      # store stats, creators, source roster
GET /api/clusters?entity=<id>&days=60  # clusters with canonical + members
GET /api/feed                          # recent ingest events
GET /api/search?entity=<id>            # SSE: live search, streamed
POST /api/entities                     # { display_name, kind, requires_context[] }
```

---

## A note on provenance

This module feeds a risk profile about identifiable people, so every record carries
`provenance` and nothing we synthesize is ever stored as though it were reported.

The reason is practical as much as ethical: when a label asks *"why is this artist
flagged?"*, the answer has to be a publisher, a URL and a timestamp, or the score is
useless in the conversation it exists to inform. Keep `quarantine/`, `is_opinion` and
`source.tier` honest and the UI can always show its work.
