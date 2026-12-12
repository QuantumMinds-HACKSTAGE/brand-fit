# Transcriere

Două căi, același format de ieșire (contractul Transcript din `doc/02-contracte-api-si-date.md`):

1. **Whisper `large-v3` pe GPU-urile noastre** (`whisper_worker.py`), gratuit. Rulează acum.
2. **ElevenLabs Scribe v3** (`transcribe.py`), calitate mai bună pe română, dar cere o cheie plătită. Vezi mai jos.

Câmpul `model` din fiecare transcript spune cu ce a fost făcut (`whisper-large-v3` sau `scribe_v3`).

## Whisper distribuit

Pe orice mașină cu GPU, cu cheia SSH `~/.ssh/brandfit`:

```bash
pip install faster-whisper nvidia-cublas-cu12 nvidia-cudnn-cu12   # NVIDIA
pip install mlx-whisper                                            # Mac cu Apple silicon
python tools/transcribe/whisper_worker.py --worker <numele tău>
```

- Mașina cere de la computebox un lot de 20 de clipuri (cele mai noi întâi), le descarcă sunetul, transcrie, urcă rezultatele și repetă.
- Coada e pe computebox (`stt_queue.py`). Un clip e dat unei singure mașini; dacă nu vine rezultatul în 30 de minute, e dat alteia.
- Segmentele pe care Whisper le consideră nesigure (muzică, zgomot) sunt aruncate, deci un clip doar cu muzică rămâne cu `text` gol.
- Progres, pe computebox: `python3 /srv/brandfit/repo-tools/transcribe/stt_queue.py status`.

Viteze măsurate pe 29 de clipuri reale: RTX 4070 (laptop) 14,8x timpul real; Apple M4 4,5x.

Limite cunoscute: la argou și vorbire peste muzică Whisper greșește cuvinte; segmentele pot avea până la 30 de secunde.

## ElevenLabs Scribe v3

Rulează pe computebox. Ia fiecare clip descărcat, scoate sunetul fără recodare, îl trimite la Scribe v3 și scrie transcriptul în formatul din `doc/02-contracte-api-si-date.md` (secțiunea Transcript).

```bash
cd /srv/brandfit/repo-tools/transcribe
python3 transcribe.py            # rulează până e oprit; ia și clipurile care apar între timp
python3 transcribe.py status     # câte clipuri sunt transcrise, per cont
python3 transcribe.py --limit 5  # probă pe 5 clipuri
```

- Ordinea: cele mai noi clipuri întâi, din toate conturile.
- Se poate opri și reporni oricând; un clip transcris nu se mai trimite.
- Un clip fără vorbire primește transcript cu `text` gol. Un fișier lipsă înseamnă „netranscris încă”.
- Limba e detectată automat (`ro`, `en` etc.).

## Ce scrie

| Cale în `/srv/brandfit/` | Conținut |
| --- | --- |
| `audio/tiktok/<handle>/<id>.m4a` | sunetul clipului, copiat fără recodare |
| `transcripts/tiktok/<handle>/<id>.json` | contractul: `video_id`, `language`, `text`, `segments` |
| `transcripts_raw/tiktok/<handle>/<id>.json` | răspunsul complet Scribe: timpi per cuvânt, vorbitori, evenimente audio |
| `log/transcribe.tsv` | o linie per clip: timp, cont, id, limbă, caractere, secunde, numărul cheii |

## Chei API

Una pe linie, în `/srv/brandfit/secrets/elevenlabs_keys.txt` (doar pe server, niciodată în git). O cheie fără credit e sărită de atunci încolo; starea e în `secrets/elevenlabs_state.json`.

Consum măsurat: circa 34 de credite pe minut de audio, adică aproximativ 2.000 pe oră.

Dacă ElevenLabs răspunde `detected_unusual_activity`, scriptul se oprește. Asta înseamnă că folosirea gratuită a fost blocată pentru cheia respectivă; soluția e o cheie plătită.
