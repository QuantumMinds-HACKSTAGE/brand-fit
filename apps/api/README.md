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

## Prototipul pe date reale (demo)

Până la API-ul complet din `doc/01`, `src/proto/` servește schema GraphQL din `packages/shared` pe datele reale de pe computebox. Logica (dosar, muchii, scor, căutare în clipuri, monitorizare) e portată din `apps/web/mocks`, cu datele fictive înlocuite de snapshot-ul real. Modelul se apelează cu `claude -p` (Claude Code, abonamentul celui logat pe mașină), fără cheie API.

```bash
bash apps/api/scripts/snapshot_box.sh                    # 1. copiază local, doar prin citire, datele de pe computebox (în apps/api/.data/, ignorat de git)
pnpm --filter @brand-fit/api proto:dossiers             # 2. dosarele celor 12 influenceri din demo (ALL=1 pentru toți); rezultatul în .data/dossiers.json
pnpm --filter @brand-fit/api proto                      # 3. serverul, pe http://localhost:4000/graphql
```

Site-ul se leagă de server cu `apps/web/.env.local`:

```
NEXT_PUBLIC_USE_MOCKS=false
NEXT_PUBLIC_GRAPHQL_URL=http://localhost:4000/graphql
```

Cum funcționează:

- **Muchiile** vin din `interactions` (relațiile clasificate pe computebox), cu `w = 0.5^(zile de la ultimul clip / 60)` (`doc/plan-graf-influenceri.md`).
- **Căutarea în clipuri și condițiile din brief**: cuvintele-cheie aleg clipurile candidate (descriere, transcriere, text pe clip, etichete de reclamă, detecții confirmate), iar modelul confirmă fiecare potrivire, cu citat exact și tipul dovezii. O potrivire neconfirmată nu se afișează și nu intră în scor. Verdictele se păstrează în `.data/verdicts.json`.
- **Brief-ul** se parsează cu modelul; dacă modelul nu răspunde, cu regulile euristice din mock-uri. Condițiile excluse se verifică în fundal după creare, iar scorurile se actualizează pe subscription.
- **Ce creează utilizatorii** (campanii, criterii urmărite, căutări) se păstrează în `.data/state.json`.
- Răspunsurile modelului se păstrează în `.data/llm-cache/`, deci aceeași cerere nu pleacă de două ori. `PROTO_LLM` alege ce apeluri merg la model: `off` (niciunul, doar cuvinte-cheie), `brief` (doar parsarea brief-ului), `campaign` (brief, fit pe cei cel mult 20 de candidați aleși de cod după nișă și rezumat, fără căutări în clipuri: o campanie e gata în ~30–50 s cu Opus) sau `on` (implicit, tot). `PROTO_MODEL`, `PROTO_EFFORT` și `PROTO_LLM_PARALLEL` aleg modelul, efortul de gândire și câte apeluri rulează în paralel.

Limite: monitorizarea nu are clipuri noi (toate clipurile din snapshot sunt deja procesate), iar fit-ul pe criterii e o potrivire de cuvinte între brief și dosar, ca în mock-uri.
