# 01. Arhitectura

Totul e scris în TypeScript, într-un monorepo cu pnpm workspaces: site-ul (Next.js), serverul API (Fastify cu GraphQL) și un pachet comun cu contractele (schema GraphQL și scheme zod). Serverul rulează pe un VPS Hetzner, cu Docker Compose.

## Stack

| Parte | Alegere | De ce |
| --- | --- | --- |
| Limbaj și runtime | TypeScript 5, Node.js 22, pnpm | Un singur limbaj pentru toată echipa |
| Site | Next.js (App Router), Tailwind, Cytoscape.js pentru graf | Rapid de construit, graf interactiv matur |
| API | GraphQL cu Mercurius peste Fastify; subscriptions prin WebSocket | Site-ul cere dintr-o interogare nodul, vecinii și dovezile; alerte live prin subscription |
| Contracte | Schema GraphQL (SDL) + graphql-codegen pentru tipuri; zod pentru JSON-urile interne și răspunsurile LLM | Tipurile resolverelor și ale site-ului sunt generate din aceeași schemă |
| Client GraphQL | urql, cu subscriptions prin graphql-ws | Ușor, cu cache și tipuri generate |
| Bază de date | Postgres 16, Drizzle ORM și drizzle-kit pentru migrații | Schema scrisă în TypeScript, SQL clar |
| Graf în memorie | graphology | Echivalentul networkx în TypeScript |
| LLM | `@anthropic-ai/sdk` | Răspunsuri JSON validate cu zod |
| Colectare | `yt-dlp` prin `tools/download/dl.py`, transcriere cu ElevenLabs Scribe (`tools/transcribe`), detector vizual (`tools/detect`); scripturi Python, separate de API | Fără cost și fără conturi de platformă; vezi `03` |
| Teste | `vitest`; local, Postgres rulat în proces cu PGlite (`@electric-sql/pglite`) | Testele și debugging-ul merg fără Docker sau Postgres instalat |
| Paralelism | `p-queue` cu concurență limitată | Fără Redis sau alt serviciu în plus |
| Programare | `node-cron` | Rularea săptămânală de monitorizare |
| Rulare scripturi | `tsx` | TypeScript direct, fără build |
| Server | VPS Hetzner, Ubuntu, Docker Compose, Caddy pentru HTTPS | Un singur server pentru tot |

## Fluxul de date

```mermaid
flowchart LR
  A[yt-dlp: clip + metadate<br/>meta/] --> E[Speech to text<br/>transcripts/]
  A --> D[Detector vizual<br/>detections/ + frames/]
  A --> F[VideoPackage<br/>packages/]
  E --> F
  D --> F
  F --> G[LLM: update dosar<br/>DossierDiff]
  F --> H[Metadate + LLM:<br/>interacțiuni]
  G --> I[(Postgres)]
  H --> I
  I --> J[Graf în memorie<br/>muchii + scorare]
  K[Brief campanie] --> L[LLM: ParsedBrief] --> J
  J --> M[API GraphQL<br/>Fastify + Mercurius] --> N[Site Next.js]
  S[Monitorizare<br/>săptămânal sau la cerere] --> A
  J --> T[Alerte + raport] --> M
```

## Componente

| Componentă | Responsabilitate | Rol în echipă |
| --- | --- | --- |
| Ingestie | Colectare metadate, descărcare clipuri, audio, frame-uri, transcript, construirea `VideoPackage` | Date |
| Dosar | Update per clip prin `DossierDiff`, calcul încredere, randare text | AI |
| Interacțiuni și graf | Interacțiuni din metadate și LLM, muchii, scorare, echipă | Graf |
| Campanii | Parsarea brief-ului în `ParsedBrief`, apelul de scorare, explicații | Graf + AI |
| Monitorizare | Rularea săptămânală și la cerere, alerte, raport, evenimente pentru subscription | Date |
| API GraphQL | Schema, resolverele și loader-ele din `02-contracte-api-si-date.md` | Graf |
| Site | Graf, dosar, campanii, activitate, demo live | Frontend |
| Infrastructură | Docker Compose, deploy pe Hetzner, backup DB | Graf |

## Structura repo-ului

```
brand-fit/
  doc/                                documentația (acest folder)
  apps/
    web/                              site-ul Next.js
      app/
        layout.tsx                    bara laterală cu panoul „Activitate”
        page.tsx                      graful + panoul de campanie
        influencer/[id]/page.tsx      dosarul
        campaigns/page.tsx            lista și brief nou
        campaigns/[id]/page.tsx       brief parsat, clasament, echipă
        monitoring/page.tsx           rulări și raport săptămânal
      components/
        graph/GraphView.tsx           Cytoscape, codificarea vizuală din 06
        graph/NodePanel.tsx
        graph/EdgePanel.tsx
        dossier/DossierView.tsx
        dossier/CriterionSection.tsx
        campaigns/BriefForm.tsx
        campaigns/ParsedBriefEditor.tsx
        campaigns/Ranking.tsx
        campaigns/ScoreExplanation.tsx
        activity/ActivityPanel.tsx    abonat la subscription monitoringEvents
      graphql/                        operațiile site-ului (*.graphql), vezi 02
      gql/                            generat de codegen: documente tipizate
      lib/
        urql.ts                       clientul urql: HTTP + WebSocket, modul DEMO_CACHE
      mocks/                          răspunsuri mock în forma din 02
      public/demo_cache/              răspunsuri salvate pentru fallback (vezi 06)
    api/                              serverul Fastify
      src/
        server.ts                     pornește Fastify, Mercurius, /health și cron-ul
        config.ts                     variabile de mediu validate cu zod
        db/
          schema.ts                   tabelele Drizzle, după SQL-ul din 02
          client.ts
          migrations/                 generate de drizzle-kit
        graphql/
          index.ts                    încarcă schema din @brand-fit/shared, înregistrează Mercurius
          scalars.ts                  DateTime și JSON
          loaders.ts                  loader-e pentru relații (anti N+1)
          resolvers/
            query.ts
            mutation.ts
            subscription.ts           monitoringEvents
            influencer.ts             câmpurile Influencer (dossier, neighbors, score)
            edge.ts
            campaign.ts
            alert.ts
        services/
          ingestion/
            readers.ts                citește meta, transcrieri, detecții, comentarii din DATA_ROOT
            package.ts                construiește VideoPackage, idempotent
            loader.ts                 upsert în influencers și videos
            rejects.ts                scrie în ingest_rejects
            snowball.ts               raportul de nume taguite de ≥2 conturi
          dossier/
            extractor.ts              apel LLM, întoarce DossierDiff
            merger.ts                 aplică diff-ul în dossier_entries
            profile.ts                descrierea de 6–10 propoziții, cu surse
            renderer.ts               JSON -> text, regula „Nu sunt informații”
            metrics.ts                criteriile calculate
          graph/
            store.ts                  graful graphology, încărcat din DB
            identity.ts               potrivirea „@Nume” și a numelor rostite cu influencerii
            interactions.ts           din metadate și din LLM
            edges.ts                  formula w_ij
            scoring.ts                fit, risk, penalty, score, explanation
            team.ts                   selecția greedy (bonus)
          campaigns/
            briefParser.ts            brief -> ParsedBrief
          monitoring/
            scheduler.ts              node-cron, luni 06:00
            runner.ts                 o rulare: snapshot-uri, clipuri noi, recalcul
            alerts.ts                 regulile de alertă
            report.ts                 raportul săptămânal
            events.ts                 publică evenimentele în pubsub-ul Mercurius
          llm/
            client.ts                 SDK, retry, parsare JSON + validare zod
            prompts.ts                încarcă prompturile din src/prompts
          queue.ts                    p-queue comun pentru procesare
        prompts/                      prompturile folosite la rulare
        config/
          criteria.yaml               criteriile din 04
      scripts/
        ingest.ts                     pachete + încărcare în DB + raportul de snowball
        process.ts                    interacțiuni, muchii, dosare: cronologic per influencer
        loadFixtures.ts               încarcă un snapshot de demo în DB
        exportDemoCache.ts            salvează răspunsurile API pentru fallback
        seeds.csv
      test/
        validation/clips.csv          setul din 08
  packages/
    shared/                           @brand-fit/shared
      graphql/
        schema.graphql                schema din 02, sursa API-ului
      codegen.ts                      configurația graphql-codegen
      src/
        generated/                    tipuri generate: resolvere și operații
        schemas/
          videoPackage.ts
          dossier.ts                  DossierEntry, DossierDiff
          interactions.ts             InteractionCandidate
          brief.ts                    ParsedBrief
          score.ts                    ScoreResult
          graph.ts                    nodurile și muchiile din /graph
          monitoring.ts               detaliile alertelor
        index.ts                      exportă schemele și tipurile (z.infer)
  infra/
    docker-compose.yml                postgres, api, web, caddy
    docker-compose.dev.yml            doar postgres, pentru lucrul local
    Dockerfile.api                    Node 22 + ffmpeg + yt-dlp
    Dockerfile.web
    Caddyfile
  DATA_ROOT (pe computebox /srv/brandfit; NU intră în git; structura din 11)
    videos/{platform}/{handle}/{video_id}.mp4
    meta/{platform}/{handle}/{video_id}.json         metadate yt-dlp
    transcripts/{platform}/{handle}/{video_id}.json
    detections/{platform}/{handle}/{video_id}.json
    frames/{platform}/{handle}/{video_id}/NNNNNN.jpg
    comments/{platform}/{handle}/{video_id}.json
    packages/{platform}/{handle}/{video_id}.json      VideoPackage
  package.json
  pnpm-workspace.yaml
  tsconfig.base.json
  .env.example
  .gitignore
```

## Serverul Hetzner

Un singur VPS rulează tot prin `infra/docker-compose.yml`: Postgres, API-ul, site-ul și Caddy, care face HTTPS automat pe domeniu și trimite mai departe și conexiunile WebSocket pentru subscriptions. Folderul de date este `DATA_ROOT` (`/srv/brandfit` pe computebox).

IP-ul, domeniul, specificațiile și lista cheilor SSH sunt în [11-infrastructura.md](11-infrastructura.md). Serverul real are 16 vCPU și 61 GB RAM, fără GPU. Cheile API stau doar în `.env` pe server, niciodată în git.

Deploy: `git pull` pe server, apoi `docker compose -f infra/docker-compose.yml up -d --build`. Migrațiile rulează la pornirea API-ului (`drizzle-kit migrate`).

Lucrul local: fiecare rulează `docker compose -f infra/docker-compose.dev.yml up -d` pentru Postgres, apoi `pnpm dev`, care pornește site-ul și API-ul în paralel. Procesarea grea (ingestie și dosare pentru tot setul) rulează doar pe server, ca toată echipa să lucreze pe aceleași date.

Backup: un `pg_dump` după fiecare punct de integrare, salvat și local. Snapshot-ul pentru demo se ia la ora 19.

## Principii

1. Metadatele deterministe au prioritate față de LLM. Ce poate fi citit din câmpuri nu se cere modelului.
2. Cifrele vin din cod. LLM-ul doar extrage dovezi și scrie text din JSON-uri calculate.
3. Fiecare etapă scrie pe disc rezultatul per clip, ca pipeline-ul să poată fi reluat de unde a picat.
4. Componentele vorbesc doar prin schema GraphQL și schemele zod din `packages/shared`, scrise după `02`. După orice schimbare în `schema.graphql` se rulează `pnpm codegen`. Oricine poate lucra pe date mock până când componenta de dinainte e gata.
5. Orice răspuns de la LLM e validat cu zod înainte să atingă baza de date.
