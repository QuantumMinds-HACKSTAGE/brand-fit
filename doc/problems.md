# Probleme găsite și cum le reparăm

Stare la 2026-12-12, după citirea întregii documentații, a codului din `apps/web` și `packages/shared` și a `tools/download/dl.py`. Fiecare problemă are cauza, efectul și o reparare propusă. Repararea care schimbă un contract se face întâi în `02-contracte-api-si-date.md`, iar o decizie nouă intră în `decizii.md`.

## Rezolvate în documentație pe 2026-12-12 (Vlad)

| # | Cum |
| --- | --- |
| 1 | Parțial: fără Apify (decizii.md); mențiunile se potrivesc cu numele afișate cunoscute (`02`, „Potrivirea identității”). Graful din metadate rămâne rar până la numele rostite din transcrieri |
| 2 | Parțial: pachetul citește comentariile din `comments/` dacă există (`02`, `03`); trecerea yt-dlp pentru comentarii încă nu rulează |
| 3 | Raportul de snowball din procesare (`03`); toate conturile se procesează, verificarea de vârstă rămâne doar pentru demo (decizii.md) |
| 7 | Sursa unică e structura din `11`, prin `DATA_ROOT`; `01` și `03` rescrise |
| 12 | Încrederea după tipul dovezii, noisy-OR (`05`, `02` DossierDiff, prompturile) |
| 17 | Indici unici pe interacțiuni (`02`) |
| 19 | Aliasuri automate din numele afișat, cu excepții; coloana `aliases` în `seeds-draft.csv` (`02`, `03`) |
| 22 | Parțial: dovezile sub 0.8 se afișează „de verificat” (`05`) |

## Rezolvate în cod și date pe 2026-12-12 (David)

| # | Cum |
| --- | --- |
| 1 | Mențiunile au handle și ID de utilizator reale din pagina clipului pentru 6.337 din 7.047 clipuri (`tools/details`); pentru rest se folosește textul descrierii. `tools/interactions` produce candidații pentru clasificarea relației: 68 de mențiuni între conturile din listă și 45 de conturi din afara listei taguite de cel puțin 2 influenceri (raportul de snowball) |
| 2 | Comentariile sunt descărcate pentru 7.054 din 7.055 postări (`tools/stats`), exportate în `comments/…` |
| 8 | Followerii și cifrele vin din `tools/stats`; `update.py` rulează din oră în oră pe computebox, cu o rundă completă pe zi, și adaugă măsurări în `influencer_snapshots` și `video_snapshots`; postările dispărute primesc `deleted_at` |
| 26 | Reparat în `dl.py`: o postare care nu se poate descărca primește un marcaj `.skipped` și contul se închide; o revendicare o eliberează doar proprietarul ei |

## Rezumat

| # | Problemă | Gravitate | Rol | Când |
| --- | --- | --- | --- | --- |
| 1 | Graful riscă să aibă foarte puține muchii | Critic | Date, Graf | Acum |
| 2 | Comentariile nu se descarcă | Critic | Date | Acum |
| 3 | Lista de conturi nu vine din snowball; minorii nu sunt verificați | Critic | Date | Acum |
| 4 | Povestea demo-ului nu e garantată pe date reale | Critic | Graf, Pitch | Până la ora 7 |
| 5 | Volum prea mare pentru timpul disponibil | Critic | Date, AI | Acum |
| 6 | `apps/api` nu există; serverul nu e pregătit | Critic | Graf | Acum |
| 7 | Ingestia e descrisă în trei feluri | Important | Date | Ora 1 |
| 8 | Monitorizarea depinde de Apify | Important | Date | Ora 12 |
| 9 | Infrastructura din `01` nu mai corespunde | Important | Graf | Ora 3 |
| 10 | `decizii.md` se contrazice | Important | Oricine | Acum |
| 11 | Răspunsul din `09` despre surse e depășit | Important | Pitch | Ora 19 |
| 12 | Încrederea penalizează dovezile clare | Important | AI, Graf | Ora 7 |
| 13 | `m_c` vine din LLM: lent, instabil, contrazice principiul | Important | Graf, AI | Ora 7 |
| 14 | Criteriile neverificate primesc 0.5 | Mărunt | Graf | Ora 12 |
| 15 | `audience` din brief e ignorat | Mărunt | Graf | Ora 12 |
| 16 | Alerta `asociere_riscanta` nu spune pentru ce campanie | Mărunt | Date | Ora 12 |
| 17 | Interacțiuni numărate de mai multe ori din același clip | Important | Graf | Ora 3 |
| 18 | `lambda` și `sensitivity` vin amândouă de la LLM | Mărunt | Graf | Ora 7 |
| 19 | Aliasurile nu au proprietar | Important | Date | Ora 3 |
| 20 | Brief-ul de demo cu băutură energizantă pentru 16–24 de ani | Important | Pitch | Ora 12 |
| 21 | Conflict de interese al utilizatorului | Important | Pitch | Ora 19 |
| 22 | Rezultate jenante pe persoane reale | Critic | AI, Pitch | Ora 16 |
| 23 | Lipsește demografia audienței | Mărunt | Pitch | Ora 19 |
| 24 | Multi-platform doar pe hârtie | Mărunt | Oricine | Ora 3 |
| 25 | Posibil conflict `graphql` 17 cu Mercurius | Important | Graf | Ora 1 |
| 26 | Bug-uri în `dl.py` | Important | Date | Acum |
| 27 | Securitatea serverului | Important | Graf | Ora 3 |
| 28 | Setup local incomplet | Mărunt | Oricine | Ora 1 |

## Critice: pot strica demo-ul

### 1. Graful riscă să aibă foarte puține muchii

**Problema.** Muchiile puternice vin din metadate: postări colab, duet, stitch, `collab_handles`. Acestea erau furnizate de Apify. `.info.json` de la `yt-dlp` pentru TikTok probabil nu le conține pe toate (de verificat). Rămân mențiunile din descriere și numele rostite găsite de LLM, iar o singură mențiune dă `w = 1 − exp(−0.5 · 0.4) = 0.18`, sub pragul de penalizare de 0.2. Fără muchii nu există momentul central al pitch-ului: „fit mare, dar penalizat de un vecin”.

**Reparare.**

1. Acum: `python tools/download/dl.py --only selly --limit 3`, apoi deschidem un `meta/tiktok/selly/<id>.json` și notăm ce câmpuri există (mențiuni structurate, colab, duet, stitch, sunet, followeri).
2. Dacă lipsesc, folosim varianta hibridă din `13`: `yt-dlp` rămâne pentru fișierele video, iar un actor Apify ia doar metadatele (colab, duet, stitch, mențiuni, comentarii, followeri). Costul e mic (circa 0,2–2 USD per 1.000 de rezultate).
3. La ora 3, test de densitate: câte perechi au `w ≥ 0.2` doar din metadate. Dacă sunt sub 10, extindem lista prin snowball (vezi 3) și afișăm în UI și muchiile de afinitate (sunet comun), punctate.

### 2. Comentariile nu se descarcă

**Problema.** `dl.py` nu folosește `--write-comments`, deci `top_comments` rămâne gol. Criteriul `reactia_audientei` nu are date, iar răspunsul din `09` despre demografie („estimăm piața din limba comentariilor”) nu mai are pe ce se baza.

**Reparare.**

1. O trecere separată, după descărcare, doar pentru comentarii: `yt-dlp --skip-download --write-comments` pe URL-urile din manifest, cu rezultatul în `/srv/brandfit/comments/tiktok/<handle>/<video_id>.json`. Nu se amestecă cu `meta/`, a cărui prezență marchează clipul ca terminat.
2. Limităm la primele 20–30 de comentarii per clip; ne trebuie doar cele de top.
3. Dacă `yt-dlp` e blocat la comentarii, le luăm din același actor Apify de la punctul 1.

### 3. Lista de conturi nu vine din snowball; minorii nu sunt verificați

**Problema.** `03` cere pornirea de la 8–10 conturi Global Records și extinderea după mențiuni, ca setul să fie format din conturi chiar legate între ele. `accounts.txt` are 36 de conturi fixe, fără nicio verificare că apar împreună. Regula „excludem conturile care par ale unor minori” nu e aplicată nicăieri.

**Reparare.**

1. Din metadatele deja descărcate, un script scurt care numără `@handle` din descrieri, per cont. Rezultatul e o matrice de co-mențiuni, care arată imediat dacă lista e conectată.
2. Handle-urile care apar în cel puțin 2 conturi din listă și nu sunt pe listă se adaugă în `accounts.txt` (snowball cu o iterație). Conturile izolate rămân, dar nu le folosim în povestea demo-ului.
3. `seeds-draft.csv` primește coloanele `in_roster`, `aliases`, `minor_verificat` (da/nu). Un om trece prin toate cele 36 de profiluri; orice cont neclar iese din demo.

### 4. Povestea demo-ului nu e garantată pe date reale

**Problema.** Demo-ul cere un influencer cu fit mare, legat cu `w ≥ 0.2` de un vecin cu cel puțin 2 clipuri recente cu pariuri sau alcool, plus un clip rezervat care schimbă scorul live. Dacă un astfel de caz nu există în date, demo-ul rulează pe mock-uri fictive și afirmația „pe date reale” cade.

**Reparare.**

1. Imediat ce avem matricea de la 3, alegem 5–8 perechi cu cele mai multe interacțiuni și le procesăm primele (transcriere, apoi dosar), înaintea restului setului.
2. Pe aceste perechi căutăm cazul: un vecin cu semnale de brand safety sau colaborări cu concurenți. Decizia de poveste se ia până la ora 7 și se notează în `decizii.md`.
3. Rezervăm pentru demo ultimele 1–2 clipuri ale nodurilor din poveste (`processed_at = null`).
4. Dacă până la ora 7 nu există un caz real: demo-ul arată graful și dosarele reale, iar penalizarea o arătăm pe mock-urile fictive ale lui Vlad, spunând explicit juriului că acel exemplu e simulat.

### 5. Volum prea mare pentru timpul disponibil

**Problema.** Trei luni de postări înseamnă 1.500–4.000 de clipuri și 30–80 de ore de audio, față de 20–30 de clipuri per cont în planul inițial. Fiecare clip cere transcriere și două apeluri LLM, iar dosarul se construiește strict cronologic per influencer. Punctul de integrare de la ora 7 cere deja 10 dosare reale.

**Reparare.**

1. Descărcarea continuă pentru tot (e ieftină și rulează în fundal).
2. Transcrierea și dosarele se fac în ordinea priorității: întâi conturile din povestea demo-ului (4), apoi ultimele 30 de clipuri ale fiecărui cont, apoi restul, doar dacă rămâne timp.
3. Monitorizăm ritmul la ora 3 (clipuri transcrise pe oră, dosare pe oră) și ajustăm plafonul de 30.

### 6. `apps/api` nu există; serverul nu e pregătit

**Problema.** Lipsesc baza de date, resolverele, extractorul, scorarea și monitorizarea. Pe computebox nu sunt instalate Node, Postgres, Docker sau ffmpeg. Este cel mai mare risc de calendar.

**Reparare.**

1. Ora 0–1: instalăm pe computebox Node 22, pnpm, Postgres 16 (sau Docker cu Postgres) și ffmpeg.
2. Drumul minim pentru API, în ordine: schema Drizzle; `loadFixtures.ts`; query-urile `graph`, `influencer` și `edge`; `createCampaign` și `scoreCampaign`; `processVideo`.
3. Monitorizarea în `DEMO_MODE` se implementează ca o buclă peste `processVideo` pe clipurile rezervate, care publică evenimente pe subscription. Rularea săptămânală reală, raportul săptămânal și echipa propusă se taie dacă la ora 12 nucleul nu merge.

## Documentație care se contrazice

### 7. Ingestia e descrisă în trei feluri

**Problema.**

| Aspect | `01` / `03` | `11` / `13` / `dl.py` |
| --- | --- | --- |
| Sursă | Apify | `yt-dlp` |
| Video | `data/media/{video_id}/video.mp4` | `/srv/brandfit/videos/tiktok/<handle>/<id>.mp4` |
| Metadate | `data/raw/...` | `/srv/brandfit/meta/tiktok/<handle>/<id>.json` |
| Audio | `.wav` mono 16 kHz | `.m4a` copiat fără recodare |

Cine scrie `package.ts` nu știe pe ce să se bazeze.

**Reparare.** Structura reală, din `11`, devine sursa unică. Rescriem secțiunile 2, 3 și 7 din `03` și structura `data/` din `01`. Audio: `.m4a` fără recodare pentru API-ul de transcriere; `.wav` mono 16 kHz doar pentru rezerva Whisper. `package.ts` citește din `/srv/brandfit/` printr-o singură variabilă de mediu, `DATA_ROOT`.

### 8. Monitorizarea depinde de Apify

**Problema.** `10` cere postările noi prin Apify, care nu mai e sursa. Nu e clar nici de unde vin followerii, de care depind snapshot-urile, mărimea nodurilor și criteriul `crestere`.

**Reparare.** Runner-ul refolosește listarea din `dl.py` (`--flat-playlist`, filtrată după dată) pentru postările din ultimele 8 zile. Followerii vin din `.info.json` dacă există câmpul (de verificat la 1), altfel din actorul Apify de profil. Actualizăm `10` în consecință; `DEMO_MODE` rămâne neschimbat.

### 9. Infrastructura din `01` nu mai corespunde

**Problema.** `01` spune Docker Compose cu Caddy, `data/` ca volum Docker și un VPS cu 4 vCPU / 8 GB. În realitate (`11`): nginx direct pe gazdă cu certbot deja funcțional, date în `/srv/brandfit`, 16 vCPU / 61 GB.

**Reparare.** Păstrăm nginx, care merge deja cu HTTPS, ca reverse proxy: `/` către Next.js pe portul 3000 și `/graphql` către API pe portul 4000, cu headerele `Upgrade` și `Connection` pentru WebSocket. Caddy dispare din plan. Actualizăm `01` și notăm decizia în `decizii.md`.

### 10. `decizii.md` se contrazice

**Problema.** Un rând spune „Apify pentru TikTok”, altul spune `yt-dlp`. Alegerea modelului de transcriere nu e trecută ca decizie.

**Reparare.** Rândul vechi primește la final „Înlocuit pe 2026-12-12: TikTok cu `yt-dlp`, vezi mai sus”. După testul pe 20 de clipuri din `13`, adăugăm decizia de transcriere, cu cine a luat-o.

### 11. Răspunsul din `09` despre surse e depășit

**Problema.** „Servicii de colectare existente” nu mai e adevărat. Un juriu din industrie poate insista pe întrebarea despre termenii TikTok.

**Reparare.** Răspuns nou: „Pentru prototip am folosit doar conținut public, descărcat cu unelte open-source, ca să demonstrăm analiza. În producție, creatorii din roster își conectează conturile prin login-ul oficial, iar pentru restul folosim programele de parteneriat TikTok și Meta.”

## Logica de scor

### 12. Încrederea penalizează dovezile clare

**Problema.** `confidence = min(1, n/5) × decay`. O singură reclamă explicită la Superbet dă încredere 0.2; cu severitate 0.8, riscul e 0.16, sub pragul de 0.3. Riscul nu se propagă și abia atinge scorul propriu. Formula amestecă „cât de sigur sunt” cu „cât de des apare”.

**Reparare.** Fiecare dovadă primește o certitudine, după tipul ei, stabilită în cod:

| Tip dovadă | Certitudine |
| --- | --- |
| Reclamă marcată (#ad, parteneriat plătit, cod promoțional) | 1.0 |
| Brand sau produs menționat explicit în transcript sau descriere | 0.8 |
| Vizibil doar în frame | 0.6 |
| Ambiguu | 0.3 |

Încrederea devine noisy-OR peste dovezi, cu decay per dovadă:

```latex
confidence = 1 - \prod_k \big(1 - c_k \cdot 0.5^{\,v_k / 90}\big)
```

O reclamă clară recentă dă aproape 1; mai multe semnale slabe se adună. Schimbarea de contract: `DossierDiff.updates[]` primește câmpul `evidence_type` (`reclama_marcata | mentiune_explicita | frame | ambiguu`), pe care LLM-ul îl alege dintr-o listă închisă. Actualizăm `02`, `05` și promptul `extragere-dosar.md`.

### 13. `m_c` vine din LLM

**Problema.** Potrivirea pe criteriu `m_c` e o cifră dată de LLM, ceea ce contrazice principiul „cifrele vin din cod”. `scoreCampaign` înseamnă aproximativ 36 × 3–5 apeluri, deci e lent în demo, iar scorul se poate mișca între rulări fără date noi. Pentru criteriile calculate (performanță, creștere), LLM-ul ar compara cifre cu text.

**Reparare.**

1. LLM-ul întoarce o etichetă, nu o cifră: `da | partial | nu | necunoscut`. Codul o transformă în 1.0 / 0.5 / 0.0 / neverificat.
2. Un singur apel per influencer și campanie, cu toate criteriile cerute.
3. Cache în tabela `fit_cache(campaign_id, influencer_id, criterion_id, dossier_updated_at, label)`. Se recalculează doar când se schimbă intrarea din dosar. În demo, la un clip nou se recalculează doar influencerul atins.
4. Criteriile `computed` se potrivesc în cod: `ParsedBrief.required[]` primește opțional `min_percentile` (de exemplu, performanță peste percentila 0.5).

### 14. Criteriile neverificate primesc 0.5

**Problema.** Un influencer cu puține date poate ieși peste unul analizat care se potrivește doar parțial.

**Reparare.** Păstrăm 0.5 în formulă, dar calculăm `coverage` = ponderea criteriilor verificate. În clasament, influencerii cu `coverage < 0.5` primesc eticheta „date insuficiente” și apar sub ceilalți, indiferent de scor.

### 15. `audience` din brief e ignorat

**Problema.** Vârsta și țara se parsează, apoi nu se folosesc nicăieri.

**Reparare.** `audience.language` și `audience.countries` se transformă automat într-un criteriu cerut pe `limba_piata`, cu pondere 0.7. `audience.age_range` se afișează în UI ca „neverificabil fără acces oficial”, ca să fie clar că nu e ignorat din greșeală.

### 16. Alerta `asociere_riscanta` nu spune pentru ce campanie

**Problema.** Riscul depinde de campanie, dar regula din `10` folosește `risk ≥ 0.3` fără campanie.

**Reparare.** Regula se evaluează per campanie activă, iar alerta primește `campaign_id`. Câmpul există deja în tabela `alerts`.

### 17. Interacțiuni numărate de mai multe ori din același clip

**Problema.** Același clip poate produce tag din metadate, co-apariție confirmată de LLM și mențiune în descriere pentru aceeași pereche. Fiecare se adună în `w`.

**Reparare.** O singură interacțiune per `(video_id, src_id, dst_id)`, cu tipul cel mai puternic (co_appearance > duet_stitch > mention). Index unic în `interactions` pe aceste trei coloane, cu `ON CONFLICT` care păstrează tipul mai puternic. Actualizăm `02`.

### 18. `lambda` și `sensitivity` vin amândouă de la LLM

**Problema.** Pot ieși incoerente (de exemplu `mare` cu 0.6). Promptul spune „lași câmpul gol”, dar zod cere ambele câmpuri obligatoriu.

**Reparare.** LLM-ul dă doar `sensitivity`; `lambda` se calculează în cod din `LAMBDA_BY_SENSITIVITY`, care există deja în `packages/shared/src/schemas/brief.ts`. În zod, `sensitivity` are default `medie`, iar promptul spune „dacă nu reiese din brief, medie”.

### 19. Aliasurile nu au proprietar

**Problema.** Numele rostite se leagă de influenceri doar prin aliasuri „puse manual”, dar nimeni nu are sarcina în `07`.

**Reparare.** Rolul Date, la ora 1–3, completează coloana `aliases` din `seeds-draft.csv`. Pornim automat de la `uploader` / numele afișat din `.info.json` și de la prenume, apoi un om verifică. Potrivirea se face fără diacritice și fără majuscule.

## Ideea și pitch-ul

### 20. Brief-ul de demo cu băutură energizantă pentru 16–24 de ani

**Problema.** Dacă îmi amintesc bine, România a interzis în 2024 vânzarea băuturilor energizante către minori (de verificat legea exactă). Un brief care țintește și persoane de 16–17 ani arată prost în fața juriului. Același brief e în `02` și în mock-uri.

**Reparare.** Schimbăm intervalul în 18–24 de ani sau alegem alt produs. Mai bine pentru juriu: un brief pentru promovarea Beach, Please! sau o lansare de piesă Global Records, ambele prevăzute deja în `prompts/parsare-brief.md`.

### 21. Conflict de interese al utilizatorului

**Problema.** Global Records vinde creatorii din roster către branduri; un instrument care le scoate în evidență riscurile nu va fi arătat brandurilor.

**Reparare.** Pitch-ul spune explicit că e un instrument intern:

1. „Știi înaintea brandului ce va găsi brandul”: pregătirea propunerii.
2. Protecția rosterului: alertă când un creator intră într-o asociere riscantă.
3. Potrivirea corectă creator–brand, care reduce campaniile eșuate.

### 22. Rezultate jenante pe persoane reale

**Problema.** Un fals pozitiv („alcool”, „pariuri”) despre un creator real, afișat în fața oamenilor de la Global Records, e un risc mai mare decât un bug. Validarea din `08` se face pe doar 25 de clipuri.

**Reparare.**

1. În UI apar doar flag-urile cu cel puțin o dovadă de certitudine 0.8 sau mai mare (vezi 12). Celelalte apar ca „de verificat”, nu ca acuzație.
2. Un om trece prin dosarul fiecărui nod care poate apărea pe ecran în demo, la ora 16, și corectează sau ascunde ce e greșit.
3. Opțional, `DEMO_ANONYMIZE=true`: nodurile cu risc apar pe ecran cu inițiale în loc de handle. Povestea rămâne la fel de clară, fără să expunem pe cineva.

### 23. Lipsește demografia audienței

**Problema.** E primul criteriu pentru un brand. Răspunsul pregătit în `09` e onest, dar fără comentarii (vezi 2) nici estimarea promisă nu mai există.

**Reparare.** După repararea de la 2, `limba_piata` folosește și limba comentariilor. În pitch spunem clar: „limba și piața le estimăm din comentarii; vârsta și genul audienței vin doar cu acces oficial”.

### 24. Multi-platform doar pe hârtie

**Problema.** Documentația, criteriile și UI-ul promit TikTok, Instagram, YouTube și Spotify, dar se colectează doar TikTok. Aceeași persoană pe două platforme ar deveni două noduri, pentru că nu există o entitate „persoană”.

**Reparare.** Scriem în `00` și `03`: „în hackathon, doar TikTok; restul platformelor sunt în roadmap”. Enum-ul `Platform` rămâne. Pentru roadmap notăm că va fi nevoie de un tabel `persons` peste `influencers`.

## Tehnic

### 25. Posibil conflict `graphql` 17 cu Mercurius

**Problema.** `packages/shared` și `apps/web` folosesc `graphql@17`. Mercurius a cerut istoric `graphql@16`. Două versiuni în același proces dau eroarea „Cannot use GraphQLSchema from another module or realm”.

**Reparare.** La crearea `apps/api`, verificăm peer dependency-ul Mercurius. Dacă cere 16, fixăm o singură versiune în tot workspace-ul cu `pnpm.overrides` în `package.json` din rădăcină (`"graphql": "^16"`) și rulăm din nou `pnpm codegen`. urql și graphql-codegen merg și cu 16.

### 26. Bug-uri în `dl.py`

**Problema.**

1. Postările carusel foto pot eșua pe formatul `b[height>=1000]/b`. Un cont cu un eșec permanent nu primește niciodată `done` și e reluat la nesfârșit de toate mașinile.
2. După ce un cont abandonat e preluat de altă mașină, `finish(complete=False)` de pe prima mașină face `rm -rf` pe revendicarea celei noi.

**Reparare.**

1. În `fetch_one`, dacă descărcarea cu `FORMAT` eșuează, o a doua încercare cu `-f b`. Dacă și aceea eșuează cu o eroare permanentă (postare ștearsă, privată, fără format), scriem `meta/tiktok/<handle>/<id>.skipped` și nu o mai numărăm ca eșec. `existing_ids` ia în calcul și fișierele `.skipped`.
2. `finish` șterge revendicarea doar dacă `owner` e încă al acestui worker: `[ "$(cat {c}/owner)" = {worker} ] && rm -rf {c}`.

### 27. Securitatea serverului

**Problema.** Cinci oameni au `root` pe o mașină care conține și proiectele vechi ale lui David și are cheie fără parolă spre Storage Box-ul de 3,7 TB. Orice laptop compromis înseamnă acces la tot. `ufw` e inactiv.

**Reparare.** Pentru hackathon, minimul:

1. Postgres ascultă doar pe `127.0.0.1` (în Docker, `ports: ["127.0.0.1:5432:5432"]`, pentru că Docker ocolește `ufw`).
2. Activăm `ufw` cu doar porturile 22, 80 și 443.
3. După hackathon, scoatem cheile colegilor din ambele `authorized_keys`.

Opțional, un utilizator `brandfit` fără `root` pentru colegi, cu acces doar la `/srv/brandfit`.

### 28. Setup local incomplet

**Problema.** `pnpm` nu e instalat pe toate mașinile, iar `README.md` din rădăcină e practic gol.

**Reparare.** Un `README.md` scurt în rădăcină, cu pașii: `corepack enable`, `pnpm install`, `pnpm codegen`, `pnpm dev:web`, plus link spre `doc/README.md` și `tools/download/README.md`.
