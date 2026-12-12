# 06. Frontend

Site-ul este `apps/web`: Next.js (App Router) + TypeScript, Cytoscape.js pentru graf, Tailwind pentru stil. Datele vin prin GraphQL cu urql. Operațiile stau în `apps/web/graphql/*.graphql`, iar `pnpm codegen` generează documente tipizate în `apps/web/gql/`; tipurile nu se scriu de mână.

Până când backend-ul e gata, frontend-ul lucrează pe fișiere mock în `apps/web/mocks/`, cu exact forma răspunsurilor din `02`. Trecerea pe API real înseamnă schimbarea unei singure variabile `NEXT_PUBLIC_USE_MOCKS`.

## Ecrane

| Ecran | Rută | Operații GraphQL | Ce arată |
| --- | --- | --- | --- |
| Graf + campanie | `/` | `GraphPage`, `scoreCampaign` | Graful pe tot ecranul, panoul de campanie în dreapta cu clasamentul |
| Dosar influencer | `/influencer/[id]` | `InfluencerPage`, `refreshInfluencer` | Sinteza, secțiunile pe criterii cu dovezi, metricile, vecinii |
| Campanii | `/campaigns` | `campaigns`, `createCampaign` | Lista și formularul de brief nou |
| Detaliu campanie | `/campaigns/[id]` | `campaign { scores team }`, `updateCampaignParsed`, `scoreCampaign`, `setCampaignActive` | Brief-ul parsat editabil, clasamentul, echipa propusă |

| Monitorizare | `/monitoring` | `monitoringRuns`, `monitoringRun { reportMd }`, `runMonitoring` | Istoricul rulărilor, raportul săptămânal, butonul „Rulează monitorizarea acum” |

Panoul „Activitate” stă permanent în bara laterală, pe toate paginile. Se abonează la subscription-ul `Activity` (vezi 02) și afișează alertele live, cu severitatea, influencerul și link spre clip. Nodurile cu alerte necitite au un badge în graf. În timpul unei rulări, panoul arată progresul (conturi verificate, clipuri noi). Dosarul are un buton „Actualizează” care apelează mutația `refreshInfluencer`.

Panouri care se deschid peste graf, fără schimbarea paginii:

1. Click pe nod: rezumatul dosarului, scorul pentru campania activă și explicația, cu link spre dosarul complet.
2. Click pe muchie: query-ul `edge(source, target) { interactions { ... } }`, lista de interacțiuni cu tipul, data și link-ul clipului.

## Codificarea vizuală a grafului

| Element | Codificare |
| --- | --- |
| Culoarea nodului | Scorul pentru campania selectată, de la gri (0) la verde (1); fără campanie, o singură culoare neutră |
| Conturul nodului | Roșu dacă `risk ≥ 0.3` |
| Mărimea nodului | Logaritmul numărului de followeri |
| Nod extern | Gri deschis, fără scor, etichetă „neanalizat” |
| Grosimea muchiei | `weight` |
| Muchie roșie | `penalizing = true` pentru campania selectată |
| Muchie punctată | Doar afinitate (sunet sau brand comun), fără apropiere |

Layout-ul `cose` din Cytoscape pentru început. Pozițiile se salvează după primul layout, ca graful să nu se rearanjeze la fiecare scorare.

## Momentul live din demo

Butonul „Rulează monitorizarea acum”, cu backend-ul în `DEMO_MODE=true` (vezi `10-monitorizare.md`). Juriul vede progresul rulării în panoul „Activitate”, apoi alertele pe rând. La click pe o alertă: criteriile schimbate se evidențiază în dosar, muchia nouă sau întărită pulsează în graf, scorul se mișcă de la valoarea veche la cea nouă.

Varianta de rezervă, dacă monitorizarea nu e gata: butonul „Procesează clip nou” pe dosar, care apelează mutația `processVideo` pentru un clip rezervat și arată același diff.

## Fallback

Site-ul și API-ul stau pe serverul Hetzner, deci fără internet la locație nu se pot accesa. Fallback-ul este rularea locală pe laptopul de demo: Postgres local cu snapshot-ul `pg_dump` de la ora 19, `pnpm dev`, backend-ul în `DEMO_MODE=true`. Varianta extremă, dacă nici API-ul local nu merge: `NEXT_PUBLIC_DEMO_CACHE=true`, iar un exchange urql din `lib/urql.ts` răspunde la fiecare operație cu rezultatul salvat de `scripts/exportDemoCache.ts` în `apps/web/public/demo_cache/{numeOperatie}.json`. Pentru operațiile cu variabile, fișierul este `{numeOperatie}.{var1=val1_var2=val2}.json`, cu variabilele nevide sortate alfabetic; `{numeOperatie}.json` rămâne fallback-ul. Subscription-ul `Activity` se reia din `Activity.json` (o listă de rezultate cu `delayMs`) după mutația `RunMonitoring`. Detalii în `apps/web/lib/demoCacheExchange.ts`. Ambele variante se testează cu Wi-Fi-ul oprit înainte de prezentare.
