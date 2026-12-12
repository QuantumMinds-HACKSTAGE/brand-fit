# 03. Ingestia datelor

Rezultatul final al ingestiei este un `VideoPackage` per clip în `data/packages/`, conform `02-contracte-api-si-date.md`. Restul echipei lucrează doar pe pachete, nu pe datele brute.

## 1. Lista de conturi

1. Seed: 8–10 conturi Global Records, scrise în `apps/api/scripts/seeds.csv` (handle, platformă, nume afișat, aliasuri).
2. Prima rulare: metadatele ultimelor 20–30 de clipuri pentru fiecare seed.
3. Snowball: din `mentions` și `collab_handles` numărăm de câte ori apare fiecare handle. Cele cu cel puțin 2 apariții intră pe listă. Ținta este 30–40 de conturi care chiar sunt legate între ele.
4. Grup de benchmark: aproximativ 10 creatori români din afara labelului, aleși manual, ca scorul să aibă referință.
5. Excludem orice cont care pare a fi al unui minor. Când nu e clar, contul nu intră în demo.

Conturile analizate au `is_analyzed = true`. Handle-urile întâlnite doar în mențiuni intră în `influencers` cu `is_analyzed = false` și apar ca noduri externe.

## 2. Surse

| Platformă | Sursă | Ce luăm |
| --- | --- | --- |
| TikTok | Actor Apify pentru profil și clipuri | Clipuri, caption, hashtag-uri, mențiuni, sunet, duet/stitch, metrici, comentarii de top |
| Instagram | Actor Apify pentru profil și reels | Reels, caption, mențiuni, colab, metrici, comentarii de top |
| YouTube | YouTube Data API v3 (oficial) | Shorts și clipuri, metrici, comentarii |
| Spotify | Spotify Web API (oficial) | Followeri și popularitate, doar pentru artiști |

**DE COMPLETAT** Numele exacte ale actorilor Apify folosiți și câmpurile lor de output, după prima rulare.

Datele brute se salvează exact cum vin, în `data/raw/{platform}/{handle}/{timestamp}.json`. Nu le modificăm niciodată; tot ce urmează se poate regenera din ele.

## 3. Clipurile

Descărcarea se face cu opțiunea de download din actorul Apify, dacă există, sau cu yt-dlp pe URL. Fișierul ajunge în `data/media/{video_id}/video.mp4`.

Audio pentru transcriere, mono la 16 kHz:

```bash
ffmpeg -y -i video.mp4 -vn -ac 1 -ar 16000 audio.wav
```

Frame-uri la schimbare de scenă, maxim 8, lățime 512 px:

```bash
ffmpeg -y -i video.mp4 -vf "select='gt(scene,0.3)',scale=512:-1" -vsync vfr -frames:v 8 frames/%02d.jpg
```

Dacă ies mai puțin de 4 frame-uri, completăm cu frame-uri la intervale fixe:

```bash
ffmpeg -y -i video.mp4 -vf "fps=1/3,scale=512:-1" -frames:v 8 frames/f%02d.jpg
```

## 4. Speech to text

Se ocupă deja un membru al echipei. Contractul de output este fișierul `data/transcripts/{video_id}.json`:

```json
{"video_id": "7301234567890", "language": "ro", "text": "transcript complet", "segments": [{"start": 0.0, "end": 3.2, "text": "..."}]}
```

Clipurile fără vorbire au `text` gol, nu lipsesc. Un fișier lipsă înseamnă că transcrierea nu a rulat încă.

## 5. Construirea pachetului

`apps/api/src/services/ingestion/package.ts` unește metadatele normalizate, transcriptul și lista de frame-uri într-un `VideoPackage`. Se rulează idempotent: dacă pachetul există și sursele nu s-au schimbat, nu se rescrie.

## 6. Clipuri rezervate pentru demo

Pentru 3–4 influenceri aleși pentru povestea demo-ului, ultimele 2 clipuri se încarcă în `videos` cu `processed_at = null`. Pachetele lor sunt gata, deci procesarea live durează doar cât apelurile LLM. Aceleași clipuri sunt „postările noi” pentru rularea de monitorizare în `DEMO_MODE` (vezi `10-monitorizare.md`).

Monitorizarea săptămânală refolosește exact pașii din această pagină, doar pentru clipurile apărute de la ultima rulare.

## 7. Ordinea de rulare

1. `pnpm tsx scripts/seedSnowball.ts` produce `data/accounts.csv`.
2. `pnpm tsx scripts/ingestAll.ts` descarcă metadate, clipuri, audio și frame-uri, în paralel pe conturi.
3. Transcrierea rulează pe `data/media/*/audio.wav`.
4. `package.ts` construiește pachetele pe măsură ce transcrierile sunt gata.
5. `pnpm tsx scripts/processAll.ts` procesează pachetele cronologic, per influencer.
