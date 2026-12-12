# Setul de date brut și prima analiză

`build.py` unește ce au lăsat pe computebox descărcarea, transcrierea și detectorul vizual într-un tabel per clip și unul per cont, apoi rulează peste ele o analiză clasică, ieftină și reproductibilă (embeddings, clustere de teme, profil numeric per cont, cuvinte-cheie, clipuri atipice). Nu face apeluri LLM. Procesarea cu LLM (dosare, graf, scor) citește de aici.

Nu modifică nimic din `videos/`, `meta/`, `transcripts/`, `detections/`. Scrie doar în `/srv/brandfit/dataset/`.

## Rulare

Pe computebox:

```bash
cd /srv/brandfit/repo-tools/dataset
PY=/srv/brandfit/tools/venv-dataset/bin/python
$PY build.py            # raw + analiză
$PY build.py raw        # doar dataset/raw/
$PY build.py analyze    # doar dataset/analysis/ (citește raw/clips.jsonl)
$PY build.py status     # ce e pe disc față de ce e în set
$PY build.py search "reducere cu cod promoțional" --handle l9uiza --top 5
```

Se poate rula oricând, de câte ori e nevoie: transcrierile și detecțiile sosesc în continuare, iar fiecare rulare le ia pe cele noi. `raw` durează circa 2–3 secunde pe 7.000 de clipuri. La `analyze`, singurul pas scump sunt embeddings, care se păstrează în cache după hash-ul textului: o rulare fără texte noi durează circa 2 secunde, iar un text nou costă circa 30 ms. Fișierele al căror conținut nu s-a schimbat nu se rescriu.

Folosește 4 fire de execuție (`BRANDFIT_THREADS`), pentru că mașina e împărțită. Rădăcina datelor vine din `DATA_ROOT` (implicit `/srv/brandfit`).

Instalare (făcută deja pe computebox):

```bash
python3 -m venv /srv/brandfit/tools/venv-dataset
/srv/brandfit/tools/venv-dataset/bin/pip install numpy scikit-learn pyarrow onnxruntime tokenizers huggingface_hub
```

Modelul de embeddings se descarcă la prima rulare în `/srv/brandfit/tools/hf-cache` (`HF_HOME`).

## Neprocesat nu înseamnă gol

Un fișier de transcriere sau de detecții care lipsește înseamnă „neprocesat încă”. Un fișier care există și e gol înseamnă „procesat, nimic găsit”. Diferența e păstrată peste tot:

| Câmp | Valori |
| --- | --- |
| `transcript_status` | `missing` (netranscris), `speech` (are text), `no_speech` (transcris, fără vorbire), `no_audio` (fără pistă audio), `invalid` (fișierul nu respectă contractul) |
| `detections_status` | `missing` (nescanat), `empty` (scanat, nimic găsit), `found` (are detecții), `invalid` |

La un clip netranscris, `text` și `segments` sunt `null`; la unul fără vorbire, `text` e `""` și `segments` e `[]`. La fel, `detections` e `null` (nescanat) sau `[]` (scanat, nimic). În analiză, `lexicon_transcript` e `null` când nu există transcriere în care să se caute și `{}` când s-a căutat și nu s-a găsit nimic.

## `dataset/raw/`

| Fișier | Conținut |
| --- | --- |
| `clips.jsonl` | un rând per clip descărcat (metadate + transcriere + detecții) |
| `clips.parquet` | același tabel, plat; câmpurile imbricate sunt șiruri JSON (`segments_json`, `detections_json`, `detections_counts_json`), iar `metrics` și `sound` sunt coloane separate (`views`, `sound_title` etc.) |
| `accounts.jsonl` | un rând per cont |
| `rejects.jsonl` | înregistrările care nu trec validarea, cu aceleași coduri ca în `doc/03` (`invalid_json`, `missing_field`, `id_mismatch`, `handle_mismatch`, `invalid_metrics`, `duplicate_video_id`, `invalid_transcript`, `invalid_detections`) |
| `manifest.json` | momentul rulării, numărul de rânduri și acoperirea (câte clipuri au transcriere și detecții) |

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

`accounts.jsonl`: `handle`, `display_name`, `clips`, `posts_listed` (câte postări a găsit descărcarea), `first_posted_at`, `last_posted_at`, `totals` și `medians` pentru cele cinci cifre, `audio_hours`, `transcribed_audio_hours`, `speech_hours`, `clips_with_transcript`, `clips_with_speech`, `speech_share` (din clipurile transcrise, `null` cât timp contul nu are transcrieri), `languages`, `photo_posts`, `clips_with_detections`.

## `dataset/analysis/`

| Fișier | Conținut |
| --- | --- |
| `summary.md` | cifrele principale și constatările, regenerate la fiecare rulare |
| `clip_features.jsonl` | per clip: `engagement_rate`, `views_z`, `engagement_z`, `is_outlier`, `is_engagement_outlier`, `topic_cluster`, `topic_similarity`, `lexicon_transcript`, `lexicon_caption` |
| `account_profiles.jsonl` | per cont: ritm de postare, engagement (mediană, cuartile, MAD), vizualizări, vorbire față de clipuri fără vorbire, hashtag-uri, termeni TF-IDF, clustere, sunete, mențiuni, cuvinte-cheie |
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

### Cuvinte-cheie

Listele sunt în `lexicons.txt` și se pot edita: `[categorie]`, apoi un termen pe linie; `termen*` prinde orice cuvânt care începe așa. Categorii: `profanity`, `alcohol`, `gambling`, `tobacco_vape`, `politics`, în română și engleză. Potrivirea ignoră majusculele și diacriticele.

Rezultatul e un număr de apariții și termenii găsiți, separat pentru transcriere și pentru descriere. **Sunt potriviri de cuvinte, nu verdicte.** Nu țin cont de context, iar Whisper aude greșit argoul; un cuvânt găsit e un motiv de a verifica clipul, nu o concluzie despre clip și cu atât mai puțin despre om. Riscul unei campanii vine doar din condițiile scrise de brand în brief (`04`, `14`).

### Clipuri atipice

Pentru fiecare cont cu cel puțin 10 clipuri: scor z robust, `0,6745 × (x − mediană) / MAD`, calculat pe `log10(vizualizări + 1)` și pe rata de engagement. Un clip e marcat la `z ≥ 3,5`. Cifrele unui clip postat de curând mai cresc, deci clipurile recente sunt subestimate (`fetched_at` spune când au fost citite).

## Ce nu face

Nu identifică persoane, nu folosește recunoaștere facială și nu deduce atribute personale. Tot ce e aici descrie conținutul clipurilor și cifre publice.
