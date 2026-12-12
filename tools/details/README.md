# Detalii per postare TikTok (mențiuni reale, duet, reclamă, sunet)

`yt-dlp` și `tools/stats` păstrează doar descrierea, în care `@Nume Afișat` nu se poate transforma înapoi într-un cont. Pagina publică a clipului are datele reale. `details.py` o citește, fără cont și fără cookie-uri, și scrie un fișier per postare pe computebox:

```
/srv/brandfit/details/tiktok/<handle>/<video_id>.json
```

| Câmp | Ce conține |
| --- | --- |
| `mentions` | `[{handle, user_id, kind}]`; `kind` este `mention` sau `reply` (răspuns la un comentariu) |
| `hashtags` | hashtag-urile, așa cum le marchează TikTok |
| `sound` | `{id, title, author, original}` |
| `duet_of` | `{video_id, handle}` sau `null` |
| `ad` | `{is_ad, ad_authorization, ad_label_version, brand_organic_type}`: etichetele de reclamă puse de creator sau de TikTok |
| `sticker_texts` | textul scris de creator peste clip |
| `location` | locul etichetat, dacă există |
| `raw` | obiectul întreg al paginii, fără URL-urile media (expiră în câteva ore) |

O postare pe care TikTok nu o mai servește primește `{video_id, handle, fetched_at, error}`, ca să nu fie reîncercată la nesfârșit.

Conturile din `mentions` cu `kind: "reply"` sunt persoane private care au comentat. Etapele următoare le lasă deoparte (`doc/09`).

## Rulare

Munca se împarte pe felii, nu pe revendicări, deci mașinile nu depind una de alta:

```bash
python tools/details/details.py --shard 0/4     # mașina 1 din 4
python tools/details/details.py --shard 1/4     # mașina 2 din 4 ...
python tools/details/details.py status
```

Se poate opri și reporni oricând: postările care au deja fișier sunt sărite. Aceleași condiții ca la descărcare: cheia în `~/.ssh/brandfit`, Python 3.9+ și `curl_cffi`.

| Opțiune | Implicit | La ce folosește |
| --- | --- | --- |
| `--shard i/n` | `0/1` | felia acestei mașini |
| `--jobs N` | 4 | pagini cerute în paralel |
| `--limit N` | fără limită | doar N postări, pentru o probă |
| `--key CALE` | `~/.ssh/brandfit` | cheia SSH pentru computebox |

După 12 cereri eșuate la rând scriptul se oprește: TikTok probabil limitează IP-ul. Măsurat pe 2026-12-12: aproximativ 3 postări pe secundă per mașină.
