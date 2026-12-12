# Analiza proiectului farmos: descărcare și transcriere

Stare la 2026-12-12. Proiectul farmos (pe laptopul lui David, `C:\Users\david\filmeporno\farmos`, în afara acestui repo) a descărcat și transcris material de pe YouTube, Instagram și TikTok pentru două campanii de clipping (`alexbodi`, `h2on`). Documentul notează ce refolosim pentru sarcinile „Download Bulk Videoclipuri” și „Stenograme Videoclipuri” și ce nu se potrivește la volumul brand-fit.

## Ce face farmos

| Pas | Unealtă | Rezultat |
| --- | --- | --- |
| Descărcare YouTube | `yt-dlp`, video limitat la 1080p, cu `.info.json` și subtitrări automate în română (`.vtt`) | 4 podcasturi, 3,3 GB |
| Descărcare TikTok | `yt-dlp` cu cookies de cont secundar (`tt_cookies.txt`, format Netscape) | 31 de postări: 7 `.mp4`, restul doar audio (`.m4a`, `.mp3`), fiecare cu `.info.json` |
| Descărcare Instagram | `gallery-dl` și `instaloader` cu cookies (`ig_cookies.txt`); postări, reels, highlights, stories | 18 `.mp4`, 180 `.jpg`, 828 MB |
| Subtitrări YouTube în text | `pipeline/vtt_to_text.py` | linii `[mm:ss] text`, fără repetițiile din subtitrările automate |
| Transcriere | `faster-whisper`, model `large-v3`, pe GPU (RTX 4070, 8 GB, `int8_float16`), cu VAD și timpi per cuvânt | `pipeline/transcribe.py` (un fișier), `pipeline/transcribe_social.py` (tot folderul social; sare peste ce e deja făcut) |

Descărcarea s-a făcut cu comenzi rulate de mână; în farmos nu există un script de descărcare. Scripturile păstrate sunt doar cele de transcriere și de randare.

Restul proiectului (Remotion, Blender, randare de clipuri, urmărirea vorbitorului) ține de producția video și nu ne folosește.

## Ce refolosim

1. **Formatul de ieșire al transcrierii.** JSON cu segmente și cuvinte (`start`, `end`, `word`), plus limba detectată și probabilitatea ei. Se potrivește cu ce cere `03-ingestie-date.md`.
2. **Setările Whisper care au mers pe română:** `large-v3`, `beam_size=5`, `vad_filter=True`, `min_silence_duration_ms=400`, `word_timestamps=True`.
3. **Reluarea.** `transcribe_social.py` verifică dacă există deja fișierul de ieșire și trece mai departe. La volum mare, orice pas trebuie să poată fi reluat la fel.
4. **`.info.json` de la `yt-dlp`** ca sursă de metadate per clip (descriere, cifre, dată, autor). Merge direct în `brandfit/meta/` (vezi `11-infrastructura.md`).
5. **Lecții deja plătite:**
   - `yt-dlp` trebuie ținut la zi; o versiune veche a dat HTTP 403.
   - La YouTube, cerute doar subtitrările în română; cererea celor în engleză a dat HTTP 429 și a oprit descărcarea. Video limitat la 1080p (fișierele 4K aveau 5 GB).
   - Multe postări TikTok sunt carusele foto: `yt-dlp` scoate doar audio. Trebuie numărate și tratate separat, nu considerate erori.
   - Clipurile sociale ale unui cont pot avea foarte puțină vorbire utilă (muzică, fără voce). Transcrierea trebuie să marcheze explicit „fără vorbire”, nu să producă text inventat pe muzică.
   - Două joburi Whisper simultan pe același GPU încetinesc totul de 3–5 ori.

## Ce nu se potrivește la brand-fit

| Problemă | În farmos | La brand-fit |
| --- | --- | --- |
| Volum | 1 cont, zeci de clipuri | 36 de conturi în lista de probă (`seeds-draft.csv`), probabil mii de clipuri |
| GPU | RTX 4070 local | computebox-ul nu are GPU; `large-v3` pe 16 vCPU e de câteva ori mai lent decât timpul real al clipului (**DE MĂSURAT**) |
| Listarea clipurilor unui cont | făcută de mână | trebuie automatizată; listarea unui profil TikTok cu `yt-dlp` e fragilă și se blochează des |
| Cookies | un cont secundar, un singur IP de acasă | de pe un IP de datacenter Hetzner, TikTok și Instagram limitează și blochează mult mai repede |
| Instagram | `gallery-dl` cu cookies | contul secundar poate fi suspendat la volum; `decizii.md` prevede Apify pentru TikTok și Instagram |
| Orchestrare | scripturi rulate pe rând | coadă cu paralelism limitat, reluare, jurnal per clip |

## Întrebări deschise pentru cele două sarcini

1. **Descărcare:** `yt-dlp` direct de pe computebox, sau Apify pentru listare și metadate și `yt-dlp` doar pentru fișierul video? `decizii.md` spune Apify; de confirmat bugetul.
2. **Transcriere:** Whisper pe CPU pe computebox, un GPU închiriat, sau un API de speech to text? Depinde de numărul de ore de audio și de timpul rămas. Laptopul lui David (RTX 4070) rămâne variantă de rezervă.
3. **Câte clipuri per cont** și din ce perioadă.
4. Cheile și cookies din farmos (`.keys.env`, `*_cookies.txt`) nu se copiază în acest repo. Dacă le folosim, ajung doar în `.env` pe server.
