# BrandFit

A platform that helps brands and talent managers vet influencers and artists
before partnering: it analyzes creators' past video transcripts alongside
external news to flag PR risks early, score brand-value compatibility, and
match brands with the best-fit influencers.

## Modules

| Module | Owner | Status |
|---|---|---|
| Influencer monitoring | — | — |
| Video transcription | — | — |
| Data Processing (graph / cluster / CAZIER risk profile) | — | — |
| [**news-ingestion**](./news-ingestion/) — news ingestion & live feed | this team | Phase 1 done |

```
influencer-monitoring ──┐
video-transcription ────┤
                        ├──► DATA PROCESSING ──► UI
news-ingestion ─────────┘    graph / cluster
                             CAZIER risk profile
```

## news-ingestion

Fetches news about tracked creators from trusted sources only (60-day historical
backfill + continuous live feed), and stores it locally in a standardized format
that the UI and Data Processing read directly off disk.

The integration is **a directory of files, not an API** — see
[`news-ingestion/README.md`](./news-ingestion/README.md) for the storage contract
and consumer examples.

```bash
cd news-ingestion
npm install
npm run validate    # proves the contract holds, no network or API key needed
```

## Conflicte la merge

Regulile de rezolvare pentru `news-ingestion/` (ce se păstrează, ce se
regenerează, ce nu se atinge niciodată) sunt în
[`news-ingestion/MERGING.md`](news-ingestion/MERGING.md).
