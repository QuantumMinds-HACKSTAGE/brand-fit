# Setul de date brut și prima analiză

`build.py` unește ce au lăsat pe computebox descărcarea, transcrierea, detectorul vizual și baza de statistici (`tools/stats`) într-un tabel per clip și unul per cont, apoi rulează peste ele o analiză clasică, ieftină și reproductibilă (embeddings, clustere de teme, profil numeric per cont, cuvinte-cheie, clipuri atipice). Nu face apeluri LLM. Procesarea cu LLM (dosare, graf, scor) citește de aici.

Nu modifică nimic din `videos/`, `meta/`, `transcripts/`, `detections/` și nu scrie în baza de date. Scrie doar în `/srv/brandfit/dataset/`; folderele `profiles/`, `comments/` și `stats/` le scrie doar `stats_export.py`.

## Rulare

Pe computebox:

```bash
cd /srv/brandfit/repo-tools/dataset
PY=/srv/brandfit/tools/venv-dataset/bin/python
$PY build.py            # export statistici + raw + analiză
$PY build.py raw        # export statistici + dataset/raw/
$PY build.py raw --no-export   # fără export, doar fișierele aflate deja pe disc
$PY build.py analyze    # doar dataset/analysis/ (citește raw/clips.jsonl)
$PY build.py status     # ce e pe disc față de ce e în set
$PY build.py search "reducere cu cod promoțional" --handle l9uiza --top 5
```

`all` și `raw` rulează întâi `stats_export.py` (circa 1 secundă), dacă `psql` există pe mașină: baza de statistici e doar o sursă, exportată în fișiere (`profiles/`, `comments/`, `stats/`) și unită apoi ca orice altă sursă. Fără `psql`, sau dacă exportul eșuează, se folosesc fișierele aflate deja pe disc; `manifest.json` spune ce s-a întâmplat (`stats_export`).

Se poate rula oricând, de câte ori e nevoie: transcrierile, detecțiile și comentariile sosesc în continuare, iar fiecare rulare le ia pe cele noi. `raw` durează circa 5 secunde pe 7.000 de clipuri. La `analyze`, singurul pas scump sunt embeddings, care se păstrează în cache după hash-ul textului: o rulare fără texte noi durează circa 2 secunde, iar un text nou costă circa 30 ms. Fișierele al căror conținut nu s-a schimbat nu se rescriu.

Folosește 4 fire de execuție (`BRANDFIT_THREADS`), pentru că mașina e împărțită. Rădăcina datelor vine din `DATA_ROOT` (implicit `/srv/brandfit`).

Instalare (făcută deja pe computebox):

```bash
python3 -m venv /srv/brandfit/tools/venv-dataset
/srv/brandfit/tools/venv-dataset/bin/pip install numpy scikit-learn pyarrow onnxruntime tokenizers huggingface_hub
```

Modelul de embeddings se descarcă la prima rulare în `/srv/brandfit/tools/hf-cache` (`HF_HOME`).

## Neprocesat nu înseamnă gol

Un fișier de transcriere, de detecții sau de comentarii care lipsește înseamnă „neprocesat încă”. Un fișier care există și e gol înseamnă „procesat, nimic găsit”. Diferența e păstrată peste tot:

| Câmp | Valori |
| --- | --- |
| `transcript_status` | `missing` (netranscris), `speech` (are text), `no_speech` (transcris, fără vorbire), `no_audio` (fără pistă audio), `invalid` (fișierul nu respectă contractul) |
| `detections_status` | `missing` (nescanat), `empty` (scanat, nimic găsit), `found` (are detecții), `invalid` |
| `comments_status` | `missing` (comentariile nu au fost luate încă), `empty` (luate, postarea nu are niciunul), `found`, `invalid` |

La un clip netranscris, `text` și `segments` sunt `null`; la unul fără vorbire, `text` e `""` și `segments` e `[]`. La fel, `detections` e `null` (nescanat) sau `[]` (scanat, nimic). `comments` și `top_comments` sunt `null` (neluate) sau `[]` (luate, niciunul). În analiză, `lexicon_transcript` e `null` când nu există transcriere în care să se caute și `{}` când s-a căutat și nu s-a găsit nimic.

## `dataset/raw/`

| Fișier | Conținut |
| --- | --- |
| `clips.jsonl` | un rând per clip descărcat (metadate + transcriere + detecții) |
| `clips.parquet` | același tabel, plat; câmpurile imbricate sunt șiruri JSON (`segments_json`, `detections_json`, `detections_counts_json`, `comments_json`, `top_comments_json`, `stats_history_json`), iar `metrics`, `sound` și `stats_latest` sunt coloane separate (`views`, `sound_title`, `stats_views` etc.) |
| `accounts.jsonl` | un rând per cont |
| `rejects.jsonl` | înregistrările care nu trec validarea, cu aceleași coduri ca în `doc/03` (`invalid_json`, `missing_field`, `id_mismatch`, `handle_mismatch`, `invalid_metrics`, `duplicate_video_id`, `invalid_transcript`, `invalid_detections`) |
| `manifest.json` | momentul rulării, numărul de rânduri, acoperirea (câte clipuri au transcriere, detecții, comentarii, cifre din statistici) și `unmatched`: id-urile care există doar pe o parte a joncțiunii |

Câmpurile din `clips.jsonl`:

| Câmp | Sursă și observații |
| --- | --- |
| `video_id`, `platform`, `handle`, `display_name`, `url` | din metadatele yt-dlp (`id`, folder, `channel`, `webpage_url`) |
| `posted_at`, `fetched_at` | ISO, UTC. `fetched_at` este momentul în care au fost citite cifrele (`epoch` din metadate) |
| `duration` | secunde |
| `caption`, `hashtags` | descrierea și hashtag-urile din ea, cu litere mici, fără duplicate |
| `mentions_raw` | textul de după fiecare `@`, așa cum e scris, până la următorul `@`, `#` sau rând nou. Pe TikTok acolo e numele afișat, care poate avea spații, deci poate conține și cuvinte de după nume. Nu e legat de niciun cont: potrivirea identității e treaba procesării |
| `mention_tokens` | primul cuvânt din fiecare mențiune |
| `sound` | `title`, `artist`, `key` (titlu și artist normalizate, ca în `02`), `is_original` (titlul începe cu „original sound”, „sunet original” sau echivalentul în altă limbă) |
| `metrics` | `views`, `likes`, `comments`, `shares` (= `repost_count`), `saves` |
| `media_ext`, `media_bytes`, `is_photo_post` | postare foto = fișier `.mp3`/`.m4a` sau `vcodec` „none” în metadate |
| `has_transcript`, `transcript_status`, `transcript_model`, `language`, `language_probability`, `text`, `segments`, `transcript_words`, `speech_seconds` | din contractul Transcript. `speech_seconds` e suma duratelor segmentelor |
| `has_detections`, `detections_status`, `detections`, `detections_counts`, `detections_scanned_at`, `frames_scanned` | `detections` e lista din contractul VisualDetections, neschimbată, cu toate stările. Doar cele `confirmed` pot fi folosite ca dovadă (`02`); `detections_counts` le numără pe stări |

| `has_comments`, `comments_status`, `comments_fetched_at`, `comments_total`, `top_comments`, `comments` | din `comments/`. `comments` e lista completă păstrată (`text`, `likes`, `replies`, `posted_at`, `language`), fără nume de utilizator; `top_comments` are forma din VideoPackage, `[{text, likes}]`, fără comentariile cu text gol (stickere, imagini). E doar prima pagină, cel mult 20; `comments_total` e numărul raportat de TikTok în acel moment |
| `has_stats`, `stats_latest`, `stats_taken_at`, `stats_snapshots`, `stats_history` | din `stats/`: ultima măsurare (`views`, `likes`, `comments`, `shares`, `saves`), momentul ei, numărul de măsurări și toate măsurările |
| `stats_mentions` | câmpul `mentions` din baza de statistici, neschimbat: textul de după `@` până la primul caracter care nu e literă, cifră, `_`, `.` sau `-`. E text afișat tăiat („Zâna” din „@Zâna Casei”), nu handle; nu îl folosiți la potrivire, `mentions_raw` păstrează mai mult |

**Două surse pentru cifre.** `metrics` vine din yt-dlp, citit la descărcare (`fetched_at`). `stats_latest` vine din baza de statistici, citit la `stats_taken_at`, de regulă mai târziu, deci e mai proaspăt. Niciuna nu o suprascrie pe cealaltă. Analiza folosește `metrics`, pentru că există pentru toate clipurile; pentru creștere se folosește doar `stats_history`. În ambele surse cifrele mari sunt rotunjite de TikTok.

Joncțiunea se face doar după `video_id` și `(platform, handle)`. Ce există doar pe o parte nu se pierde: apare în `manifest.json`, la `unmatched` (`clips_without_stats`, `stats_without_clip`, `comments_without_clip`, `accounts_without_profile`, `profiles_without_clips`).

`accounts.jsonl`: `handle`, `display_name`, `clips`, `posts_listed` (câte postări a găsit descărcarea), `first_posted_at`, `last_posted_at`, `totals` și `medians` pentru cele cinci cifre, `audio_hours`, `transcribed_audio_hours`, `speech_hours`, `clips_with_transcript`, `clips_with_speech`, `speech_share` (din clipurile transcrise, `null` cât timp contul nu are transcrieri), `languages`, `photo_posts`, `clips_with_detections`, `clips_with_comments`, `clips_with_stats`, iar din `profiles/`: `has_profile`, `followers`, `following`, `total_likes`, `video_count`, `verified`, `bio`, `profile_taken_at` (ultima măsurare) și `profile_snapshots` (toate măsurările).

## `dataset/analysis/`

| Fișier | Conținut |
| --- | --- |
| `summary.md` | cifrele principale și constatările, regenerate la fiecare rulare |
| `clip_features.jsonl` | per clip: `engagement_rate`, `views_z`, `engagement_z`, `is_outlier`, `is_engagement_outlier`, `topic_cluster`, `topic_similarity`, `lexicon_transcript`, `lexicon_caption`, `comments_fetched`, `comments_total_reported`, `comments_likes`, `comments_replies`, `growth` |
| `account_profiles.jsonl` | per cont: ritm de postare, engagement (mediană, cuartile, MAD), vizualizări, `audience` (followeri, vizualizări și engagement per follower), `growth`, `comments`, vorbire față de clipuri fără vorbire, hashtag-uri, termeni TF-IDF, clustere, sunete, mențiuni, cuvinte-cheie |
| `topics.json` | clusterele: mărime, termeni, conturi, limbi, cinci exemple |
| `outliers.jsonl` | clipurile mult peste mediana contului |
| `co_mentions.jsonl` | mențiuni între conturile din listă, brute |
| `embeddings/` | vectorii și indexurile lor; `info.json` descrie fișierele |
| `manifest.json` | momentul rulării, numărători, timpi pe pași |

### Embeddings

Model: `intfloat/multilingual-e5-small` (384 de dimensiuni, multilingv), rulat pe CPU prin ONNX Runtime. Vectorii sunt `float32`, normalizați, deci produsul scalar este similaritatea cosinus.

- `transcript_chunks.npy` + `transcript_chunks.jsonl`: transcrierea fiecărui clip cu vorbire, tăiată în bucăți de circa 110 cuvinte pe granițele segmentelor. Rândul `i` din matrice corespunde liniei `i` din `.jsonl`, care are `video_id`, `handle`, `start`, `end` și textul.
- `transcript_clips.npy` + `transcript_clips_ids.json`: un vector per clip (media bucăților, ponderată cu lungimea).
- `captions.npy` + `captions_ids.json`: descrierile nevide.

Documentele au fost codate cu prefixul `passage: `; o căutare trebuie codată cu `query: ` (așa cere modelul). `build.py search` arată cum. Scorurile e5 stau într-un interval îngust (circa 0,75–0,90): folosiți ordinea, nu un prag. Căutarea întoarce mereu cele mai apropiate bucăți, chiar când nimic nu e relevant, deci e un mod de a ordona clipurile, nu de a decide că ceva „apare”.

### Teme

KMeans pe vectorii per clip, doar pentru transcrierile cu cel puțin 15 cuvinte; `k = sqrt(n/2)`, între 8 și 40, `random_state=0`. Eticheta unui cluster este lista termenilor cu TF-IDF mediu cel mai mare față de restul corpusului (cuvintele de legătură din română, engleză și franceză sunt scoase; lista e în `stopwords.txt`). Numerele clusterelor sunt ordonate după mărime și se schimbă când se schimbă datele: nu le păstrați ca identificatori între rulări. Clusterele sunt grupări de texte, nu comunități de persoane.

### Profilul contului

Toate cifrele sunt calculate din date. Rata de engagement este (like-uri + comentarii + distribuiri) / vizualizări, per clip. Ritmul se calculează de la prima postare păstrată până la momentul în care contul a fost listat de descărcare. Ponderea vorbirii se referă doar la clipurile transcrise.

`co_mentions.jsonl` conține perechile (cont → cont) pentru care descrierea unui clip are `@` urmat exact de handle-ul sau de numele afișat al altui cont din listă, după normalizarea din `02` (fără diacritice, litere mici). Numele afișate sub 5 caractere sau purtate de două conturi sunt ignorate. Sunt potriviri brute de text (`"raw": true`), neverificate de nimeni.

### Audiență, creștere, comentarii

- **Per follower** (`audience`): pentru fiecare clip, vizualizările, respectiv like-uri + comentarii + distribuiri, împărțite la followerii contului de la ultima măsurare; se dau mediana și cuartilele pe cont. Numărul de followeri de la momentul postării nu e cunoscut.
- **Creștere** (`growth`): diferența dintre prima și ultima măsurare, pe cont (followeri, urmăriri, total like-uri, număr de postări) și pe clip (cele cinci cifre), plus ritmul pe zi. Se calculează doar dacă măsurările sunt la cel puțin o oră distanță (`MIN_GROWTH_HOURS`); altfel `computed` e `false`, iar `reason` spune de ce. Două măsurări la câteva minute nu dau un ritm.
- **Comentarii**: per clip, câte s-au păstrat, câte raporta TikTok, suma like-urilor și a răspunsurilor; `null` înseamnă „neluate încă”, `0` înseamnă „luate, niciunul”. Per cont, totalurile și limbile, așa cum le etichetează TikTok per comentariu (eticheta greșește des pe texte scurte). Nu se deduce nimic despre cei care comentează.

### Cuvinte-cheie

Listele sunt în `lexicons.txt` și se pot edita: `[categorie]`, apoi un termen pe linie; `termen*` prinde orice cuvânt care începe așa. Categorii: `profanity`, `alcohol`, `gambling`, `tobacco_vape`, `politics`, în română și engleză. Potrivirea ignoră majusculele și diacriticele.

Rezultatul e un număr de apariții și termenii găsiți, separat pentru transcriere și pentru descriere. **Sunt potriviri de cuvinte, nu verdicte.** Nu țin cont de context, iar Whisper aude greșit argoul; un cuvânt găsit e un motiv de a verifica clipul, nu o concluzie despre clip și cu atât mai puțin despre om. Riscul unei campanii vine doar din condițiile scrise de brand în brief (`04`, `14`).

### Clipuri atipice

Pentru fiecare cont cu cel puțin 10 clipuri: scor z robust, `0,6745 × (x − mediană) / MAD`, calculat pe `log10(vizualizări + 1)` și pe rata de engagement. Un clip e marcat la `z ≥ 3,5`. Cifrele unui clip postat de curând mai cresc, deci clipurile recente sunt subestimate (`fetched_at` spune când au fost citite).

## Baza de statistici față de schema aplicației

Baza Postgres `brandfit` de pe computebox, umplută de `tools/stats`, este doar o sursă. Forma de referință este schema aplicației (`apps/api/src/db/schema.ts`, `doc/02`). `stats_export.py` scoate datele în fișiere, iar `build.py` le unește.

**Id-urile seriale nu se folosesc niciodată la joncțiune.** `influencers.id`, `videos.influencer_id`, `influencer_snapshots.influencer_id` și `run_id` sunt numere locale ale fiecărei baze: același cont are alt id în baza aplicației. Cheile sunt `videos.id` (id-ul platformei) și `(platform, handle)`.

| Baza de statistici | Schema aplicației | Observații |
| --- | --- | --- |
| `influencers.handle`, `platform`, `display_name`, `followers` | la fel | unu la unu |
| `influencers.in_roster`, `is_analyzed`, `aliases` | la fel | există în ambele, dar valorile din statistici nu sunt o sursă: scraperul pune `is_analyzed = true` la orice cont măsurat. Nu se copiază |
| `influencers.bio`, `verified` | lipsesc | doar în statistici; ajung în `accounts.jsonl` |
| `videos.id`, `platform`, `url`, `posted_at`, `caption`, `hashtags` | la fel | unu la unu |
| `videos.mentions` | `mentions` | același nume, alt conținut: în statistici e textul de după `@` tăiat la primul spațiu sau simbol; schema aplicației cere textul de după `@` (numele afișat). Pentru aplicație se folosește descrierea, nu acest câmp |
| `videos.sound_id`, `sound_title` | la fel | `sound_id` e gol la toate postările |
| `videos.sound_author` | lipsește (există doar în `VideoPackage.sound.author`) | doar în statistici |
| lipsește | `videos.sound_key` | doar în aplicație: se calculează din titlu și autor normalizate (`sound.key` în `clips.jsonl`) |
| `videos.collab_handles`, `duet_of`, `stitch_of` | la fel | goale la toate postările |
| `videos.metrics` `{views, likes, comments, shares, saves}` | la fel (`saves` opțional) | unu la unu; în statistici e ultima măsurare |
| `videos.top_comments` `[{text, likes, replies, posted_at, language}]` | `top_comments` `[{text, likes}]` | aplicația păstrează doar `text` și `likes` |
| `videos.duration_s`, `comments_total`, `comments_fetched_at` | lipsesc | doar în statistici |
| `videos.transcript`, `processed_at` | la fel | goale în statistici; le completează aplicația |
| `influencer_snapshots.taken_at`, `followers`, `total_likes`, `video_count` | la fel | unu la unu, după `(platform, handle)`, nu după `influencer_id` |
| `influencer_snapshots.following` | lipsește | doar în statistici |
| `influencer_snapshots.run_id`, `monitoring_runs` | la fel | `run_id` e gol la toate măsurările, iar `monitoring_runs` e gol în statistici |
| tabelul `video_snapshots`, view-ul `video_latest` | lipsesc | doar în statistici; în `clips.jsonl` sunt `stats_history` și `stats_latest` |

## Ce nu face

Nu identifică persoane, nu folosește recunoaștere facială și nu deduce atribute personale. Tot ce e aici descrie conținutul clipurilor și cifre publice.
