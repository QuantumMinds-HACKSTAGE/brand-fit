# @brand-fit/api

Serverul și procesarea: date (03), potrivirea identității și muchiile (02, plan-graf), dosarul (05).

## Pornire locală

Nu cere Docker sau Postgres instalat: local, baza de date e PGlite (Postgres rulat în proces).

```bash
pnpm install
cp apps/api/.env.example apps/api/.env   # apoi completează, dacă e cazul
pnpm test:api                            # testele, fiecare pe o bază nouă în memorie
pnpm --filter @brand-fit/api typecheck
```

## Baza de date

- Schema: `src/db/schema.ts`, scrisă după SQL-ul din `doc/02-contracte-api-si-date.md`. Orice schimbare se face întâi în `02`.
- Migrații: după o schimbare în schemă, `pnpm --filter @brand-fit/api db:generate`, apoi redenumește fișierul generat cu un nume clar (și `tag`-ul din `meta/_journal.json`).
- `DATABASE_URL`: `memory:`, `pglite:<folder>` sau `postgres://…` pe server.

Datele personale: local se lucrează doar pe date fictive (conturi `mock.*`). În loguri și în `ingest_rejects` nu se scriu descrieri, transcrieri sau nume.
