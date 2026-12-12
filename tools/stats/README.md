# Statistici TikTok, distribuit, direct în baza de date

Merge la fel ca `tools/download/dl.py`: fiecare coleg pornește o comandă, mașinile își împart singure conturile prin computebox, cu aceeași cheie SSH. Rezultatele intră direct în baza Postgres `brandfit` de pe computebox, tot prin SSH: nu e deschis niciun port de bază de date și nu trebuie instalat nimic pentru ea pe laptop. Fără cont TikTok și fără cookies.

Workerii sunt `luca`, `iosif`, `vlad` și `costi`.

## Ce ai de făcut

Aceleași condiții ca la descărcare (`tools/download/README.md`): cheia în `~/.ssh/brandfit`, Python 3.9+, `ssh` și `scp`. `yt-dlp` și `curl_cffi` se instalează singure la prima rulare. Din rădăcina repo-ului:

```bash
# 1. O singură dată: toate datele din ultimele 3 luni (starea 0)
python tools/stats/bulk.py --worker <numele tău>
python tools/stats/bulk.py status

# 2. Apoi: la fiecare oră, ultima săptămână, până la Ctrl+C
python tools/stats/update.py --worker <numele tău>
python tools/stats/update.py status
```

Se poate opri și reporni oricând; continuă de unde a rămas.

**Fiecare worker trebuie să fie pe alt IP** (altă mașină sau altă rețea). Doi workeri pe același IP nu merg mai repede.

## Cum merge

**`bulk.py`**, o singură dată:

1. Cifrele, cont cu cont: profilul (followeri exacți, urmăriri, total like-uri, număr de postări, bio) și toate postările de la `--since` (2026-09-12), cu descrierea, hashtag-urile, mențiunile, sunetul, vizionările, like-urile, comentariile, share-urile și salvările.
2. Când toate conturile au cifrele, comentariile: prima pagină (20, cele mai relevante) pentru fiecare postare, o singură dată, fără nume de utilizator.

**`update.py`**, la fiecare oră (UTC), aceeași oră pe toate mașinile:

1. Fiecare cont e măsurat o dată pe oră, de mașina care îl revendică prima: profilul și postările din ultimele 7 zile (`--days`), ca măsurare nouă. Nimic nu se suprascrie, deci din măsurări se calculează creșterea.
2. Comentariile postărilor noi, după ce au cel puțin 24 de ore online (`--comments-after`), ca să fi strâns comentarii.

Comun:

- Revendicările sunt pe computebox, în `/srv/brandfit/stats/claims/`, ca la descărcare. Un cont abandonat 30 de minute poate fi preluat de altă mașină.
- După 5 cereri eșuate la rând, scriptul oprește contul: TikTok probabil limitează IP-ul. Repornește mai târziu cu `--jobs 1`.

## Reîmprospătarea de pe computebox, postări șterse

Pe computebox rulează un singur `update.py`, cu o rundă completă pe zi:

```bash
/srv/brandfit/repo-tools/stats/start-update.sh    # update.py --worker david-box --full-hour 2 --full-since 2026-09-12
```

- Din oră în oră: profilul și postările din ultimele 7 zile. La 02:00 UTC (`--full-hour`): toate postările de la `--full-since`.
- Fiecare măsurare adaugă rânduri în `video_snapshots` și `influencer_snapshots`; nimic nu se suprascrie.
- O postare care lipsește din listare primește `videos.missing_since`; dacă lipsește și la o măsurare cu cel puțin 50 de minute mai târziu, primește `videos.deleted_at`. Dacă reapare, ambele se golesc. `videos.last_seen_at` este ultima măsurare în care a fost văzută.
- `register_missing.py` adaugă în `videos`, cu `deleted_at`, clipurile descărcate pe care TikTok nu le mai listează.

Cu aceste adăugiri, colegii rulează doar `bulk.py`; `update.py` rămâne pe computebox.

## Baza de date

Pe computebox, baza `brandfit` (Postgres 18, doar pe `127.0.0.1`). Schema și funcțiile prin care scriu scripturile sunt în `schema.sql`; după o schimbare:

```bash
ssh root@195.201.29.65 psql -d brandfit -f - < tools/stats/schema.sql
```

| Tabel | Ce conține |
| --- | --- |
| `influencers` | Un rând per cont, cu ultima valoare a followerilor și bio |
| `influencer_snapshots` | Profilul la fiecare măsurare: followeri, urmăriri, total like-uri, număr de postări |
| `videos` | Un rând per postare: descriere, hashtag-uri, mențiuni, sunet, durată, ultimele cifre, comentariile |
| `video_snapshots` | Cifrele fiecărei postări la fiecare măsurare |
| `video_latest` (view) | Ultima măsurare a fiecărei postări, cu engagement rate = (like + comentarii + share) / vizionări |

Exemplu:

```bash
ssh root@195.201.29.65 "psql -d brandfit -c 'SELECT * FROM video_latest ORDER BY posted_at DESC LIMIT 10'"
```

Vizionările vin de la TikTok rotunjite la sute; restul cifrelor sunt exacte.

## Opțiuni

| Opțiune | Implicit | La ce folosește |
| --- | --- | --- |
| `--worker NUME` | obligatoriu | `luca`, `iosif`, `vlad` sau `costi` |
| `--jobs N` | 2 | Cereri de comentarii în paralel |
| `--only CONT` | toate | Un singur cont, pentru o probă |
| `--limit N` | fără limită | Comentarii pentru cel mult N postări per cont, pentru o probă |
| `--since AAAA-LL-ZZ` | 2026-09-12 | `bulk.py`: data de la care se iau postările |
| `--days N` | 7 | `update.py`: postările din ultimele N zile |
| `--comments-after ORE` | 24 | `update.py`: vechimea minimă a unei postări pentru comentarii |
| `--once` | oprit | `update.py`: doar runda curentă |
