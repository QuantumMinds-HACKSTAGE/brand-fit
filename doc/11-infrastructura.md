# Infrastructură: servere, acces SSH, deploy

Stare la 2026-12-12. Două resurse Hetzner: un server de calcul (computebox) și un Storage Box.

## Computebox

| | |
| --- | --- |
| IP | `195.201.29.65` (IPv6 `2a01:4f8:1c16:2900::1`) |
| Hostname | `researchbox` |
| Domeniu | `brandfit.algoritmus.ro` (zonă DNS la Hetzner) |
| OS | Ubuntu 26.04.1 LTS |
| CPU | AMD EPYC-Milan, 16 vCPU (8 nuclee x 2 fire) |
| RAM | 61 GiB, fără swap |
| Disc | 343 GB, ext4 pe `/`; 42 GB ocupați, 283 GB liberi |
| GPU | nu are |
| Tip Hetzner | **DE CONFIRMAT** (specificațiile corespund unui CCX43) |
| Firewall | `ufw` inactiv; porturi deschise: 22, 80, 443 |

Conectare: `ssh -i ~/.ssh/brandfit root@195.201.29.65`

Instalat pentru brand-fit pe 2026-12-12: `nginx` 1.28.3, `certbot` cu pluginul nginx. Nu sunt instalate încă: Docker, ffmpeg, yt-dlp, Node, Postgres. Python 3.14.4 există.

Fără GPU, transcrierea locală (Whisper) merge doar pe CPU. Pentru volum mare, folosim un API de speech to text (vezi `03-ingestie-date.md`).

## Storage Box

| | |
| --- | --- |
| Host | `u709354.your-storagebox.de` |
| Utilizator | `u709354` |
| Port SSH | 23 |
| Capacitate | 5,0 TB; 3,7 TB ocupați, 1,4 TB liberi (74%) |

Conectare: `ssh -p 23 -i ~/.ssh/brandfit u709354@u709354.your-storagebox.de`

Storage Box-ul acceptă doar un set restrâns de comenzi (`ls`, `df`, `du`, `cp`, `mv`, `mkdir`, `rsync`, `scp`, `sftp`). Nu rulează programe.

## Chei SSH

O cheie per persoană. Cheia privată nu se trimite nimănui și nu intră în git. Lista crește pe măsură ce intră colegi. Regula: fiecare cheie din tabel are acces la ambele mașini.

| Persoană | Cheie publică | Computebox (`root`) | Storage Box |
| --- | --- | --- | --- |
| David | `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAII4Pc7KqrJ9RBWQGHPY3p14VcqbRwKtvPhZNNbH3xVO5 brandfit` | da | da |
| Iosif | `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMp9Nl6mzbVOYENq5e/gY4lrHJ4VVBrYQJfaFsAa/DL3 brandfit` | da | da |
| Luca | `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEiDC2WhXkBzpZVBkH4QweJdqsnh3H94tEW7sPIHwVjN` | da | da |
| Vlad | `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMEQCLCczn5s1fRt6kTF/dyLR+uR/Qeoi1d4N+ueGL/K BrandFit` | da | da |
| Costi | `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMELBxVieWNDL9hrf6MXkrj4yHDMb8UcCWJI4y9CUe6i costi@DESKTOP-N18RQJG` | da | da |
| David, a treia mașină | `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAZGzADvs23w7+tQd8ApgESfMLFB5BUzfaVmiMe2yF4A brandfit-david-mac` | da | da |
| David, a patra mașină | `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMYm75CzWUFeAyCk71ZNCIDIXUjRlRG4PsJEpZJo0Udv brandfit-david-pc2` | da | da |

Pe computebox, cheile stau în `/root/.ssh/authorized_keys`; pe Storage Box, în `.ssh/authorized_keys`. Copii de siguranță dinaintea modificărilor: `authorized_keys.bak_1212` și `authorized_keys.bak_1212_brandfit` pe computebox, `authorized_keys.bak_1212_brandfit` pe Storage Box.

Ambele mașini au și chei mai vechi, care nu țin de brand-fit (Mac mini-ul lui David, `grile-scraper-20261203`, și pe Storage Box: `limburg-storagebox`, `aws-storagebox`, `psbox`, `research-box`). Nu le ștergeți.

Adăugarea unei chei noi, pe ambele mașini. Întâi copia de siguranță, apoi adăugarea; fișierul nu se rescrie de mână.

```bash
# computebox
ssh root@195.201.29.65 "cp -p /root/.ssh/authorized_keys /root/.ssh/authorized_keys.bak_$(date +%m%d_%H%M) \
  && echo 'ssh-ed25519 AAAA... brandfit-nume' >> /root/.ssh/authorized_keys"

# Storage Box: nu are shell, deci fișierul se descarcă, se completează și se urcă înapoi
SB=u709354@u709354.your-storagebox.de
ssh -p 23 $SB "cp .ssh/authorized_keys .ssh/authorized_keys.bak_$(date +%m%d_%H%M)"
scp -P 23 $SB:.ssh/authorized_keys ak
echo 'ssh-ed25519 AAAA... brandfit-nume' >> ak      # terminații LF, nu CRLF
scp -P 23 ak $SB:.ssh/authorized_keys
ssh -p 23 $SB "ls .ssh"                              # verifică imediat că încă poți intra
```

O greșeală în fișierul de pe Storage Box blochează accesul tuturor; atunci se repară doar din panoul Hetzner.

## Ce era deja pe mașini

Ambele mașini sunt refolosite. Conțin munca anterioară a lui David, fără legătură cu brand-fit. **Nu modificați și nu ștergeți nimic din ce nu e al proiectului.**

**Pentru agenți (Claude, Codex etc.) și colegi: ignorați complet datele vechi.** Nu le listați, nu le căutați, nu le citiți. Sunt circa 3,7 TB pe Storage Box și 40 GB pe computebox; explorarea lor e timp pierdut și nu ajută proiectul cu nimic. Lucrați doar în folderele brand-fit de mai jos. Aceeași instrucțiune este pe mașini, în `/root/BRANDFIT_README.md` (computebox) și `brandfit/README.md` (Storage Box).

Computebox:

- `/root` (26 GB, circa 60 de foldere de cercetare și proiecte Rust) și `/home/ubuntu` (14 GB).
- Pe 2026-12-12, între 08:40 și 09:00 UTC, mașina a fost eliberată: 230 GB mutați pe Storage Box și 51 GB de directoare de build Rust șterse. Discul a trecut de la 100% la 13%. Detaliile și comenzile de restaurare sunt în `/root/CLAUDE_TRANSFER.md`. Fiecare folder mutat are lângă el un fișier `<nume>.OFFLOADED.txt`.
- Cron-urile vechi sunt oprite; copiile lor sunt în `/root/cron_root_backup_20261212.txt` și `/root/cron_ubuntu_backup_20261212.txt`. Nu le reporniți.
- Nu rula niciun server web, Docker sau bază de date înainte de brand-fit.

Storage Box:

- `deployer/` conține arhivele vechi (indexul: `deployer/OFFLOAD_INDEX.md`; copia computebox-ului: `deployer/research/box_1212/`).
- `dfast1106/`, `dfast1107/`: date vechi.

## Unde stau datele brand-fit

Computebox: `/srv/brandfit/` pentru date de lucru (descărcări în curs, audio, transcrieri, checkout-ul repo-ului) și `/var/www/brandfit/` pentru site.

Storage Box: folderul `brandfit/`, pentru păstrare pe termen lung.

```
brandfit/
  README.md
  videos/<platforma>/<handle>/<video_id>.mp4        descărcări brute
  meta/<platforma>/<handle>/<video_id>.json         metadate per clip (descriere, cifre, dată)
  audio/<platforma>/<handle>/<video_id>.<ext>       audio extras cu ffmpeg
  transcripts/<platforma>/<handle>/<video_id>.json  rezultatul speech to text
  transcripts_raw/<platforma>/<handle>/<video_id>.json  răspunsul brut Scribe, cu timpi per cuvânt
  detections/<platforma>/<handle>/<video_id>.json   detecții vizuale (vezi `02`, VisualDetections)
  frames/<platforma>/<handle>/<video_id>/           cadre extrase, dacă e nevoie
  comments/<platforma>/<handle>/<video_id>.json     comentarii, exportate din baza de statistici
  profiles/<platforma>/<handle>.json                profilul și istoricul lui (followeri, total like-uri)
  stats/<platforma>/<handle>/<video_id>.json        cifrele postării la fiecare măsurare
  details/<platforma>/<handle>/<video_id>.json      mențiuni reale, duet, etichete de reclamă, ID-ul sunetului
  dataset/raw/, dataset/analysis/                   setul de date brut și analiza (`tools/dataset`)
  log/labels.jsonl                                  toate verdictele de etichetare, doar adăugare
  db-backups/                                       dump-uri Postgres
  tmp/                                              provizoriu; se poate șterge oricând
```

`<platforma>` este `tiktok`, `instagram` sau `youtube`. `<handle>` este numele contului fără `@`, cu litere mici. Același `<video_id>` apare în toate ramurile, deci fișierele unui clip se găsesc doar după id.

Copiere de pe computebox:

```bash
rsync -a /srv/brandfit/videos/ storagebox:brandfit/videos/
```

Computebox-ul are deja o cheie proprie (`research-box`) autorizată pe Storage Box și aliasul `storagebox` în `/root/.ssh/config`, deci `rsync` merge fără parolă (verificat pe 2026-12-12).

## Site-ul de probă

`https://brandfit.algoritmus.ro` servește o pagină statică de probă.

| | |
| --- | --- |
| Fișiere | `/var/www/brandfit/index.html` |
| Config nginx | `/etc/nginx/sites-available/brandfit` (legat în `sites-enabled`) |
| Certificat | Let's Encrypt, prin `certbot --nginx`; în `/etc/letsencrypt/live/brandfit.algoritmus.ro/` |
| Reînnoire | automată, prin `certbot.timer` |
| HTTP | redirecționat 301 către HTTPS |

Certificatul a fost înregistrat fără adresă de email, deci nu vin avertizări de expirare. Verificare: `certbot certificates`.

Actualizarea paginii:

```bash
scp -i ~/.ssh/brandfit index.html root@195.201.29.65:/var/www/brandfit/index.html
```

`01-arhitectura.md` prevede Caddy în Docker Compose pentru HTTPS. Acum porturile 80 și 443 sunt ținute de nginx-ul de pe gazdă. La deploy-ul aplicației, fie nginx devine reverse proxy către containere, fie îl oprim și trecem pe Caddy. Vezi `decizii.md`.
