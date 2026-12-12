# 07. Planul echipei

**DE COMPLETAT** Numele membrilor pe roluri și ora exactă de start.

## Roluri

| Rol | Deține | Fișiere de referință | Membru |
| --- | --- | --- | --- |
| Date | Ingestie, clipuri, ffmpeg, speech to text, pachete, monitorizare | 03, 10 | |
| AI | Dosar, prompturi, metrici calculate, validare | 04, 05, 08, prompts/ | |
| Graf | Interacțiuni, muchii, scorare, campanii, API | plan-graf-influenceri, 02 | |
| Frontend și pitch | UI, demo live, fallback, slide-uri | 06, 09 | |

Cu 3 membri, Frontend și pitch preia și parsarea brief-ului, iar AI preia API-ul. Cu 2 membri, unul face Date și AI, celălalt Graf și Frontend, iar pitch-ul se face împreună din ora 19.

## Ore (relative la start)

| Interval | Date | AI | Graf | Frontend și pitch |
| --- | --- | --- | --- | --- |
| 0–1 | Serverul Hetzner: Docker, ffmpeg, yt-dlp, Postgres; seeds.csv | Schemele zod din `packages/shared`, config criterii, prompturile v1 | Monorepo pnpm, Fastify + Mercurius, `schema.graphql` din 02, codegen, schema Drizzle | Scheletul Next.js, clientul urql, mock-urile din 02 |
| 1–3 | Prima rulare Apify, snowball | Testează extragere-dosar pe 5 pachete făcute de mână | Interacțiuni din metadate | Graful pe mock-uri |
| 3–7 | Descărcare, ffmpeg, transcrieri, pachete în flux | Extractor și merger, primele dosare reale | Formula muchiilor, query-ul `graph` pe date reale | Dosarul și panoul de muchie |
| 7–12 | Toate conturile procesate până la pachete | Renderer, metricile calculate, `summary` | Parsare brief, fit, risk, penalty, explanation | Panoul de campanie și clasamentul |
| 12–16 | Monitorizare: runner, snapshot-uri, reguli de alertă, DEMO_MODE cu clipurile rezervate | Interacțiuni din LLM, setul de validare | Update incremental, mutația `processVideo` | Panoul „Activitate” pe subscription, momentul live și animația diff-ului |
| 16–19 | Subscription `monitoringEvents`, raportul săptămânal, scheduler-ul săptămânal, snapshot DB | Măsurarea preciziei, ajustarea prompturilor | Calibrare parametri, echipa propusă (bonus) | Pagina de monitorizare, demo cache, primele slide-uri |
| 19–21 | Repetiție și bug-uri | Repetiție și bug-uri | Repetiție și bug-uri | Repetiție, scriptul final |
| 21 | **Freeze de cod.** După ora 21 se repară doar ce strică demo-ul. | | | |
| 21–24 | Repetiții, întrebări din 09, fallback testat fără internet | | | |

## Puncte de integrare

| Oră | Ce trebuie să meargă cap-coadă |
| --- | --- |
| 3 | Un pachet real → DB → query `graph` → graful afișat |
| 7 | 10 influenceri cu dosare reale vizibile în UI |
| 12 | Un brief → clasament cu explicații în UI |
| 16 | Rulare de monitorizare în DEMO_MODE, alertele apar live în UI cu diff-ul |
| 19 | Demo-ul complet rulează de două ori la rând fără intervenție |

La fiecare punct de integrare: 10 minute, toți, merge pe `main`, se rulează fluxul, se notează în `decizii.md` ce s-a schimbat.

## Convenții git

1. `main` trebuie să ruleze mereu. Nimeni nu face push direct pe `main` după ora 3.
2. Branch-uri `rol/descriere-scurta`, de exemplu `graf/scoring` sau `ai/merger`.
3. Pull request-uri mici, de maxim o oră de lucru, aprobate de oricine din echipă.
4. Fișierele din `data/` și `.env` nu intră în git. Cheile API se dau pe chat privat, nu în cod.
5. Un contract din 02 se schimbă doar după ce anunți pe grup. După orice schimbare în `schema.graphql`, rulezi `pnpm codegen` și faci commit și la fișierele generate.

## Ce taiem dacă rămânem în urmă

În această ordine: echipa propusă, al doilea hop în graf, raportul săptămânal, clasificarea relației cu LLM (tagurile din descriere intră direct ca mențiuni, cu riscul ca un clip de conflict să devină muchie), monitorizarea (revenim la butonul „Procesează clip nou”), momentul live (înlocuit cu un diff precalculat), metricile de creștere.
