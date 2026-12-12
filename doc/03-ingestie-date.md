# 03. Ingestia și procesarea datelor

Rezultatul final al ingestiei este un `VideoPackage` per clip, conform `02-contracte-api-si-date.md`, plus rândurile din `influencers` și `videos`. Restul echipei lucrează doar pe pachete și pe baza de date, nu pe fișierele brute.

În hackathon colectăm doar TikTok. Instagram, YouTube și Spotify sunt în roadmap; enum-ul `Platform` rămâne (problems.md, 24).

Toate căile de mai jos sunt relative la `DATA_ROOT`, singura variabilă de mediu pentru date. Pe computebox `DATA_ROOT=/srv/brandfit`; structura e cea din `11-infrastructura.md`. Local se lucrează pe date fictive.

## 1. Lista de conturi

1. Lista este `tools/download/accounts.txt`, un handle pe linie.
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
| Transcrierea | `tools/transcribe/transcribe.py` (ElevenLabs Scribe v3) | `transcripts/tiktok/<handle>/<video_id>.json` (contractul `Transcript` din `02`) |
| Detecții vizuale și cadre | `tools/detect/detect.py` | `detections/tiktok/<handle>/<video_id>.json`, `frames/tiktok/<handle>/<video_id>/` (contractul `VisualDetections` din `02`) |
| Comentarii | o trecere separată cu yt-dlp `--skip-download --write-comments` (problems.md, 2), încă nerulată | `comments/tiktok/<handle>/<video_id>.json` |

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
2. `tools/transcribe/transcribe.py` transcrie, cele mai noi clipuri întâi.
3. `tools/detect/detect.py` scanează cadrele; detecțiile se etichetează (`confirmed` sau `rejected`).
4. `pnpm --filter @brand-fit/api ingest` construiește pachetele și le încarcă în baza de date; scrie raportul de snowball.
5. `pnpm --filter @brand-fit/api process` construiește interacțiunile, muchiile și dosarele, cronologic per influencer, doar pentru clipurile cu transcriere.
