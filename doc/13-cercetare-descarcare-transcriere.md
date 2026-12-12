# Cercetare: descărcare TikTok în volum și transcriere

Stare la 2026-12-12. Recomandări pentru sarcinile „Download Bulk Videoclipuri” și „Stenograme Videoclipuri”. Cerințe: audio clar (calitatea video contează puțin), cea mai bună transcriere posibilă, cel puțin ultimele 2 luni per cont.

## Ce am testat

Teste cu `yt-dlp` 2026.11.23 și `curl_cffi` 0.17.0, de pe un IP rezidențial, fără cont și fără cookies, pe `@selly`.

| Test | Rezultat |
| --- | --- |
| Listarea profilului (`--flat-playlist`) | 2.145 de postări în 2 min 8 s, cu `id`, `timestamp` și `duration` pentru fiecare |
| Postări din ultimele 2 luni (din 2026-10-12) | 45, în total 47,8 minute |
| Formate per clip | h264 540p, h265 540p / 720p / 1080p; plus `audio` (mp3) și `download` (cu watermark) |
| Audio în varianta 540p | HE-AACv2, 44,1 kHz, stereo, **32 kbps** |
| Audio în varianta 1080p (h265) | HE-AACv2, 44,1 kHz, stereo, **64 kbps** |
| Viteză de descărcare | 24–95 s per clip (4–9 MB), fără paralelism |
| Metadate în `.info.json` | vizualizări, aprecieri, comentarii, redistribuiri, dată, descriere, sunet; fără subtitrări |

Test de pe computebox (IP Hetzner), tot fără cont: listarea `@zb1r` (1.450 de postări, 197 din ultimele 3 luni) a durat 48 s, iar două clipuri de 8 și 20 MB s-au descărcat în 1–2 s fiecare. Computebox-ul este de departe cea mai rapidă mașină pentru descărcare.

**Netestat:** comportamentul la mii de cereri de pe același IP.

Concluzii din teste:

1. Bitrate-ul audio depinde de varianta video. Pentru audio clar se ia varianta 1080p, nu cea mai mică. Selector: `-S "abr,res,vcodec:h265"` nu ajută, fiindcă TikTok nu declară `abr`; se folosește `-f "b[height>=1000]/b"`.
2. Formatul `audio` (mp3) este sunetul atașat postării (melodia), nu neapărat vocea din clip. Nu se folosește pentru transcriere.
3. Audio pentru transcriere se scoate din mp4 fără recodare: `ffmpeg -i clip.mp4 -vn -c:a copy clip.m4a` (sub o secundă per clip).
4. Listarea dă deja durata, deci volumul de transcris se poate calcula înainte de descărcare.

## Estimare de volum

Selly: 45 de postări și 48 de minute în 2 luni. Pentru 36 de conturi, ordinul de mărime este 1.500–4.000 de clipuri și 30–80 de ore de audio (**DE CONFIRMAT** după listarea tuturor conturilor, circa 1 oră). Spațiu: sub 50 GB la 1080p.

## Descărcare: recomandare

Implementarea este în `tools/download/` (vezi `tools/download/README.md`): o singură comandă per mașină, cu împărțirea automată a conturilor între colegi.

**`yt-dlp` cu `curl_cffi`, în doi pași, cu coadă proprie.**

1. Listare per cont cu `--flat-playlist`, filtrare după `timestamp`, rezultatul salvat ca manifest (`meta/tiktok/<handle>/_manifest.jsonl`).
2. Descărcare per clip din manifest: `-f "b[height>=1000]/b" --write-info-json`, cu `--download-archive` (reluare), `--retries`, `--sleep-requests` și `--min-sleep-interval` / `--max-sleep-interval`, 3–4 procese în paralel.
3. După fiecare clip: extragere audio, copiere pe Storage Box în structura din `11-infrastructura.md`.
4. La final, a doua trecere pe manifest pentru clipurile lipsă. Rapoartele din tracker-ul `yt-dlp` arată că un profil mare cere uneori mai multe treceri.

De ce nu altceva:

| Variantă | Observație |
| --- | --- |
| Apify | Bun pentru metadate și comentarii (de la circa 0,2–2 USD per 1.000 de rezultate, după actor). Pentru fișierul video tot printr-un link CDN se trece. Rămâne rezervă dacă listarea cu `yt-dlp` e blocată. |
| `gallery-dl` | Util pentru caruselele foto, pe care `yt-dlp` le scoate doar ca audio. |
| Servicii de tip TikWM / Tikorgzo | Depind de un API terț, fără control asupra calității audio. |

Riscuri și ce facem:

- `yt-dlp` se actualizează înainte de fiecare rulare mare; extractorul TikTok se strică des (în august 2026 a fost nevoie de un fix pentru WAF).
- Unele profiluri dau „Unable to extract secondary user ID”. Soluție: `tiktokuser:<channel_id>` în loc de URL-ul cu `@`.
- Conturi TikTok și cookies: **nu sunt necesare pentru conturi publice**, din ce am testat. Devin utile doar dacă apar blocări la volum sau conținut cu restricție de vârstă. Dacă IP-ul Hetzner e limitat, descărcarea rulează de pe un IP rezidențial și doar fișierele ajung pe server.

## Transcriere: recomandare

**API comercial ca sursă principală, Whisper local ca rezervă și verificare.**

Pe română, modelele comerciale actuale sunt clar peste Whisper `large-v3`:

| Model | Română | Preț per oră audio | Observații |
| --- | --- | --- | --- |
| Microsoft MAI-Transcribe-2 | 6,1% (WER semantic, Voice Arena) | 0,10 USD până la finalul lui 2026, apoi 0,54 | Cere cont Azure |
| ElevenLabs Scribe v3 | 6,5% | circa 0,20 USD | Timpi per cuvânt, diarizare, detecție de limbă; David are deja chei |
| ElevenLabs Scribe v2 | 6,6% | circa 0,22 USD | |
| Gemini 3.5 Transcribe | 7,4% | neverificat | |
| GPT-4o Mini Transcribe | 12,1% | | |
| Whisper `large-v3` | 13,0% pe FLEURS (cifră publicată de ElevenLabs) | gratuit, local | 9,4% pe discursuri formale într-un studiu academic; mai slab pe vorbire spontană |

Cifrele vin din surse diferite și cu metrici diferite; ordinea e orientativă, nu exactă. Prețurile vin din comparații terțe din noiembrie 2026 și trebuie verificate pe paginile oficiale.

La 30–80 de ore, costul total cu Scribe v3 este 6–16 USD. Costul nu e un criteriu; calitatea și timpul sunt.

Recomandare concretă:

1. **Scribe v3** pentru tot setul. Calitate de top pe română, timpi per cuvânt, detecție de limbă pentru clipurile în engleză, cheile există deja.
2. **Test propriu înainte de rularea mare:** 20 de clipuri alese din conturi diferite (vorbire clară, muzică peste voce, argou, română amestecată cu engleză), transcrise cu Scribe v3, MAI-Transcribe-2 și `faster-whisper large-v3`, verificate de mână. Durează sub o oră și decide pe date reale, nu pe clasamente.
3. **Whisper `large-v3` local** (`faster-whisper`, setările din `12-analiza-farmos.md`) ca rezervă dacă API-ul cade sau limitează, și ca a doua opinie pe clipurile unde scorul de încredere e mic.
4. **Clipuri fără vorbire:** multe clipuri au doar muzică. Se marchează `no_speech` (VAD înainte de transcriere, plus evenimentele audio din răspunsul Scribe), ca să nu intre text inventat în dosare.

Modele deschise mai noi (NVIDIA Parakeet TDT v3, Canary v2) sunt aproape de Whisper sau puțin peste în medie pe limbi europene, dar nu am găsit o cifră directă pe română fără fine-tuning. Nu merită timpul în hackathon.

Viteza Whisper `large-v3` pe CPU-ul computebox-ului nu e măsurată; sursele dau între 0,4x și 10x timpul real pentru procesoare comparabile. Se măsoară pe 5 clipuri înainte să contăm pe ea.

## Surse

- [yt-dlp: probleme TikTok](https://github.com/yt-dlp/yt-dlp/labels/site:tiktok), [#17500](https://github.com/yt-dlp/yt-dlp/issues/17500), [#17403](https://github.com/yt-dlp/yt-dlp/issues/17403), [#15348](https://github.com/yt-dlp/yt-dlp/issues/15348)
- [Voice Arena: clasament STT pe română](https://voicearena.com/stt-leaderboard/romanian)
- [ElevenLabs: speech to text în română](https://elevenlabs.io/speech-to-text/romanian), [documentație](https://elevenlabs.io/docs/capabilities/speech-to-text)
- [RO-N3WS: benchmark ASR pe română](https://arxiv.org/pdf/2603.02368)
- [Canary-1B-v2 și Parakeet-TDT-0.6B-v3](https://arxiv.org/pdf/2509.14128), [ROMPAR](https://arxiv.org/html/2606.15984)
- [Prețuri STT 2026 (AssemblyAI)](https://www.assemblyai.com/blog/speech-to-text-api-pricing), [Aight, noiembrie 2026](https://getaight.ai/blog/best-speech-to-text-api/)
- [Apify: TikTok scrapers](https://apify.com/clockworks/free-tiktok-scraper)
