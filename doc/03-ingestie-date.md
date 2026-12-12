# 03. Ingestia și procesarea datelor

Rezultatul final al ingestiei este un `VideoPackage` per clip, conform `02-contracte-api-si-date.md`, plus rândurile din `influencers` și `videos`. Restul echipei lucrează doar pe pachete și pe baza de date, nu pe fișierele brute.

În hackathon colectăm doar TikTok. Instagram, YouTube și Spotify sunt în roadmap; enum-ul `Platform` rămâne (problems.md, 24).

Toate căile de mai jos sunt relative la `DATA_ROOT`, singura variabilă de mediu pentru date. Pe computebox `DATA_ROOT=/srv/brandfit`; structura e cea din `11-infrastructura.md`. Local se lucrează pe date fictive.

## 1. Lista de conturi

1. Lista este `tools/download/accounts.txt`, un handle pe linie. Un cont poate avea o dată proprie de început în `tools/download/accounts_since.txt` (`handle AAAA-LL-ZZ`): descărcarea, cifrele și comentariile lui pornesc de la acea dată, nu de la 2026-09-12. Cele 53 de conturi adăugate pe 2026-12-13 pornesc de la 2026-11-29. Candidații se ordonează cu `tools/stats/candidates.py` (profilurile conturilor taguite de creatorii urmăriți, după followeri); alegerea e făcută de un om.
2. Snowball: procesarea scrie un raport cu numele taguite în descrieri de cel puțin 2 conturi analizate diferite, care nu sunt pe listă. Echipa alege din raport ce conturi adaugă în `accounts.txt` (problems.md, 3).
3. `in_roster` îl aleg utilizatorii platformei (Global Records decide pe cine urmărește); procesarea pune implicit `false` și nu îl deduce.
4. Aliasuri: numele afișat din metadate se folosește automat la potrivire, cu excepțiile din `02` („Potrivirea identității”). Coloana `aliases` din `doc/seeds-draft.csv` păstrează aliasurile confirmate de un om, separate prin `;`.
5. Toate conturile din listă se procesează (decizia din 2026-12-12). Regula pentru demo rămâne: un cont care pare al unui minor nu apare pe ecran în demo; verificarea ține de rolul Pitch.

Conturile analizate au `is_analyzed = true`. Numele taguite care nu se potrivesc cu un cont analizat nu devin noduri; intră doar în raportul de snowball.

## 2. Surse

| Ce | De unde | Unde ajunge |
| --- | --- | --- |
| Clipul | `tools/download/dl.py` (yt-dlp, varianta 1080p) | `videos/tiktok/<handle>/<video_id>.mp4` (sau `.m4a`/`.mp3` pentru carusel foto) |
| Metadatele | același script, `--write-info-json` | `meta/tiktok/<handle>/<video_id>.json` |
| Transcrierea | `tools/transcribe/whisper_worker.py` (Whisper large-v3, pe mașinile cu GPU); `transcribe.py` (ElevenLabs Scribe v3) rămâne pentru o cheie plătită | `transcripts/tiktok/<handle>/<video_id>.json` (contractul `Transcript` din `02`) |
| Detecții vizuale și cadre | `tools/detect/detect.py` | `detections/tiktok/<handle>/<video_id>.json`, `frames/tiktok/<handle>/<video_id>/` (contractul `VisualDetections` din `02`) |
| Comentarii | `tools/stats/bulk.py` (primele 20 per postare, fără nume de utilizator), exportate cu `tools/dataset/stats_export.py` | `comments/tiktok/<handle>/<video_id>.json` |
| Profil și istoricul lui | `tools/stats` (followeri exacți, urmăriri, total like-uri, bio), același export | `profiles/tiktok/<handle>.json` |
| Istoricul cifrelor per postare | `tools/stats` (`bulk.py` o dată, `update.py` din oră în oră pe computebox), același export | `stats/tiktok/<handle>/<video_id>.json` |
| Mențiuni reale, duet, etichete de reclamă, ID-ul sunetului, text scris pe clip | `tools/details/details.py` (pagina publică a clipului) | `details/tiktok/<handle>/<video_id>.json` |
| Setul de date brut și analiza simplă | `tools/dataset/build.py` | `dataset/raw/`, `dataset/analysis/` |

Fișierele brute nu se modifică niciodată; tot ce urmează se poate regenera din ele.

### Ce dau metadatele yt-dlp pentru TikTok

Verificat pe 2.564 de clipuri, pe 2026-12-12.

| Există | Lipsește |
| --- | --- |
| `id`, `timestamp`, `description` (cu hashtag-uri și `@Nume`), `view_count`, `like_count`, `comment_count`, `repost_count` (distribuiri), `save_count`, `track`, `artist`, `uploader` (handle-ul), `channel` (numele afișat), `duration` | handle-urile celor taguiți, colab, duet, stitch, ID-ul sunetului, followeri, comentarii |

Consecințe:

1. În descriere, `@` e urmat de obicei de **numele afișat**, nu de handle, iar numele poate avea spații. De aceea legătura se face căutând numele cunoscute (`02`, „Potrivirea identității”). Pe datele din 2026-12-12 asta dă doar 10 mențiuni între conturile din listă (5 perechi): graful din metadate e rar. Se îmbogățește cu numele rostite găsite de LLM în transcrieri (`prompts/extragere-interactiuni.md`).
2. Colab, duet, stitch și followerii lipsesc până la o altă sursă. Am decis să nu folosim Apify (decizii.md).
3. Sunetul comun se recunoaște după titlu și artist normalizate (`sound.key`).

### Ce s-a adăugat peste metadatele yt-dlp

Stare la 2026-12-12: **metadatele postărilor TikTok sunt complete** pentru cele 48 de conturi, de la 2026-09-12.

| Ce | Acoperire | Sursa |
| --- | --- | --- |
| Clipuri și metadate yt-dlp | 7.047 din 7.048 postări listate (una nu mai are format video) | `tools/download` |
| Profil (followeri exacți, urmăriri, total like-uri, bio, verificat) | 48 din 48 conturi | `tools/stats` |
| Cifre per postare, cu istoric | 7.055 postări în baza de statistici; 7.046 se leagă de un clip descărcat | `tools/stats` |
| Comentarii (primele 20) | 7.054 din 7.055 postări | `tools/stats` |
| Mențiuni cu handle și ID de utilizator, duet, etichete de reclamă, ID-ul sunetului | 6.337 din 7.047 clipuri (rularea a fost oprită; pentru rest, mențiunile se iau din textul descrierii) | `tools/details` |
| Mențiuni între conturile din listă | 2.045 de `@` în descrieri, din care 68 spre un cont din listă (68 de candidați de clasificat) și 380 de răspunsuri la comentarii | `tools/interactions` |

Ce trebuie știut la folosire:

1. Baza de statistici (`tools/stats/schema.sql`, Postgres pe computebox) este o **sursă**, nu baza aplicației. Forma de referință rămâne schema din `02` (`apps/api/src/db/schema.ts`). Legătura se face prin fișierele exportate, după `video_id` și `(platform, handle)`; ID-urile seriale din baza de statistici nu se folosesc nicăieri în afara ei. Maparea coloanelor e în `tools/dataset/README.md`.
2. Coloana `mentions` din baza de statistici este text trunchiat din descriere (`@L’Oréal Paris` devine `L`), nu handle-uri. Handle-urile reale sunt în `details/…/mentions`. Mențiunile cu `kind: "reply"` sunt persoane private care au comentat și nu intră în graf.
3. `is_analyzed` este `true` pentru toate conturile din baza de statistici; valoarea nu se copiază în baza aplicației.
4. Vizionările sunt rotunjite la sute; like-urile peste 10.000 sunt și ele rotunjite la sute. `comments_total` include răspunsurile, deci nu se compară cu numărul de comentarii păstrate.
5. `duet_of` vine din pagina clipului; în datele de acum niciun duet nu leagă două conturi din listă. Colaborarea explicită între doi influenceri se stabilește prin clasificarea relației (`02`, „InteractionCandidate”), pe candidații din `tools/interactions`; stitch-ul și colaborarea formală TikTok nu sunt extrase separat.
6. Reîmprospătarea, postările șterse și istoricul sunt descrise mai jos, în „Reîmprospătarea cifrelor”.

### Reîmprospătarea cifrelor

Un singur proces pe computebox: `tools/stats/update.py --worker david-box --full-hour 2 --full-since 2026-09-12` (pornit cu `/srv/brandfit/repo-tools/stats/start-update.sh`, jurnal în `/srv/brandfit/log/run-stats-update-david-box.out`). Colegii rulează doar `bulk.py`, o dată.

| Când | Ce măsoară |
| --- | --- |
| Din oră în oră (UTC) | Profilul fiecărui cont și postările din ultimele 7 zile |
| O dată pe zi, la 02:00 UTC | Profilul și toate postările de la 2026-09-12, ca să aibă istoric și clipurile mai vechi de o săptămână |

1. **Nimic nu se suprascrie.** Fiecare măsurare adaugă un rând în `video_snapshots` (vizionări, like-uri, comentarii, distribuiri, salvări, cu `taken_at`) și unul în `influencer_snapshots` (followeri, urmăriri, total like-uri, număr de postări). `videos.metrics` ține doar ultima valoare. Așa se vede cum s-a schimbat expunerea unui clip în timp; exportul le pune în `stats/tiktok/<handle>/<video_id>.json` (`snapshots`).
2. **Postări șterse.** Dacă o postare din fereastra măsurată lipsește din listarea contului, primește `videos.missing_since`. Dacă lipsește și la o măsurare cu cel puțin 50 de minute mai târziu, primește `videos.deleted_at` (ștearsă sau făcută privată). Dacă reapare, ambele se golesc. `videos.last_seen_at` este ultima măsurare în care a fost văzută. Rândul și istoricul nu se șterg niciodată. O listare goală nu marchează nimic, pentru că e mai probabil o eroare.
3. Clipurile descărcate pe care TikTok nu le mai listează se înregistrează cu `tools/stats/register_missing.py` (din metadatele `yt-dlp`, cu `deleted_at`). La 2026-12-12: una, `azteca` `7702883474121837846`.
4. O postare listată dar fără format video (`melekminca` `7687614051567865121`) nu e ștearsă: are cifre și comentarii, doar clipul nu se poate descărca (`meta/…/<id>.skipped`).
5. Comentariile unei postări noi se iau o singură dată, după 24 de ore online.
6. Creșterea se calculează doar din măsurări aflate la cel puțin o oră distanță (`tools/dataset`).
7. Procesul e pornit simplu, în fundal: nu repornește singur după un restart al computebox-ului.

### Starea unei detecții vizuale și ce vede demo-ul

Fiecare element din `detections/tiktok/<handle>/<video_id>.json` are un `status`:

| `status` | Ce înseamnă | Cine îl pune |
| --- | --- | --- |
| `candidate` | Găsit de detector, neverificat | `tools/detect` |
| `confirmed` | Un evaluator s-a uitat la cadre și a confirmat | `tools/label` |
| `rejected` | Un evaluator s-a uitat și a respins | `tools/label` |

1. **Demo-ul arată doar `confirmed`.** Prototipul (`apps/api/scripts/snapshot.sh`) citește numai din `detections/` și ia numai elementele cu `status = confirmed`, iar din fiecare doar `category`, `label`, `description`, `start`. La fel face `package.ts` (secțiunea 4). Candidații și respinsele nu apar nicăieri în aplicație.
2. Un clip fără fișier de detecții nu a fost scanat. Un fișier cu lista goală înseamnă „scanat, nimic găsit”. Un fișier doar cu candidați înseamnă „scanat, neverificat”, nu „curat”.
3. La 2026-12-12, din 308 candidați trecuți prin evaluare: 52 confirmați, 189 respinși, 67 neevaluați.
4. Detectorul al doilea (`tools/detect2`) scrie separat, în `detections_v2/`, și marchează verdictul verificatorului său automat într-un câmp propriu, nu ca `confirmed`. Până nu sunt mutate în `detections/` cu `status = confirmed`, rezultatele lui nu se văd în demo. Dacă verdictul automat ajunge să conteze drept confirmare e decizia celor care construiesc aplicația.

### Dreptunghiul unei detecții

O detecție poate avea trei câmpuri în plus față de contractul din `02` (adăugate de `tools/detect/add_boxes.py` și, la scanări noi, de `detect.py`):

| Câmp | Ce conține |
| --- | --- |
| `box` | `[x1, y1, x2, y2]`, fracții din cadru (0–1, originea stânga-sus): unde e în cadru lucrul confirmat. Se desenează peste imaginea din `frame` sau peste video, la momentul `peak` |
| `box_source` | `ocr_label`: dreptunghiul din jurul textului citit în cadru care se potrivește cu `label` (numele brandului) |
| `text_boxes` | toate rândurile de text citite în cadru, fiecare cu `text` și `box` |

1. La 2026-12-12: 130 din cele 206 logo-uri confirmate au `box`. Restul de 76 au brandul recunoscut după siglă sau formă, fără text citit, deci nu au dreptunghi.
2. Detecțiile fără text citit (alcool, simboluri, pariuri, logo-uri recunoscute după formă) primesc dreptunghiul de la `tools/detect/add_window_boxes.py`, cu `box_source = siglip_window` și `box_score`: cadrul e tăiat în ferestre pătrate suprapuse, iar fereastra care seamănă cel mai mult cu categoria devine dreptunghiul. E aproximativ: arată zona din cadru, nu conturul obiectului.
3. Lipsa câmpului `box` înseamnă „fără poziție” (de exemplu cadrul nu mai e pe disc).
4. Dreptunghiul e pe cadrul salvat (448 px pe latura mare), dar fiind în fracții se aplică la orice mărime.

### Momentele din vorbire cu limbaj sau subiecte sensibile

`tools/dataset/speech_flags.py` trece fiecare propoziție din transcrieri prin listele de cuvinte din `tools/dataset/lexicons.txt` și scrie câte un marcaj pentru fiecare potrivire, în `speech_flags/tiktok/<handle>/<video_id>.json` (câmpul `flags`; listă goală dacă nu e nimic) și, toate la un loc, în `dataset/analysis/speech_flags.jsonl`.

| Câmp | Ce conține |
| --- | --- |
| `category` | `profanity`, `alcohol`, `tobacco_vape`, `gambling`, `politics` |
| `start`, `end` | secundele din clip între care e propoziția |
| `text` | propoziția, cum a transcris-o Whisper |
| `terms` | cuvintele care s-au potrivit |
| `status` | `candidate`: potrivire de cuvinte, neverificată |
| `time_precision` | `sentence_estimate` |

1. La 2026-12-12: 1.044 de marcaje în 662 de clipuri din 7.047 (profanity 656, alcohol 174, politics 118, tobacco_vape 62, gambling 34).
2. Timpul e estimat. Whisper dă timpi pe segment (adesea 20–30 s), iar propoziția e plasată după poziția ei în segment; eroarea poate fi de câteva secunde.
3. **Voce principală sau fundal.** Whisper scrie și vorbele abia auzite ale altor oameni (masa vecină dintr-un restaurant), iar un cuvânt din liste rostit în fundal marca greșit clipul. `tools/transcribe/voice_levels.py` ascultă încă o dată clipurile cu marcaje, cu timp pe cuvânt, și măsoară nivelul sunetului sub fiecare cuvânt față de vocea principală a clipului (`voice_levels/tiktok/<handle>/<video_id>.json`). Marcajul primește `voice` (`main`, `background`, `unclear`), `level_db`, `word_probability` și timpul exact al cuvântului (`time_precision = word`). Pragurile (sub −10 dB fundal, peste −6 dB principal) nu sunt încă verificate pe cazuri cunoscute. `unclear` cu nota „word not heard again” înseamnă că la a doua ascultare cuvântul nu a mai fost transcris.
4. Un marcaj spune că acel cuvânt a fost rostit (sau că Whisper a auzit asta). Nu spune nimic despre context sau despre persoană: „politics” înseamnă că s-a pomenit un termen politic, nu o opinie.

## 3. Validarea unei înregistrări

`package.ts` validează metadatele cu zod. O înregistrare invalidă nu se ignoră: se notează în `ingest_rejects` (`02`) cu etapa, un cod de motiv și câmpul vinovat, fără descriere, transcript sau nume. La o rulare ulterioară, dacă înregistrarea a devenit validă, rândul primește `resolved_at`.

| Motiv | Când |
| --- | --- |
| `invalid_json` | Fișierul nu se poate citi ca JSON |
| `missing_field` | Lipsește `id`, `timestamp` sau `uploader` |
| `id_mismatch` | `id` din fișier diferă de numele fișierului |
| `handle_mismatch` | `uploader` diferă de folderul contului |
| `invalid_metrics` | O cifră lipsește, nu e număr întreg sau e negativă |
| `duplicate_video_id` | Același ID apare sub două conturi; se păstrează prima apariție |
| `invalid_transcript` | Fișierul de transcriere există, dar nu respectă contractul |
| `invalid_detections` | Fișierul de detecții există, dar nu respectă contractul |

Lipsa transcrierii, a detecțiilor sau a comentariilor nu e eroare: înseamnă că etapa nu a rulat încă.

## 4. Construirea pachetului și încărcarea

1. `package.ts` unește metadatele, transcrierea, detecțiile confirmate, cadrele și comentariile într-un `VideoPackage`, după regulile din `02`, și îl scrie în `packages/tiktok/<handle>/<video_id>.json`.
2. Rularea e idempotentă: pachetul se rescrie doar dacă s-a schimbat conținutul. Când apare transcrierea unui clip, pachetul lui se rescrie la următoarea rulare.
3. `loader.ts` face upsert în `influencers` (după `(platform, handle)`) și în `videos` (după `id`). Actualizează metadatele și cifrele, dar nu atinge `processed_at`. O a doua rulare pe aceleași date nu schimbă nimic.

## 5. Clipuri rezervate pentru demo

Pentru 3–4 influenceri aleși pentru povestea demo-ului, ultimele 2 clipuri se încarcă în `videos` cu `processed_at = null`. Pachetele lor sunt gata, deci procesarea live durează doar cât apelurile LLM. Aceleași clipuri sunt „postările noi” pentru rularea de monitorizare în `DEMO_MODE` (vezi `10-monitorizare.md`).

Monitorizarea săptămânală refolosește exact pașii din această pagină, doar pentru clipurile apărute de la ultima rulare.

## 6. Ordinea de rulare

1. `python tools/download/dl.py --worker <nume>` descarcă clipurile și metadatele, distribuit pe mașinile echipei.
2. `python tools/stats/bulk.py --worker <nume>` ia profilurile, cifrele și comentariile; `python tools/details/details.py --shard i/n` ia mențiunile reale, duetul și etichetele de reclamă.
3. `tools/transcribe/whisper_worker.py` transcrie, cele mai noi clipuri întâi.
4. `tools/detect/detect.py` scanează cadrele; detecțiile se etichetează cu `tools/label` (`confirmed` sau `rejected`).
5. `tools/dataset/build.py` exportă baza de statistici în fișiere și construiește setul de date brut; `tools/interactions/build.py candidates` găsește mențiunile dintre conturile din listă.
6. `pnpm --filter @brand-fit/api ingest` construiește pachetele și le încarcă în baza de date; scrie raportul de snowball.
7. `pnpm --filter @brand-fit/api process` construiește interacțiunile, muchiile și dosarele, cronologic per influencer, doar pentru clipurile cu transcriere.
