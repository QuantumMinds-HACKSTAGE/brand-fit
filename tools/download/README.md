# Descărcare distribuită TikTok

Fiecare coleg pornește o singură comandă și o lasă să ruleze în paralel cu munca lui. Mașinile își împart singure conturile și urcă fiecare clip pe computebox.

## Ce ai de făcut

1. Cheia ta publică trebuie să fie adăugată pe computebox (vezi `doc/11-infrastructura.md`), iar cheia privată să fie în `~/.ssh/brandfit`.
2. Ai nevoie de Python 3.9+ și de clientul OpenSSH (`ssh`, `scp`). Windows 10/11, macOS și Linux le au deja. `yt-dlp` se instalează singur la prima rulare (direct, sau într-un mediu virtual în `~/.brandfit-dl-venv` dacă Python-ul sistemului nu permite `pip`). `ffmpeg` nu e necesar.
3. Din rădăcina repo-ului:

```bash
python tools/download/dl.py --worker <numele tău>
```

Atât. Poți opri cu Ctrl+C și reporni oricând; continuă de unde a rămas.

Numele de folosit:

| Cine | `--worker` |
| --- | --- |
| Vlad | `vlad` |
| Iosif | `iosif` |
| Luca | `luca` |
| Costi | `costi` |
| David, laptop | `david-pc` |
| David, computebox | `david-box` |
| David, a treia mașină | `david-mac` |

Folosește mereu același nume pe aceeași mașină. Două mașini nu folosesc același nume în același timp.

## Cum merge

- Lista conturilor este în `accounts.txt`, un cont pe linie.
- Scriptul ia un cont liber, descarcă toate postările din ultimele 3 luni (de la 2026-09-12), le urcă pe computebox, apoi ia următorul cont, până nu mai rămâne nimic.
- Un cont e luat de o singură mașină o dată. Dacă mașina se oprește și nu mai dă semne 30 de minute, contul poate fi preluat de alta.
- Un clip aflat deja pe computebox nu se mai descarcă. Nimic nu se face de două ori.
- Împărțirea e automată: nu există o listă fixă de conturi per om. Cine termină un cont ia următorul liber, deci o mașină mai rapidă sau cu internet mai bun face mai mult. Cu 36 de conturi și 7 mașini, fiecare ajunge la circa 5 conturi.
- Se ia varianta 1080p a fiecărui clip. Motivul e sunetul: TikTok pune audio de 64 kbps doar în varianta 1080p; variantele mici au 32 kbps. Sunetul nu se recodează nicăieri. Video-ul se păstrează așa cum vine, fără micșorare (decizie din 2026-12-12).
- Pe disc local rămân doar fișierele în curs, în `~/brandfit-dl`.

## Progres

```bash
python tools/download/dl.py status
```

Arată, per cont, câte clipuri sunt urcate din câte se așteaptă și cine îl lucrează; apoi, per persoană, câte clipuri, câți GB și câte ore de audio a adus.

## Unde ajung fișierele

Pe computebox, în `/srv/brandfit/`:

```
videos/tiktok/<handle>/<video_id>.mp4     clipul
meta/tiktok/<handle>/<video_id>.json      metadatele de la yt-dlp
meta/tiktok/<handle>/_manifest.json       lista postărilor așteptate pentru cont
claims/<handle>/                          cine lucrează contul; `done` când e complet
log/<worker>.tsv                          o linie per clip urcat: timp, cont, id, octeți, durată
```

Postările de tip carusel foto nu au video; `yt-dlp` le salvează doar sunetul (`.m4a` sau `.mp3`), tot în `videos/`.

## Opțiuni

| Opțiune | Implicit | La ce folosește |
| --- | --- | --- |
| `--worker NUME` | `utilizator-numecalculator` | Numele tău în `status`; vezi tabelul de mai sus |
| `--jobs N` | 3 | Câte clipuri se descarcă în paralel; scade dacă apar blocări |
| `--limit N` | fără limită | Doar N clipuri per cont, pentru o probă |
| `--only CONT` | toate | Lucrează un singur cont, pentru o probă |
| `--since AAAA-LL-ZZ` | 2026-09-12 | Data de la care se iau postările |
| `--key CALE` | `~/.ssh/brandfit` | Altă cheie privată |

## Dacă ceva nu merge

- `Cannot reach the compute box`: cheia ta nu e adăugată sau nu e în `~/.ssh/brandfit`.
- Multe `FAILED` la rând: TikTok limitează IP-ul tău. Oprește, așteaptă câteva minute, repornește cu `--jobs 1`.
- `Could not install yt-dlp automatically`: urmează instrucțiunea afișată (pe Ubuntu: `apt install -y python3-venv`), apoi repornește.
- `listing failed`: rulează `python -m pip install -U "yt-dlp[default,curl-cffi]"` și repornește.
