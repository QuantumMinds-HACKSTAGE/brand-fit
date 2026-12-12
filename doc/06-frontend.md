# 06. Frontend

Site-ul este `apps/web`: Next.js (App Router) + TypeScript, Cytoscape.js pentru graf, Tailwind pentru stil. Datele vin prin GraphQL cu urql. Operațiile stau în `apps/web/graphql/*.graphql`, iar `pnpm codegen` generează documente tipizate în `apps/web/gql/`; tipurile nu se scriu de mână.

Până când backend-ul e gata, frontend-ul lucrează pe fișiere mock în `apps/web/mocks/`, cu exact forma răspunsurilor din `02`. Trecerea pe API real înseamnă schimbarea unei singure variabile `NEXT_PUBLIC_USE_MOCKS`.

## Ecrane

Utilizatorii sunt profesioniști (brand partnerships), deci ecranele arată toate cifrele și dovezile, nu doar un rezumat. Termenii tehnici (λ, încredere, penalizare) au o explicație la hover, iar fiecare afirmație duce la clipul din care vine.

| Ecran | Rută | Operații GraphQL | Ce arată |
| --- | --- | --- | --- |
| Clip | `/video/[id]` | `VideoPage` | Clipul, semnalele cu intervale și dreptunghiuri, transcrierea pe rânduri |
| Adaugă influencer | `/influencer/nou` | `addInfluencer`, `backgroundFlags` | Contul, întrebările în limbaj natural, flag-urile standard |
| Influenceri | `/` | `influencers`, `addInfluencer`, `backgroundFlags` | Tabelul conturilor (stare, followeri, clipuri procesate, views, ER, anomalii, acoperirea dosarului, criterii urmărite, semnalele găsite de verificarea de fond, alerte), cu filtre și sortare; secțiunea „Adaugă influencer” |
| Dosar influencer | `/influencer/[id]` | `InfluencerPage`, `BackgroundCheck`, `runBackgroundCheck`, `refreshInfluencer`, `searchClips`, `addCustomCriterion` | Verificarea de fond, brief-ul de urmărire și criteriile urmărite, profilul pe propoziții, secțiunile pe criterii cu dovezi, scorul pentru o campanie, metricile, vecinii. Pentru un cont în coadă: etapele analizei |
| Campanii | `/campaigns` | `campaigns`, `createCampaign` | Lista și formularul de brief nou |
| Brief și clasament | `/campaigns/[id]` | `campaign { scores team }`, `updateCampaignParsed`, `scoreCampaign`, `setCampaignActive` | Brief-ul parsat editabil, condițiile excluse și la cine au fost găsite, echipa propusă, clasamentul cu fit, risc, penalizare și scor |
| Graful campaniei | `/campaigns/[id]/graf` | `GraphPage`, `CampaignPanel`, `scoreCampaign` | Graful colorat după scorul campaniei, clasamentul alături, filtrul „doar candidații și vecinii lor” |
| Monitorizare | `/monitoring` | `monitoringRuns`, `monitoringRun { reportMd }`, `runMonitoring` | Istoricul rulărilor, raportul săptămânal, butonul „Rulează monitorizarea acum” |

Graful nu are pagină proprie: se deschide doar dintr-o campanie, pentru că fără scor și fără condiții excluse nu are ce arăta (culoarea, conturul roșu și muchiile care penalizează țin toate de campanie).

## Adaugă influencer

Adăugarea are două efecte, separate de campanii:

1. **Graf.** Contul apare imediat ca nod „în coadă” (contur punctat albastru), iar legăturile lui se completează pe măsură ce clipurile sunt procesate.
2. **Verificare de fond** (`04`, „Verificarea de fond”). Se caută în clipuri semnalele standard (`backgroundFlags`) și întrebările din brief-ul de urmărire. Rezultatul e descris în limbaj natural, într-un rezumat de 3–6 propoziții, plus un tabel pe semnale: găsit sau negăsit, n/N clipuri, încrederea și „de verificat” sub 0.8. Se pot deschide citatele, cu tipul dovezii și link spre clip. Cât timp contul e în coadă, cardul arată `PENDING` și lista a ce se va căuta. Butonul „Rulează din nou” apelează `runBackgroundCheck`. Verificarea nu schimbă niciun scor.

Pagina `/influencer/nou` cere platforma, handle-ul sau link-ul profilului (din link se recunoaște și platforma), numele afișat opțional, „în roster” și brief-ul de urmărire: ce vrea echipa să afle despre cont. Site-ul împarte brief-ul în întrebări, câte una pe rând, și le arată înainte de trimitere; omul poate scoate oricare. Fiecare întrebare păstrată devine un criteriu urmărit (`14`). Întrebările refuzate de plan se afișează cu motivul. Detaliile mutației sunt în `02`, „Adăugarea unui influencer”.

Un cont adăugat are starea „în coadă” până la descărcare, apoi „în procesare”, apoi „analizat”. Pagina lui arată etapele și criteriile urmărite „în așteptare”; dosarul și scorurile apar după procesare. Un nod extern din graf poate fi trecut în lista conturilor urmărite din pagina lui.

Panoul „Activitate” se deschide din clopoțelul din bara de sus, pe toate paginile; numărul arată alertele necitite. Se abonează la subscription-ul `Activity` (vezi 02) și afișează alertele live, cu severitatea, influencerul și link spre clip. Nodurile cu alerte necitite au un badge în graf. În timpul unei rulări, panoul arată progresul (conturi verificate, clipuri noi). Dosarul are un buton „Actualizează” care apelează mutația `refreshInfluencer`.

Panouri care se deschid peste graf, fără schimbarea paginii:

1. Click pe nod: profilul pe scurt, cu clipurile-sursă, scorul pentru campanie și explicația, cu link spre dosarul complet.
2. Click pe muchie: query-ul `edge(source, target) { interactions { ... } }`, lista de interacțiuni cu tipul, data și link-ul clipului.

## Stilul vizual

Fundal alb, text aproape negru, mult spațiu; imaginile (pozele de profil și coperțile clipurilor) aduc culoarea. Secțiunile se despart prin spațiu și linii subțiri, nu prin carduri. Fontul e Poppins, din fișiere locale (`apps/web/app/fonts`, licență OFL), deci site-ul merge și fără internet.

- **Navigarea:** bară sus (logo, pagini, căutare de influenceri, clopoțelul „Activitate”). Nu există bară laterală. Pe telefon paginile stau într-o bară jos, iar căutarea și activitatea se deschid pe tot ecranul.
- **Telefon:** sub 768 px layout-ul se schimbă, nu se micșorează: o coloană, tabelele devin liste, ferestrele devin foi pe tot ecranul, ținte de atingere de minimum 44 px.
- **Logo:** textul din `logo.png` e alb, deci pe bara deschisă se folosește litera B (`apps/web/public/icon.png`) lângă numele scris cu Poppins.
- **Poze:** pozele de profil publice și coperțile clipurilor sunt copiate pe computebox (`avatars/`, `covers/`, cu `tools/media/fetch_images.py`) și servite de API sub `/media/` (`02`). Fără poză: inițiale pe gri. Nu se face recunoaștere facială.
- **Culorile semnalelor** arată siguranța, nu categoria (`apps/web/lib/flags.ts`): roșu = confirmat în imagine sau citat exact; galben = „de verificat”, un cuvânt găsit automat; gri = informativ (logo-uri, simboluri religioase). Categoria e scrisă mereu. Accentul albastru e pentru linkuri, selecție și seria principală din grafice.
- **Prima pagină:** galeria influencerilor, cu poze; filtre, sortare și tabel la cerere.
- **Pagina influencerului**, de sus în jos:
  1. numele, handle-ul, celelalte conturi găsite în bio, câteva cifre și graficele. Numele legal apare „neconfirmat” până îl scrie un om; numele afișat pe TikTok nu se prezintă ca nume legal;
  2. clipurile, câte 30, de la cele mai controversate, cu un steag în colțul din dreapta sus; alături, o coloană cu previzualizarea rețelei (la click se deschide peste pagină) și cifrele despre semnale;
  3. verificarea de fond, dosarul, căutarea în clipuri, scorul campaniei, vecinii și alertele.
- **Pagina unui clip** (`/video/[id]`, se deschide în alt tab): playerul cu dreptunghiuri pe ce a găsit detectorul, axa timpului cu intervalele semnalelor, lista lor și transcrierea pe rânduri, sincronizată, cu pasajele marcate.
- **Ordinea „controversate”** (`Video.controversy`) e doar o ordine de citire. Nu se afișează ca notă, nu e risc și nu intră în scor. Un clip fără semnale nu e „curat”: pagina spune câte clipuri au fost citite integral.

## Codificarea vizuală a grafului

| Element | Codificare |
| --- | --- |
| Culoarea nodului | Scorul pentru campanie, de la gri (0) la verde (1) |
| Conturul nodului | Roșu dacă `risk ≥ 0.3`, adică o condiție exclusă din brief a fost găsită în clipuri |
| Mărimea nodului | Logaritmul numărului de followeri |
| Nod extern | Gri deschis, fără scor, etichetă „neanalizat” |
| Nod adăugat, în coadă | Albastru deschis, contur punctat, etichetă „în coadă” |
| Grosimea muchiei | `weight` |
| Muchie roșie | `penalizing = true` pentru campania selectată |
| Muchie punctată | Doar afinitate (sunet sau brand comun), fără apropiere |

Pe pagina influencerului, rețeaua lui (`Influencer.network`) folosește aceeași codificare, plus culoarea legăturii: verde = colaborare directă, albastru = mențiune, gri punctat = doar sunet comun. Perechea verde–albastru a fost verificată pentru daltonism. Conturile neurmărite sunt gri.

Layout-ul `cose` din Cytoscape pentru început. Pozițiile se salvează după primul layout, ca graful să nu se rearanjeze la fiecare scorare.

## Momentul live din demo

Butonul „Rulează monitorizarea acum”, cu backend-ul în `DEMO_MODE=true` (vezi `10-monitorizare.md`). Juriul vede progresul rulării în panoul „Activitate”, apoi alertele pe rând. La click pe o alertă: criteriile schimbate se evidențiază în dosar, muchia nouă sau întărită pulsează în graf, scorul se mișcă de la valoarea veche la cea nouă.

Varianta de rezervă, dacă monitorizarea nu e gata: butonul „Procesează clip nou” pe dosar, care apelează mutația `processVideo` pentru un clip rezervat și arată același diff.

## Fallback

Site-ul și API-ul stau pe serverul Hetzner, deci fără internet la locație nu se pot accesa. Fallback-ul este rularea locală pe laptopul de demo: Postgres local cu snapshot-ul `pg_dump` de la ora 19, `pnpm dev`, backend-ul în `DEMO_MODE=true`. Varianta extremă, dacă nici API-ul local nu merge: `NEXT_PUBLIC_DEMO_CACHE=true`, iar un exchange urql din `lib/urql.ts` răspunde la fiecare operație cu rezultatul salvat de `scripts/exportDemoCache.ts` în `apps/web/public/demo_cache/{numeOperatie}.json`. Pentru operațiile cu variabile, fișierul este `{numeOperatie}.{var1=val1_var2=val2}.json`, cu variabilele nevide sortate alfabetic; `{numeOperatie}.json` rămâne fallback-ul. Subscription-ul `Activity` se reia din `Activity.json` (o listă de rezultate cu `delayMs`) după mutația `RunMonitoring`. Detalii în `apps/web/lib/demoCacheExchange.ts`. Ambele variante se testează cu Wi-Fi-ul oprit înainte de prezentare.
