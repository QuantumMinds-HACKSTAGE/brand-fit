# news-ingestion: guide for coding agents

BrandFit helps brands check influencers before a sponsorship. This module is
**News Ingestion**. It finds Romanian press coverage of tracked creators, stores
it as JSONL, and adds evidence on top: TF-IDF, sentiment, and an AI press brief.
It is Node 26, TypeScript, tsx and ESM, and it runs on its own: no database
server, and the UI is on 127.0.0.1:4321.

Detailed docs: `README.md` (design, all commands), `MERGING.md` (how to
resolve conflicts, in Romanian), `CONTRACT-PROPOSAL.md` (what other modules
read). Team docs: `../doc/` (Romanian). Read `../doc/04-criterii.md` and
`../doc/decizii.md` before touching anything that judges a person.

## Commands (always run from `news-ingestion/`, not the repo root)

```
npm run ui                         # inspector UI on 127.0.0.1:4321
npm run backfill [-- --days 60 --entity <id> --pages 12 --no-sitemaps --no-search --probe]
npm run live [-- --once]           # RSS poller (daemon)
npm run names [-- --all | --list | --set handle="Name" | --set handle=- | --clear handle]
npm run roster [-- --check]        # regenerate config/entities.yaml from the three name files
npm run signals [-- --show <id> [--sort sentiment]]   # TF-IDF + sentiment, local
npm run brief -- --entity <id> [--dry-run | --all | --rescore | --show <id>]   # AI brief
npm run query -- --entity <id> [--all --json]
npm test        # offline self-test; must say "all checks passed"
npm run validate
npx tsc --noEmit
```

Before every commit, run `tsc`, `npm test` and `validate`, and all three must be clean.

## Layout

- `src/schema.ts` is THE CONTRACT that other modules read. Adding an optional
  field or a new record type is fine. Anything else means bumping
  `SCHEMA_VERSION` and telling Data Processing.
- `src/paths.ts` is the only place that builds paths. Records store
  store-relative paths.
- `src/store.ts` is the only writer. Articles are append-only, and atomic
  writes are used for state and caches. `src/read.ts` holds the read helpers.
- `src/pipeline/`: `fetch.ts` (`politeGet`, robots.txt with `*`/`$` wildcards),
  `net.ts` (failures and outages), `ingest.ts`, `extract.ts`, `match.ts`
  (relevance gate), `neardup.ts` (syndication clusters), `url.ts`, `media.ts`.
- `src/adapters/`: `sitemap.ts`, `sitepage.ts` (each outlet's own search page),
  `search.ts` (search feeds + optional news API), `rss.ts`.
- `src/roster.ts`, `src/names.ts`, `src/rematch.ts`: the creator names (see below).
- `src/remove.ts`: the UI's "Remove stories" (moves a creator's stories to
  `data/unmatched/`, see below).
- `src/signals/`: TF-IDF and sentiment. `src/brief/`: the AI press brief.
- `src/ui/app.html` and `src/scripts/ui.ts` are the inspector.
- `config/`:
  - Edited by hand: `sources.yaml` (44 outlets, tiers 1–3), `categories.yaml`,
    `sentiment.txt`, `press-names.tsv`.
  - Generated: `entities.yaml` (do not hand-edit roster entries), `profile-names.tsv`.
  - Copied from scikit-learn, do not edit: `stopwords-en.txt`.
- `data/` is git-ignored (local store):
  - `articles/<entity>/<YYYY-MM>.jsonl`, plus `raw/`, `media/`, `dlq/`,
    `quarantine/`, `unmatched/`.
  - `state/`: `backfill.json` checkpoints, `cursors.json`, `searchpages.json`, `hosts.json`.
  - `analysis/article_signals.jsonl` and `briefs/<id>.json`.

## Rules that are not negotiable

- **A false positive about a real person is worse than a missed detection.**
  An article about a namesake must never be attributed to a creator.
- **Never infer** health, religion, sexual orientation, ethnicity, political
  beliefs or age (`../doc/04-criterii.md`). This applies to word lists too.
- **No findings does not mean safe.** Fewer than 3 articles gives
  "insufficient", never a clean score.
- **Numbers come from code; the LLM only extracts evidence.** Scores and
  ratings are computed in `src/brief/score.ts`, never by the model.
- **Be polite to publishers.** Respect robots.txt (7 outlets disallow search),
  and only `politeGet` sends requests (per-host queue and spacing).
- **Display rule:** show headline, excerpt and link; never republish `body_text`.
- **Secrets:** API keys go only in `news-ingestion/.env` (git-ignored). Never
  print or commit them.

## How the pieces work

**Names.** The press writes real names, not handles. Each source below
overrides the one before it:
1. `../tools/download/accounts.txt` says who is tracked.
2. `config/profile-names.tsv` holds the TikTok display name, a guess
   (confidence `profile`).
3. `config/press-names.tsv` holds a name a person checked (`confirmed`; `-` means
   "no press name").

`npm run names` (or the form in the UI) writes `press-names.tsv`, regenerates
`entities.yaml`, and re-matches that creator. Stored articles that no longer
match are **moved** to `data/unmatched/`, never deleted. Single-word aliases
need context words (`requires_context`) to match.

**Discovery.** It goes through sitemaps, then the outlets' search pages
(full-text, paged while results keep matching), then search feeds, then the
optional news API. Backfill cells are checkpointed in `state/backfill.json`.

**Failures** (`src/pipeline/net.ts`):
- A site that fails 4 attempts in a row (timeout, 5xx, 429, 403) is skipped
  for 2 min (doubling, max 30) while other sites continue.
- A backfill retries deferred sites once at the end of each phase.
- A cell with transient failures is not checkpointed, so the next run retries
  only that cell.
- If our own connection drops (checked with a TCP probe), all requests pause in
  one place and no site is blamed.
  - Backfill gives up after 30 min and exits with code 3; checkpoints are intact.
  - `live` waits forever.
  - The UI waits 20 s.
- New adapters must use `politeGet`, or `whenOnline()`/`wasOffline()`.
- A site hanging up over HTTP/2 throws an *uncaught exception* from Node's
  fetch (`UND_ERR_SOCKET`), which no try/catch sees. `survivePeerDisconnects()`
  (`net.ts`) logs it and keeps going. `ui`, `live` and `backfill` call it, and
  any new long-running script that fetches must call it too.

**Removing a creator's stories** (`src/remove.ts`, the UI's "Remove stories",
`DELETE /api/articles?entity=<id>`): stories are moved, never deleted, like rematch.
- Articles are appended to `unmatched/<id>.jsonl` (`reason: "removed_by_user"`).
- Ids no longer stored anywhere leave the seen index (`SeenIndex.forget`).
- The creator's `page|*|<id>|*` backfill cells are cleared.
- The brief moves to `unmatched/briefs/`, and signals are rebuilt in the background.
- It returns 409 while a UI search for that creator runs.

**Signals** (`npm run signals` writes `data/analysis/article_signals.jsonl`,
contract `ArticleSignals`):
- **TF-IDF** is identical to `../tools/dataset/build.py`: same `TOKEN`,
  `stop_words()`, `tfidf_text()`, ngram (1,2), min_df 3, max_df 0.5, sublinear tf,
  smooth idf, l2. It was checked against scikit-learn to 4 decimals. One document
  per syndication cluster.
- **Salience** is the share of the article's TF-IDF weight on the creator's name.
  It is not an identity check.
- **Sentiment** uses the word list `config/sentiment.txt`, in the same format as
  `../tools/dataset/lexicons.txt`. Negation reaches 4 words within a clause.
  `score = (pos−neg)/(pos+neg+2)`. `around` scores the text within 300 chars of
  the name.
- It measures the tone of the text. It is NOT a risk input.
- **Press-tone note** (`src/signals/tone.ts`): `5.5 + 4.5 × mean(score)` over
  the creator's subject story clusters, on a 1–10 scale. Under 3 stories it gives
  `insufficient`. An unconfirmed name shows `x.x?`. It is computed on read and
  shown in the UI list and panel, and in `signals --show`. The UI buttons
  ("Analyse notes", "Run sentiment analysis") call `POST /api/signals`, and a
  UI search that stored something calls it on its own.

**Press brief** (`npm run brief` only - the UI button was removed; writes
`data/briefs/<id>.json`):
- One `claude-opus-5-5` call via `@anthropic-ai/sdk`, streamed, with structured
  output (zod/v4 schema) and server-side refusal fallback.
- The model first judges, per article, whether it is about this creator or a
  namesake.
- Every finding needs a verbatim quote that the code checks; failures go to
  `rejected`.
- Ratings for 10 product categories, from gambling to family, are computed in
  code from `config/categories.yaml`:
  - `risk = Σ weight × severity × status × recency × source`
  - `score = 100·exp(−risk/2.5)`
  - Hard stops cap the score at 30.
- It costs about $0.10–0.80 per creator.
- Credentials: `ant auth login`, or `ANTHROPIC_API_KEY` in `.env`.

## Git and teamwork

- Everyone commits on **`main`**: `git pull` first, check for conflicts,
  commit, push. Document anything a teammate's agent needs in order to merge,
  in `MERGING.md`.
- Shared files touched by others: `../tools/dataset/stopwords.txt` (also feeds
  our TF-IDF), `../tools/download/accounts.txt` (roster).

## Status (2026-12-12)

- Store: about 3,144 articles in about 2,800 story clusters. Selly, Calin
  Georgescu and Lia Olguta Vasilescu have hundreds each; most others have a
  handful or none.
- Done and committed:
  - Deep scrape via search pages.
  - Names tool and rematch.
  - AI press brief and category ratings.
  - TF-IDF and sentiment.
  - Per-site failover and outage resume.
  - UI: name form, signals on cards, reconnect banner.
  - UI: "Max new stories" limit and "Search selected" (tick creators, search them in a row).
  - Brief removed from the UI (needed an API key); `npm run brief` remains.
  - Checked on a fresh clone: no local data needed, search + sentiment work from zero.
  - UI layout: creator list, news and log scroll separately. The list has a
    filter, sorting and a tone note per creator, and stories can be sorted by tone.
  - UI: switching creators clears the old stories at once (it used to leave them
    when the server was down). "Remove stories" button. Crash guard for HTTP/2
    socket errors.
- Not done or open:
  - No real AI brief has been generated yet (no credentials on the dev machine).
  - Wrong-person matches to check:
    - @coloab's profile name "Alexandru Bălan" matched a Moldovan ex-spy chief.
    - The "Șelaru" alias for Selly pulls in other Șelarus (articles from 2005 and 2011).
    - Fix both with `npm run names -- --all` before generating briefs.
  - The category weights in `categories.yaml` are a first proposal.
  - Some titles keep HTML entities (`&icirc;`): an extraction bug.
  - Possible next steps:
    - Show `state/hosts.json` in the UI.
    - Batches API for briefs.
