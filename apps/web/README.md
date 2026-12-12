# apps/web

Site-ul brand-fit: Next.js (App Router), Tailwind, Cytoscape.js, urql. Specificația este în [doc/06-frontend.md](../../doc/06-frontend.md), iar contractele în [doc/02-contracte-api-si-date.md](../../doc/02-contracte-api-si-date.md).

## Pornire

```bash
pnpm install          # din rădăcina repo-ului
pnpm codegen          # după orice schimbare în schema.graphql sau în apps/web/graphql/*.graphql
pnpm dev:web          # http://localhost:3000
```

În dezvoltare, `.env.development` pornește site-ul pe mock-uri (`NEXT_PUBLIC_USE_MOCKS=true`), deci nu e nevoie de API. Pentru API-ul real, creează `.env.local` după `.env.example`, cu `NEXT_PUBLIC_USE_MOCKS=false`.

## Moduri de date

| Mod | Variabilă | Ce face |
| --- | --- | --- |
| API | implicit | HTTP pe `NEXT_PUBLIC_GRAPHQL_URL`, subscriptions pe WebSocket (graphql-ws) |
| Mock | `NEXT_PUBLIC_USE_MOCKS=true` | Execută schema GraphQL reală în browser, pe datele din `mocks/`. Include scorarea după formulele din docs și o rulare de monitorizare simulată, cu evenimente live |
| Demo cache | `NEXT_PUBLIC_DEMO_CACHE=true` | Răspunde cu fișierele din `public/demo_cache/` (formatul e descris în `lib/demoCacheExchange.ts`) |

Conturile din mock-uri sunt fictive (`mock.*`), ca să nu atribuim semnale de risc unor oameni reali. Un cont adăugat din site rămâne „în coadă”: mock-urile nu inventează clipuri pentru un handle care poate fi real. Datele se resetează la reîncărcarea paginii, deci demo-ul live se poate repeta.

## Structura

| Cale | Ce conține |
| --- | --- |
| `app/page.tsx` | Lista influencerilor și „Adaugă influencer” |
| `app/influencer/[id]` | Dosarul, criteriile urmărite, starea unui cont în coadă |
| `app/campaigns`, `app/campaigns/[id]` | Lista, brief nou, brief parsat, condiții excluse, clasament, echipă |
| `app/campaigns/[id]/graf` | Graful campaniei și clasamentul alături |
| `app/monitoring` | Rulări și raportul săptămânal |
| `components/activity` | Abonamentul la `monitoringEvents` și panoul „Activitate” |
| `graphql/*.graphql` | Operațiile site-ului; `gql/` e generat de codegen și intră în git |
| `mocks/` | Datele și „serverul” mock |
| `lib/urql.ts` | Clientul urql și alegerea modului de date |

## Demo-ul live pe mock-uri

1. Pe `/campaigns/1/graf` („Lansare băutură energizantă iarnă”), `mock.ana` are potrivire mare, dar e penalizată de `mock.bogdan` (muchia roșie), la care „alcool sau pariuri” apare în clipuri.
2. Pe `/monitoring`, apasă „Rulează monitorizarea acum”. În panoul „Activitate” apar progresul și alertele. Clipul nou al lui `mock.ana` o arată cu `mock.bogdan` și un cod Superbet: muchia se întărește, scorul scade, iar alertele duc la dosar, cu criteriul schimbat evidențiat.
3. Varianta de rezervă: pe dosarul lui `mock.ana` sau `mock.florin`, butonul „Procesează clip nou”.
