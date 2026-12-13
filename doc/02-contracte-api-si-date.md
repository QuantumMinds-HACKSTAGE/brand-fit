# 02. Contracte: API și date

Acesta este singurul loc unde se definesc schemele. Trei lucruri se scriu după acest fișier: tabelele Drizzle din `apps/api/src/db/schema.ts` (după SQL-ul de mai jos), schemele zod din `packages/shared/src/schemas/` (după JSON-urile interne) și schema GraphQL din `packages/shared/graphql/schema.graphql` (după secțiunea API GraphQL). Tipurile TypeScript pentru resolvere și pentru site se generează din schema GraphQL cu `pnpm codegen`; nu se scriu de mână. Orice schimbare se face aici întâi.

## Schema bazei de date

```sql
CREATE TABLE influencers (
  id            SERIAL PRIMARY KEY,
  handle        TEXT NOT NULL,
  platform      TEXT NOT NULL,              -- tiktok | instagram | youtube
  display_name  TEXT,
  in_roster     BOOLEAN NOT NULL DEFAULT false,  -- false = nod extern, gri în UI
  is_analyzed   BOOLEAN NOT NULL DEFAULT false,  -- are dosar construit
  followers     BIGINT,
  aliases       TEXT[] DEFAULT '{}',        -- nume confirmate de un om (seeds-draft.csv); vezi „Potrivirea identității”
  tracked       BOOLEAN NOT NULL DEFAULT false,  -- în lista conturilor descărcate și analizate; false = nod extern
  watch_brief   TEXT,                       -- ce urmărește echipa la contul acesta, scris la adăugare (addInfluencer)
  added_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (platform, handle)
);
-- in_roster: îl aleg utilizatorii platformei; implicit false, procesarea nu îl deduce.
-- tracked = true și is_analyzed = false: contul a fost adăugat și așteaptă descărcarea sau procesarea.
-- display_name vine din câmpul `channel` al metadatelor; e folosit și la potrivirea „@Nume” din descrieri.

CREATE TABLE videos (
  id             TEXT PRIMARY KEY,          -- id-ul platformei
  influencer_id  INT REFERENCES influencers(id),
  platform       TEXT NOT NULL,
  url            TEXT NOT NULL,
  posted_at      TIMESTAMPTZ NOT NULL,
  caption        TEXT,
  hashtags       TEXT[] DEFAULT '{}',
  mentions       TEXT[] DEFAULT '{}',       -- textul de după @ din descriere; pe TikTok e numele afișat, nu handle-ul
  sound_id       TEXT,                      -- null pentru TikTok descărcat cu yt-dlp (nu dă ID de sunet)
  sound_title    TEXT,
  sound_key      TEXT,                      -- titlu + artist normalizate; după el se recunoaște sunetul comun
  collab_handles TEXT[] DEFAULT '{}',
  duet_of        TEXT,                      -- handle sau null
  stitch_of      TEXT,
  metrics        JSONB NOT NULL,            -- {views, likes, comments, shares, saves}; shares = repost_count din yt-dlp
  transcript     TEXT,
  top_comments   JSONB DEFAULT '[]',        -- [{text, likes}]
  processed_at   TIMESTAMPTZ                -- null = neprocesat (rezervat pentru demo live)
);

CREATE TABLE criteria (
  id             TEXT PRIMARY KEY,          -- ex: nisa_teme
  name           TEXT NOT NULL,
  question       TEXT NOT NULL,
  type           TEXT NOT NULL,             -- text | scale | list | flags
  source         TEXT NOT NULL,             -- llm | computed
  default_weight REAL NOT NULL DEFAULT 1.0,
  is_risk        BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE dossier_entries (
  influencer_id      INT REFERENCES influencers(id),
  criterion_id       TEXT REFERENCES criteria(id),
  status             TEXT NOT NULL,         -- are_informatii | fara_informatii
  summary            TEXT,
  value              JSONB,                 -- forma depinde de criteria.type
  confidence         REAL NOT NULL DEFAULT 0,
  evidence           JSONB NOT NULL DEFAULT '[]',  -- [{video_id, item, quote, evidence_type, posted_at}], unic pe (video_id, item)
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (influencer_id, criterion_id)
);
-- value se calculează mereu din evidence (vezi 05, „Update per clip”): ștergerea dovezilor unui clip
-- și recalcularea readuc exact starea de dinainte.

CREATE TABLE influencer_profiles (
  influencer_id      INT PRIMARY KEY REFERENCES influencers(id),
  sentences          JSONB NOT NULL DEFAULT '[]',  -- ProfileDescription.sentences: [{theme, text, video_ids}]
  based_on           TIMESTAMPTZ NOT NULL,         -- cel mai nou dossier_entries.updated_at folosit
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE interactions (
  id             SERIAL PRIMARY KEY,
  video_id       TEXT REFERENCES videos(id),
  src_id         INT REFERENCES influencers(id),
  dst_id         INT REFERENCES influencers(id),
  type           TEXT NOT NULL,             -- co_appearance | duet_stitch | mention | shared_sound | shared_brand
  source         TEXT NOT NULL,             -- metadata | llm
  match_method   TEXT NOT NULL,             -- handle | display_name | alias: cum a fost recunoscut dst_id
  ts             TIMESTAMPTZ NOT NULL,
  evidence_text  TEXT
);

-- O singură apropiere per clip și pereche orientată (problems.md, 17): la conflict se păstrează
-- tipul mai puternic, co_appearance > duet_stitch > mention. Afinitatea (sunet, brand) se numără separat.
CREATE UNIQUE INDEX interactions_proximity ON interactions (video_id, src_id, dst_id)
  WHERE type IN ('co_appearance', 'duet_stitch', 'mention');
CREATE UNIQUE INDEX interactions_affinity ON interactions (video_id, src_id, dst_id, type)
  WHERE type IN ('shared_sound', 'shared_brand');

CREATE TABLE edges (
  src_id     INT REFERENCES influencers(id),
  dst_id     INT REFERENCES influencers(id),  -- src_id < dst_id, muchie neorientată
  weight     REAL NOT NULL,                   -- apropiere 0–1 = 0.5^(zile de la ultima interacțiune pozitivă / 60), plan-graf
  affinity   REAL NOT NULL DEFAULT 0,         -- sunet și brand comun, aceeași formulă, doar afișare
  breakdown  JSONB NOT NULL,                  -- {co_appearance: n, mention: n, duet_stitch: n, last_at: "…"}; numărul doar pentru afișare
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (src_id, dst_id)
);

CREATE TABLE campaigns (
  id         SERIAL PRIMARY KEY,
  name       TEXT NOT NULL,
  brief      TEXT NOT NULL,
  parsed     JSONB NOT NULL,                -- ParsedBrief
  lambda     REAL NOT NULL,
  active     BOOLEAN NOT NULL DEFAULT true,  -- monitorizarea recalculează doar campaniile active
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE campaign_scores (
  campaign_id   INT REFERENCES campaigns(id),
  influencer_id INT REFERENCES influencers(id),
  fit           REAL NOT NULL,
  risk          REAL NOT NULL,
  penalty       REAL NOT NULL,
  score         REAL NOT NULL,
  explanation   JSONB NOT NULL,             -- ScoreExplanation
  PRIMARY KEY (campaign_id, influencer_id)
);

-- Monitorizare (10-monitorizare.md)

CREATE TABLE monitoring_runs (
  id               SERIAL PRIMARY KEY,
  trigger          TEXT NOT NULL,           -- schedule | manual_all | manual_one
  status           TEXT NOT NULL,           -- running | done | failed
  started_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at      TIMESTAMPTZ,
  accounts_checked INT NOT NULL DEFAULT 0,
  new_videos       INT NOT NULL DEFAULT 0,
  alerts_created   INT NOT NULL DEFAULT 0,
  report_md        TEXT,                    -- raportul săptămânal
  errors           JSONB NOT NULL DEFAULT '[]'
);

CREATE TABLE influencer_snapshots (
  influencer_id INT REFERENCES influencers(id),
  run_id        INT REFERENCES monitoring_runs(id),
  taken_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  followers     BIGINT,
  total_likes   BIGINT,
  video_count   INT,
  PRIMARY KEY (influencer_id, taken_at)
);

CREATE TABLE alerts (
  id            SERIAL PRIMARY KEY,
  run_id        INT REFERENCES monitoring_runs(id),
  influencer_id INT REFERENCES influencers(id),
  campaign_id   INT REFERENCES campaigns(id),  -- null dacă nu ține de o campanie
  type          TEXT NOT NULL,                 -- vezi regulile din 10-monitorizare.md
  severity      TEXT NOT NULL,                 -- mare | medie | informativ
  title         TEXT NOT NULL,
  details       JSONB NOT NULL,                -- {before, after, ...}
  video_ids     TEXT[] DEFAULT '{}',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at       TIMESTAMPTZ
);

-- Căutare în clipuri și criterii custom per influencer (14-cautare-clipuri.md)

CREATE TABLE custom_criteria (
  id            SERIAL PRIMARY KEY,
  influencer_id INT REFERENCES influencers(id),
  question      TEXT NOT NULL,                 -- întrebarea omului, în limbaj natural
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE clip_searches (
  id                  SERIAL PRIMARY KEY,
  influencer_id       INT REFERENCES influencers(id),
  custom_criterion_id INT REFERENCES custom_criteria(id),  -- null pentru o căutare ad-hoc
  question            TEXT NOT NULL,
  status              TEXT NOT NULL,          -- found | not_found | reframed | declined
  searched_as         TEXT NOT NULL,          -- ce s-a căutat efectiv; diferă de question doar la reframed
  answer              TEXT NOT NULL,          -- textul afișat, inclusiv „Nu sunt informații despre …”
  clips_searched      INT NOT NULL,
  matches             JSONB NOT NULL DEFAULT '[]',  -- [{video_id, quote, evidence_type}]
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Verificarea de fond a unui influencer (04): semnalele standard și întrebările din brief, independent de campanii.
-- Rezultatele per semnal sunt rânduri în clip_searches; aici stă doar ultimul rezumat.

CREATE TABLE background_checks (
  influencer_id  INT PRIMARY KEY REFERENCES influencers(id),
  search_ids     JSONB NOT NULL DEFAULT '{}',   -- {cheie semnal sau brief:<id>: clip_searches.id}
  summary        TEXT,                          -- scris de LLM din rezultate; cifrele din cod
  clips_searched INT NOT NULL DEFAULT 0,
  checked_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Riscul pentru campanii: condițiile excluse din brief, căutate în clipuri (04, 14).
-- Rezultatul se păstrează per (condiție, clip), ca o condiție deja căutată să se refolosească între campanii.

CREATE TABLE condition_checks (
  condition_key  TEXT NOT NULL,             -- searched_as normalizat (fără diacritice, litere mici)
  video_id       TEXT REFERENCES videos(id),
  matched        BOOLEAN NOT NULL,
  quote          TEXT,                      -- obligatoriu când matched
  evidence_type  TEXT,                      -- reclama_marcata | mentiune_explicita | frame | ambiguu
  checked_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (condition_key, video_id)
);

-- Procesarea datelor (03): o înregistrare invalidă nu se ignoră, se notează aici cu motivul.
-- Fără date personale: doar ID-ul clipului (numele fișierului), etapa, motivul și câmpul vinovat.

CREATE TABLE ingest_rejects (
  video_id     TEXT NOT NULL,               -- numele fișierului sursă, fără extensie
  stage        TEXT NOT NULL,               -- meta | transcript | detections | comments | package | load | dossier
  reason       TEXT NOT NULL,               -- cod scurt, de exemplu missing_timestamp, duplicate_video_id
  detail       JSONB NOT NULL DEFAULT '{}', -- {field, expected}; niciodată descrierea, transcriptul sau numele
  first_seen   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen    TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at  TIMESTAMPTZ,                 -- completat când o rulare ulterioară găsește înregistrarea validă
  PRIMARY KEY (video_id, stage)
);
```

## JSON-urile dintre componente

### VideoPackage (Ingestie → Dosar și Graf)

Salvat în `{DATA_ROOT}/packages/{platform}/{handle}/{video_id}.json` (structura din `11-infrastructura.md`), construit de `package.ts` din metadate, transcript, detecții și comentarii. Se rescrie doar dacă s-a schimbat conținutul.

```json
{
  "video_id": "7301234567890",
  "platform": "tiktok",
  "influencer_handle": "exemplu.creator",
  "url": "https://www.tiktok.com/@exemplu.creator/video/7301234567890",
  "posted_at": "2026-11-28T18:42:00Z",
  "caption": "text caption",
  "hashtags": ["fyp"],
  "mentions": ["Alt Creator"],
  "collab_handles": [],
  "duet_of": null,
  "stitch_of": null,
  "sound": {"id": null, "title": "Titlu piesă", "author": "Artist", "key": "titlu piesa|artist"},
  "metrics": {"views": 120000, "likes": 9800, "comments": 310, "shares": 120, "saves": 40},
  "transcript": {"language": "ro", "text": "transcript complet", "segments": [{"start": 0.0, "end": 3.2, "text": "..."}]},
  "detections": [{"category": "alcool", "label": "pahar de bere", "description": "Creatorul ține un pahar de bere.", "start": 12.0, "frame": "frames/tiktok/exemplu.creator/7301234567890/000013.jpg"}],
  "frames": ["frames/tiktok/exemplu.creator/7301234567890/000013.jpg"],
  "top_comments": [{"text": "comentariu", "likes": 52}]
}
```

Reguli pentru TikTok descărcat cu `yt-dlp` (03):

1. `mentions` = textul de după `@` din descriere. Pe TikTok acesta e de obicei **numele afișat**, care poate avea spații, nu handle-ul. Legătura cu un influencer se face la potrivirea identității, nu aici.
2. `collab_handles`, `duet_of`, `stitch_of` și `sound.id` nu există în metadate: rămân `[]` sau `null`. `sound.key` este titlul și artistul normalizate.
3. `transcript` este `null` dacă fișierul de transcriere lipsește (netranscris încă). Un clip fără vorbire are `text` gol.
4. `detections` conține doar detecțiile `confirmed` din VisualDetections; lista e goală dacă fișierul lipsește sau nu are nimic confirmat.
5. `frames`: cel mult 8, căi relative la `DATA_ROOT`. Întâi cadrele detecțiilor confirmate, apoi cadre la intervale egale din folderul `frames/` al clipului, dacă există. Postările carusel foto (doar audio) au `frames` gol și sunt valide.
6. `top_comments` vine din `comments/{platform}/{handle}/{video_id}.json`, dacă există (problems.md, 2); altfel `[]`.

### Transcript (speech to text → pachet)

Pe computebox: `/srv/brandfit/transcripts/{platform}/{handle}/{video_id}.json`. Produs de `tools/transcribe/transcribe.py` cu ElevenLabs Scribe v3.

```json
{
  "video_id": "7301234567890",
  "language": "ro",
  "text": "transcript complet",
  "segments": [{"start": 0.0, "end": 3.2, "text": "...", "speaker": "speaker_0"}],
  "language_probability": 0.97,
  "audio_events": [{"start": 4.1, "end": 6.0, "text": "(muzică)"}],
  "model": "scribe_v3"
}
```

Primele patru câmpuri sunt contractul din `03-ingestie-date.md`; restul sunt în plus și pot fi ignorate. Un clip fără vorbire are `text` gol, `segments` gol și `language` null. Un fișier lipsă înseamnă că transcrierea nu a rulat încă. Răspunsul brut de la Scribe, cu timpi per cuvânt, este în `transcripts_raw/`, la aceeași cale.

### VisualDetections (detector vizual → etichetare → Dosar)

Pe computebox: `/srv/brandfit/detections/{platform}/{handle}/{video_id}.json`. Produs de `tools/detect/detect.py`: modele mici caută în cadre (1 pe secundă) obiecte, gesturi și simboluri, iar fiecare găsire e apoi confirmată sau respinsă la etichetare.

```json
{
  "video_id": "7301234567890",
  "platform": "tiktok",
  "handle": "exemplu.creator",
  "duration": 48.0,
  "frames_scanned": 48,
  "fps": 1,
  "models": {"zero_shot": "id model", "nsfw": "id model"},
  "scanned_at": "2026-12-12T11:30:00Z",
  "detections": [
    {
      "id": "7301234567890_012_gest_obscen",
      "category": "gest_obscen",
      "start": 12.0,
      "end": 14.0,
      "peak": 13.0,
      "score": 0.83,
      "detector": "siglip",
      "prompt": "promptul cu scorul cel mai mare",
      "frame": "frames/tiktok/exemplu.creator/7301234567890/000013.jpg",
      "status": "candidate",
      "label": null,
      "description": null,
      "labeled_by": null
    }
  ]
}
```

`category` este una dintre categoriile din vocabularul vizual din `04-criterii.md`. Categoriile descriu ce se vede, nu sunt risc: riscul vine doar din condițiile scrise în brief. `logo_brand` marchează un logo sau un produs de marcă vizibil în cadru; la etichetare, `label` primește numele mărcii. Servește criteriului `colaborari_comerciale` (ce mărci apar la un influencer, inclusiv concurenți ai brandului din brief). Pentru `logo_brand`, detecția poate avea și câmpul opțional `text`, cu textul citit din cadru. `frame` este relativ la `/srv/brandfit/`. `status` este `candidate` (găsit de model, neverificat), `confirmed` sau `rejected` (după etichetare). La etichetare se completează `label` (ce se vede, pe scurt, de exemplu „deget mijlociu”), `description` (o propoziție) și `labeled_by`.

Reguli:

1. Doar detecțiile `confirmed` intră în `VideoPackage`, deci pot ajunge dovadă într-un `DossierDiff` sau într-o căutare în clipuri. Un `candidate` nu se afișează ca semnal.
2. Un fișier cu `detections` gol înseamnă „scanat, nimic găsit”. Un fișier lipsă înseamnă „nescanat”.
3. Detectorul caută obiecte, gesturi și simboluri în cadru. Nu identifică persoane și nu deduce atribute personale. `simbol_religios` spune că simbolul apare în clip, nu spune nimic despre om.

### DossierDiff (LLM → merger)

```json
{
  "video_id": "7301234567890",
  "updates": [
    {
      "criterion_id": "colaborari_comerciale",
      "action": "add",
      "item": "Superbet",
      "summary": "Reclamă marcată la Superbet, cu cod promoțional în descriere.",
      "quote": "descriere: „#reclamă cod BONUS100 pe Superbet”",
      "evidence_type": "reclama_marcata"
    },
    {
      "criterion_id": "ton_limbaj",
      "action": "reinforce",
      "item": null,
      "summary": "Vorbește colocvial, cu umor, fără limbaj vulgar.",
      "quote": "transcript: „hai că v-am zis că azi e haos” (sec. 4)",
      "evidence_type": "mentiune_explicita"
    }
  ]
}
```

`action` este `add` (informație nouă), `reinforce` (confirmă ce există) sau `contradict` (contrazice o informație existentă); e informativ, pentru că `value` se calculează din dovezi (05). `item` este elementul din listă pentru criteriile `list` și `null` pentru criteriile `text`. Un criteriu care nu apare în `updates` rămâne neschimbat.

`evidence_type` se alege dintr-o listă închisă, iar codul îi dă certitudinea (problems.md, 12):

| evidence_type | Când | Certitudine |
| --- | --- | --- |
| reclama_marcata | #ad, #reclamă, parteneriat plătit, cod promoțional | 1.0 |
| mentiune_explicita | Spus sau scris explicit în transcript sau descriere | 0.8 |
| frame | Vizibil doar în cadru (inclusiv o detecție confirmată) | 0.6 |
| ambiguu | Poate fi interpretat și altfel | 0.3 |

Merger-ul respinge, cu motivul notat în `ingest_rejects` (etapa `dossier`): update fără `quote`, `criterion_id` necunoscut sau calculat, `evidence_type` în afara listei, `video_id` diferit de clipul procesat.

### ProfileDescription (LLM → profil)

Descrierea detaliată a influencerului, 6–10 propoziții grupate pe teme, regenerată din `dossier_entries` după fiecare clip care a schimbat ceva (05). Se salvează în `influencer_profiles`.

```json
{
  "influencer_id": 12,
  "sentences": [
    {"theme": "vorbire", "text": "Vorbește colocvial, cu umor, mai ales în română.", "video_ids": ["7301234567890", "7299..."]},
    {"theme": "campanii", "text": "A făcut reclame marcate pentru o casă de pariuri și pentru un operator telecom.", "video_ids": ["7290..."]}
  ]
}
```

`theme` este unul dintre: `vorbire`, `teme`, `formate`, `campanii`, `audienta`, `muzica_limba`. Fiecare propoziție trebuie să aibă cel puțin un `video_id`, iar toate trebuie să fie printre dovezile din dosar; altfel propoziția se respinge. Câmpul GraphQL `dossierSummary` afișează propozițiile una după alta.

### InteractionCandidate (LLM → graf)

```json
{
  "video_id": "7301234567890",
  "interactions": [
    {"name_or_handle": "alt.creator", "relation": "co_appearance", "evidence": "transcript: „azi am invitat-o pe Ana, hai să facem provocarea” (sec. 2)"},
    {"name_or_handle": "alt.creator2", "relation": "conflict", "evidence": "transcript: „am văzut ce a zis X despre mine și nu e ok” (sec. 15)"}
  ]
}
```

Graful acceptă un candidat doar dacă `name_or_handle` se potrivește cu un influencer analizat, după regulile de mai jos.

Clasificarea relației (`prompts/extragere-interactiuni.md`): codul găsește întâi candidații (mențiunile cu handle real din `tools/details`, cu `kind = mention`, și numele cunoscute din descriere și transcriere, după potrivirea identității de mai jos), apoi LLM-ul spune, pentru fiecare candidat, ce fel de relație arată clipul. Mențiunile cu `kind = reply` (răspuns la comentariul unei persoane private) nu devin candidați.

| `relation` | Când | Ce se salvează în `interactions` |
| --- | --- | --- |
| `co_appearance` | Persoana participă la clip: vorbește, e prezentată, colaborează cu creatorul | O interacțiune `co_appearance` |
| `mention` | Persoana e pomenită sau taguită pozitiv ori neutru (shout-out, mulțumire, recomandare), fără să participe | O interacțiune `mention` |
| `conflict` | Rivalitate: critică, reacție negativă, ceartă publică între cei doi | Nimic. Un clip de conflict nu contribuie la muchie |
| `neclar` | Din text nu se poate spune | O interacțiune `mention` doar dacă persoana e taguită cu `@` în descriere; altfel nimic |

Regulile:

1. Fiecare clasificare are `evidence`, un citat exact din descriere, transcriere sau comentarii. Fără citat, candidatul se ignoră.
2. La ezitare, modelul alege varianta mai slabă (`neclar` în loc de `conflict` sau `co_appearance`). A marca greșit un conflict între doi oameni reali e mai grav decât a-l rata.
3. Un clip de conflict nu șterge interacțiunile din alte clipuri: dacă doi influenceri apar împreună într-un clip și se critică în altul, muchia vine doar din primul.
4. Clasificarea descrie clipul, nu oamenii: „în clip, X critică un clip al lui Y”, nu „X și Y sunt rivali”.
5. Clipurile fără niciun nume cunoscut nu ajung la LLM, deci volumul e mic.
6. `co_appearance` și `mention` cântăresc la fel în muchie: ponderea depinde doar de data ultimei interacțiuni pozitive (`plan-graf-influenceri.md`, „Ponderea muchiilor”). Distincția rămâne doar pentru afișare.

### Potrivirea identității (metadate și LLM → graf)

Un nume (din `mentions`, dintr-un `@Nume` din descriere sau dintr-un `InteractionCandidate`) se leagă de un influencer doar prin potrivire exactă, după normalizare (fără diacritice, litere mici, spații comprimate). Fără potrivire aproximativă și fără recunoaștere facială.

| Metodă (`match_method`) | Se potrivește cu | Folosită automat |
| --- | --- | --- |
| `handle` | handle-ul contului | da |
| `display_name` | numele afișat (`channel` din metadate) | doar dacă are cel puțin 5 caractere și nu se potrivește și cu alt cont |
| `alias` | un alias confirmat de un om în `seeds-draft.csv` | da |

1. În descriere, căutarea merge invers: pentru fiecare influencer cunoscut se caută `@` urmat de handle, nume afișat sau alias, urmat de un caracter care nu e literă sau cifră. Așa se prind și numele afișate cu spații.
2. Un nume care se potrivește cu mai mulți influenceri nu se leagă de niciunul; se notează în `ingest_rejects` cu motivul `ambiguous_name`.
3. Auto-mențiunile (influencerul își pomenește propriul nume) se ignoră.
4. Numele care nu se potrivesc nu devin noduri. Ele intră în raportul de snowball: numele taguite de cel puțin 2 conturi analizate diferite, din care echipa alege ce conturi adaugă la descărcare (03).
5. Interacțiunile se pot regenera oricând din `videos`, de exemplu după ce un om confirmă un alias: se recalculează candidații, se clasifică doar candidații noi (cei deja clasificați își păstrează relația), apoi se recalculează muchiile.
6. Un `@Nume` din descriere sau un nume rostit nu creează singur o interacțiune: e doar un candidat pentru clasificarea relației de mai sus. Așa, un tag dintr-un clip de conflict nu ajunge în graf.

### ParsedBrief (LLM → scorare)

```json
{
  "campaign_name": "Lansare băutură energizantă iarnă",
  "brand": "BrandX",
  "audience": {"age_range": "18-24", "countries": ["RO"], "language": "ro"},
  "required": [
    {"criterion_id": "nisa_teme", "desired": "lifestyle, sport, gaming", "weight": 1.0},
    {"criterion_id": "ton_limbaj", "desired": "energic, umor, fără limbaj vulgar excesiv", "weight": 0.6}
  ],
  "excluded": [
    {"criterion_id": null, "condition": "alcool sau pariuri", "severity": 0.8, "hard": false},
    {"criterion_id": null, "condition": "promovează Red Bull sau Monster în ultimele 90 de zile", "severity": 1.0, "hard": true},
    {"criterion_id": "autenticitate", "condition": "anomalii de engagement", "severity": 0.6, "hard": false}
  ],
  "sensitivity": "mica",
  "lambda": 0.3
}
```

`sensitivity` este `mica` (λ = 0.3), `medie` (λ = 0.6) sau `mare` (λ = 0.9).

`parsed_by` (opțional) spune cine a făcut parsarea: `model`, `euristic` (regulile din cod, când modelul e oprit sau a eșuat) sau `om` (după `updateCampaignParsed`). Interfața arată un avertisment când e `euristic`.

Excluderile sunt scrise liber de brand (04). Cu `criterion_id: null`, condiția se caută în clipurile fiecărui influencer analizat, cu mecanismul din `14-cautare-clipuri.md`, iar rezultatul se păstrează în `condition_checks`. Singurul `criterion_id` permis în `excluded` este un criteriu calculat cu `is_risk = true` (azi doar `autenticitate`), pentru care se folosește scorul calculat. O condiție despre convingeri sau atribute personale se reformulează sau se refuză, ca în `14`.

În `packages/shared/src/schemas/brief.ts`, `criterion_id` din `excluded` acceptă `null`, iar `own_risk` din `ScoreResult.explanation` are `condition`.

### ScoreResult (scorare → API → UI)

```json
{
  "influencer_id": 12,
  "fit": 0.82,
  "risk": 0.10,
  "penalty": 0.47,
  "score": 0.63,
  "unverified": ["valori_asumate"],
  "explanation": {
    "fit_breakdown": [{"criterion_id": "nisa_teme", "match": 0.9, "weight": 1.0, "video_ids": ["7301..."]}],
    "own_risk": {"criterion_id": null, "condition": "alcool sau pariuri", "severity": 0.8, "confidence": 0.12, "video_ids": ["7299..."]},
    "penalties": [
      {"neighbor_id": 7, "w": 0.78, "neighbor_risk": 0.6, "delta": -0.10, "reason": "pariuri", "video_ids": ["7290...", "7295..."]}
    ],
    "text": "Potrivire mare pe nișă și ton. −0.10: colaborări repetate cu Y (3 clipuri), care promovează site-uri de pariuri."
  }
}
```

Toate cifrele sunt calculate în cod. Doar `text` e scris de LLM, din restul obiectului.

### ClipQueryPlan (LLM → căutare)

Primul pas al unei căutări în clipuri: întrebarea omului devine o întrebare despre conținut. Vezi `prompts/cautare-clipuri.md`.

```json
{
  "status": "reframed",
  "searched_as": "Ce subiecte politice apar în clipuri și ce spune creatorul despre ele?",
  "reason": "Întrebarea cerea o deducție despre convingerile politice ale persoanei."
}
```

`status` este `ok` (se caută întrebarea așa cum e), `reframed` (se caută varianta despre conținut din `searched_as`) sau `declined` (nu se caută; `reason` se afișează omului).

### ClipMatches (LLM → căutare, pe loturi de clipuri)

```json
{
  "matches": [
    {"video_id": "7301234567890", "quote": "„vorbim azi despre alegeri și despre ce au promis partidele” (sec. 12)", "evidence_type": "mentiune_explicita"}
  ]
}
```

Un clip intră în rezultat doar dacă are `quote`, iar `video_id` trebuie să fie unul dintre clipurile trimise. `evidence_type` folosește lista de la DossierDiff; din ea se calculează încrederea când căutarea servește unei excluderi din brief. Numărul de clipuri găsite și de clipuri căutate vine din cod.

### Adăugarea unui influencer (site → API)

Mutația `addInfluencer` pune un cont în coadă pentru descărcare și analiză:

1. `handle` se normalizează (fără `@`, litere mici). Dacă `(platform, handle)` există deja, rândul se refolosește (de exemplu un nod extern devine urmărit) și `created = false`.
2. Se setează `tracked = true`, `watch_brief`, `display_name` și `in_roster` din input.
3. Fiecare element din `questions` trece prin planul din `14` (`ClipQueryPlan`). Cele `ok` sau `reframed` devin `custom_criteria`; cele `declined` nu se salvează și se întorc în `declined`, cu motivul. Site-ul împarte brief-ul în întrebări și le arată omului înainte de trimitere.
4. Cât timp contul nu are clipuri procesate, `lastSearch` al criteriilor lui e `null`. Prima căutare rulează după procesare, ca la orice criteriu urmărit.
5. Contul apare imediat în graf, ca nod „în coadă” (`GraphNode.tracked = true`, `isAnalyzed = false`), fără scor; muchiile apar odată cu clipurile procesate.
6. Verificarea de fond (`Influencer.backgroundCheck`, `04`) are `status = PENDING` până la primele clipuri procesate. Apoi se face pe toate clipurile procesate și se reface după fiecare clip nou sau la `runBackgroundCheck`.

**DE LEGAT:** descărcarea (`tools/download`) citește azi `accounts.txt`; trebuie să preia și conturile cu `tracked = true`.

## API GraphQL

Un singur endpoint, `/graphql`, servit de Mercurius peste Fastify. Query-urile și mutațiile merg prin HTTP, subscriptions prin WebSocket pe aceeași cale. În afară de GraphQL, API-ul mai are `GET /health`, pentru verificarea serverului, și imaginile și clipurile, doar pentru citire:

| Rută | Ce întoarce |
| --- | --- |
| `/media/avatar/<handle>` | Poza de profil (JPEG) |
| `/media/cover/<videoId>` | Coperta clipului (JPEG) |
| `/media/frame/<videoId>/<detectionId>` | Cadrul în care detectorul a găsit ceva |
| `/media/video/<videoId>` | Clipul, cu `Range`. Cu `?h264=1`, o variantă H.264 de 480p, făcută la prima cerere, pentru browserele fără HEVC |

Câmpurile `coverUrl`, `videoUrl` și `frameUrl` sunt căi relative la adresa API-ului.

Convenții:

1. Câmpurile GraphQL sunt în camelCase. Baza de date rămâne în snake_case, iar resolverele fac maparea.
2. Câmpurile de tip `JSON` întorc obiectele exact cum sunt definite în secțiunea „JSON-urile dintre componente” de mai sus, în snake_case: `DossierEntry.value`, `ScoreResult.explanation`, `Campaign.parsed`, `Alert.details`, `Edge.breakdown`. Forma lor e validată cu zod, nu de GraphQL.
3. Relațiile (vecini, clipuri-dovadă, influencerul unei alerte) se încarcă prin loader-ele Mercurius, ca să evităm problema N+1.
4. Numărul de followeri e `Float`, pentru că `Int` din GraphQL are doar 32 de biți.

### Schema

```graphql
scalar DateTime
scalar JSON

enum Platform { TIKTOK INSTAGRAM YOUTUBE }
enum DossierStatus { ARE_INFORMATII FARA_INFORMATII }
enum CriterionSource { LLM COMPUTED }
enum InteractionType { CO_APPEARANCE DUET_STITCH MENTION SHARED_SOUND SHARED_BRAND }
enum Severity { MARE MEDIE INFORMATIV }
enum RunTrigger { SCHEDULE MANUAL_ALL MANUAL_ONE }
enum RunStatus { RUNNING DONE FAILED }
enum EvidenceType { RECLAMA_MARCATA MENTIUNE_EXPLICITA FRAME AMBIGUU }
enum CheckStatus { PENDING DONE }

type Criterion {
  id: ID!
  name: String!
  question: String!
  type: String!                 # text | scale | list | flags
  source: CriterionSource!
  defaultWeight: Float!
  isRisk: Boolean!
}

type Influencer {
  id: ID!
  handle: String!
  platform: Platform!
  displayName: String
  inRoster: Boolean!
  isAnalyzed: Boolean!
  tracked: Boolean!             # în lista conturilor descărcate și analizate; false = nod extern
  watchBrief: String            # ce urmărește echipa la acest influencer, scris la adăugare
  addedAt: DateTime!
  videoCount: Int!
  processedCount: Int!
  followers: Float
  metrics: InfluencerMetrics
  dossier: [DossierEntry!]!
  profile: [ProfileSentence!]!  # ProfileDescription din 05, propoziție cu propoziție
  dossierSummary: String        # propozițiile din profile, una după alta
  neighbors(minWeight: Float = 0.1): [Edge!]!
  videos(limit: Int = 30, offset: Int = 0, order: VideoOrder = RECENT, category: String): [Video!]!
                                # category: doar clipurile cu un semnal din categoria asta (fără cele doar informative)
  alerts(unread: Boolean): [Alert!]!
  score(campaignId: ID!): ScoreResult
  customCriteria: [CustomCriterion!]!   # criteriile urmărite pentru acest influencer (14)
  backgroundCheck: BackgroundCheck!     # verificarea de fond (04), independentă de campanii
  bio: String
  verified: Boolean!
  legalName: String             # doar completat de un om (setLegalName); niciodată dedus
  socialHandles: [SocialHandle!]!       # conturile de pe alte rețele, scrise de creator în bio
  flagCounts: [FlagCount!]!
  reviewedClips: Int!           # clipuri cu fișă, din videoCount
  flaggedClips: Int!            # clipuri cu cel puțin un semnal confirmat sau citat
  network(limit: Int = 30, campaignId: ID): CreatorNetwork!
}

type InfluencerMetrics {
  medianViews: Float
  engagementRate: Float
  growth: Float
  postsPerWeek: Float
  anomalyScore: Float
}

type Video {
  id: ID!
  url: String!
  postedAt: DateTime!
  caption: String
  soundTitle: String
  metrics: JSON!
  processed: Boolean!
  influencer: Influencer!
  durationSeconds: Float
  coverUrl: String
  videoUrl: String              # null la postările foto
  controversy: Float!           # 0–1, noisy-OR peste flags; ordonează clipurile de văzut întâi. Nu e risc și nu intră în scor
  flags: [ClipFlag!]!           # cele mai grele întâi
  transcript: [TranscriptLine!]!
  about: String                 # ce arată clipul, într-o propoziție (fișa clipului)
  reviewed: Boolean!            # clipul are fișă (citit integral); false = fără semnale nu înseamnă „curat”, ci „necitit încă”
  comments: [VideoComment!]!    # comentariile de top ale publicului, cele mai apreciate întâi; fără autori
  adLabel: Boolean!             # eticheta de reclamă pusă de TikTok
  brands: [ClipBrand!]!
}

# Pagina influencerului și pagina clipului: coperți, transcriere pe rânduri, semnale cu moment și dreptunghi, rețeaua de conturi.
# Fișierele (coperți, cadre, clipuri, poze de profil) se servesc prin HTTP, în afara GraphQL: câmpurile *Url sunt căi relative
# la adresa API-ului, de exemplu /media/cover/<id>. Poza de profil a unui cont urmărit e la /media/avatar/<handle>.
enum VideoOrder { RECENT CONTROVERSY }
enum FlagSource { VISUAL QUOTE WORD }           # detecție vizuală | temă cu citat din fișa clipului | potrivire de cuvinte în vorbire
enum FlagStatus { CONFIRMED QUOTED TO_CHECK }   # TO_CHECK = neverificat: se afișează „de verificat”, niciodată ca fapt
enum LinkKind { COLLABORATION MENTION SOUND }

type ClipFlag {
  id: ID!
  category: String!             # categoriile din 04 și temele din tools/process/PROMPT.md
  source: FlagSource!
  status: FlagStatus!
  start: Float                  # secunda din clip; null când dovada e în descriere sau în textul de pe clip
  end: Float
  timeEstimated: Boolean!       # secunda e estimată din poziția în segmentul de transcriere
  text: String!                 # citatul exact sau eticheta detecției
  summary: String               # ce arată clipul, într-o propoziție
  terms: [String!]!             # cuvintele găsite
  weight: Float!                # contribuția la Video.controversy; 0 = doar informativ (logo-uri, simboluri religioase)
  box: [Float!]                 # [x1, y1, x2, y2], relativ la cadru (0–1)
  boxApproximate: Boolean!
  frameUrl: String
}

type TranscriptMark {
  start: Int!                   # poziții în TranscriptLine.text
  end: Int!
  strong: Boolean!              # true = cuvântul găsit; false = propoziția citată
  flagId: ID!
}

type VideoComment {
  text: String!
  likes: Int                    # null dacă TikTok nu a dat numărul
}

type TranscriptLine {
  start: Float!
  end: Float!
  timeEstimated: Boolean!
  text: String!
  marks: [TranscriptMark!]!
}

type ClipBrand {
  name: String!
  promoted: Boolean!
  markedAd: Boolean!
  quote: String
}

type SocialHandle {
  network: String!              # instagram | youtube | twitch | facebook
  value: String!
  url: String                   # null când bio-ul dă doar un nume, nu un handle
}

type FlagCount {
  category: String!
  clips: Int!                   # clipuri cu semnal confirmat sau citat
  toCheck: Int!                 # clipuri doar cu potriviri neverificate
}

type NetworkNode {
  id: ID!                       # id-ul influencerului, sau „@handle” pentru un cont neurmărit
  handle: String!
  displayName: String
  monitored: Boolean!           # false = cont neurmărit de platformă, gri în graf
  followers: Float
}

type NetworkLink {
  source: ID!
  target: ID!
  kind: LinkKind!               # cea mai puternică legătură: colaborare > mențiune > sunet comun
  collaborations: Int!
  mentions: Int!
  sharedSounds: Int!
  weight: Float!                # plan-graf: 0.5^(zile / 60) de la ultimul clip
  lastAt: DateTime
  penalizing: Boolean!          # doar când network() primește campaignId
  videos: [Video!]!             # cele mai noi clipuri-dovadă
}

type CreatorNetwork {
  nodes: [NetworkNode!]!        # primul e influencerul însuși
  links: [NetworkLink!]!
  unmonitoredTotal: Int!        # câte conturi neurmărite menționează în total (lista e tăiată la limit)
}

type Evidence {
  video: Video!
  quote: String!
  item: String                  # elementul din listă (criteriile list); null la criteriile text
  evidenceType: EvidenceType    # null la criteriile calculate
}

type ProfileSentence {
  theme: String!                # vorbire | teme | formate | campanii | audienta | muzica_limba
  text: String!
  videos: [Video!]!
}

type DossierEntry {
  criterion: Criterion!
  status: DossierStatus!
  summary: String
  text: String!                 # textul randat, inclusiv „Nu sunt informații despre X.”
  value: JSON
  confidence: Float!
  evidence: [Evidence!]!
  updatedAt: DateTime!
}

type Interaction {
  type: InteractionType!
  source: String!               # metadata | llm
  ts: DateTime!
  evidenceText: String
  video: Video!
}

type Edge {
  source: Influencer!
  target: Influencer!
  weight: Float!
  affinity: Float!
  breakdown: JSON!
  penalizing(campaignId: ID!): Boolean!
  interactions: [Interaction!]!
}

type GraphNode {
  id: ID!
  handle: String!
  platform: Platform!
  inRoster: Boolean!
  isAnalyzed: Boolean!
  tracked: Boolean!             # true și isAnalyzed false: adăugat, în coadă pentru analiză
  followers: Float
  score: Float                  # doar când graph() primește campaignId
  risk: Float
  unreadAlerts: Int!
}

type GraphEdge {
  source: ID!
  target: ID!
  weight: Float!
  affinity: Float!
  penalizing: Boolean!          # false când graph() nu primește campaignId
}

type Graph {
  nodes: [GraphNode!]!
  edges: [GraphEdge!]!
}

type ScoreResult {
  influencer: Influencer!
  fit: Float!
  risk: Float!
  penalty: Float!
  score: Float!
  unverified: [String!]!
  explanation: JSON!            # ScoreResult.explanation din secțiunea JSON
}

type Team {
  members: [ScoreResult!]!
  internalEdges: [GraphEdge!]!
  objective: Float!
}

enum ClipSearchStatus { FOUND NOT_FOUND REFRAMED DECLINED }

type ClipMatch {
  video: Video!
  quote: String!
  evidenceType: EvidenceType!
}

type ClipSearch {
  id: ID!
  question: String!
  status: ClipSearchStatus!
  searchedAs: String!           # ce s-a căutat efectiv; diferă de question doar la REFRAMED
  answer: String!
  clipsSearched: Int!
  matches: [ClipMatch!]!        # cel mai recent clip primul
  createdAt: DateTime!
}

type BackgroundFlag {
  key: ID!                      # alcool, pariuri, ... (04, „Verificarea de fond”)
  label: String!
  question: String!             # întrebarea căutată în clipuri
}

type BackgroundItem {
  key: String!                  # cheia semnalului standard sau „brief:<id criteriu urmărit>”
  label: String!
  source: String!               # standard | brief
  search: ClipSearch            # null cât timp contul nu are clipuri procesate
  confidence: Float!            # noisy-OR din tipurile dovezilor, cu decay (05); 0 fără potriviri
}

type BackgroundCheck {
  status: CheckStatus!          # PENDING până la primele clipuri procesate
  checkedAt: DateTime
  clipsSearched: Int!
  summary: String               # 3–6 propoziții în limbaj natural, scrise de LLM din items; cifrele vin din cod
  items: [BackgroundItem!]!     # întâi cele găsite, apoi cele negăsite
}

type CustomCriterion {
  id: ID!
  question: String!
  createdAt: DateTime!
  lastSearch: ClipSearch        # reîmprospătat de monitorizare la fiecare clip nou
}

type Campaign {
  id: ID!
  name: String!
  brief: String!
  parsed: JSON!                 # ParsedBrief
  lambda: Float!
  active: Boolean!
  createdAt: DateTime!
  scores(limit: Int = 50): [ScoreResult!]!   # sortate descrescător după score
  team(k: Int = 4): Team
}

type MonitoringRun {
  id: ID!
  trigger: RunTrigger!
  status: RunStatus!
  startedAt: DateTime!
  finishedAt: DateTime
  accountsChecked: Int!
  newVideos: Int!
  alertsCreated: Int!
  reportMd: String
  errors: JSON!
}

type Alert {
  id: ID!
  run: MonitoringRun
  influencer: Influencer!
  campaign: Campaign
  type: String!                 # tipurile din 10-monitorizare.md
  severity: Severity!
  title: String!
  details: JSON!
  videos: [Video!]!
  createdAt: DateTime!
  readAt: DateTime
}

type ScoreChange {
  campaignId: ID!
  influencerId: ID!
  before: Float!
  after: Float!
}

type ProcessResult {
  dossierChanges: JSON!
  newInteractions: [Interaction!]!
  edgeChanges: JSON!
  scoreChanges: [ScoreChange!]!
}

type RunStarted { run: MonitoringRun!, accountsTotal: Int! }
type RunProgress { runId: ID!, accountsChecked: Int!, newVideos: Int! }
type AlertCreated { alert: Alert! }
type RunFinished { run: MonitoringRun! }

union MonitoringEvent = RunStarted | RunProgress | AlertCreated | ScoreChange | RunFinished

input AddInfluencerInput {
  platform: Platform!
  handle: String!               # fără @
  displayName: String
  inRoster: Boolean! = false
  watchBrief: String            # textul liber: ce să urmărim la acest influencer
  questions: [String!]! = []    # întrebările din brief; fiecare devine un criteriu urmărit (14)
}

type DeclinedQuestion {
  question: String!
  reason: String!
}

type AddInfluencerResult {
  influencer: Influencer!
  created: Boolean!             # false dacă exista deja, de exemplu ca nod extern
  trackedCriteria: [CustomCriterion!]!
  declined: [DeclinedQuestion!]!   # întrebările refuzate de plan (14), nesalvate
}

input CriterionInput {
  name: String!
  question: String!
  type: String!
  source: CriterionSource!
  defaultWeight: Float!
  isRisk: Boolean!
}

type Query {
  criteria: [Criterion!]!
  backgroundFlags: [BackgroundFlag!]!
  influencers(inRoster: Boolean): [Influencer!]!
  influencer(id: ID!): Influencer
  video(id: ID!): Video
  graph(minWeight: Float = 0.1, campaignId: ID): Graph!
  edge(source: ID!, target: ID!): Edge
  campaigns(active: Boolean): [Campaign!]!
  campaign(id: ID!): Campaign
  monitoringRuns(limit: Int = 10): [MonitoringRun!]!
  monitoringRun(id: ID!): MonitoringRun
  alerts(unread: Boolean, campaignId: ID, limit: Int = 50): [Alert!]!
}

type Mutation {
  addInfluencer(input: AddInfluencerInput!): AddInfluencerResult!   # pune contul în coadă pentru descărcare și analiză
  updateCriterion(id: ID!, input: CriterionInput!): Criterion!
  createCampaign(name: String!, brief: String!): Campaign!      # parsează brief-ul cu LLM
  updateCampaignParsed(id: ID!, parsed: JSON!): Campaign!       # corectura omului, validată cu zod
  setCampaignActive(id: ID!, active: Boolean!): Campaign!
  scoreCampaign(id: ID!): [ScoreResult!]!
  processVideo(id: ID!): ProcessResult!
  refreshInfluencer(id: ID!): MonitoringRun!                    # rulează în fundal, progresul vine pe subscription
  runMonitoring: MonitoringRun!                                 # toate conturile, în fundal
  markAlertRead(id: ID!): Alert!
  searchClips(influencerId: ID!, question: String!): ClipSearch!                # căutare ad-hoc în clipurile unui influencer
  addCustomCriterion(influencerId: ID!, question: String!): CustomCriterion!   # salvează întrebarea și rulează prima căutare
  removeCustomCriterion(id: ID!): Boolean!
  setLegalName(influencerId: ID!, legalName: String): Influencer!               # numele legal, confirmat de un om; null îl șterge
  runBackgroundCheck(influencerId: ID!): BackgroundCheck!                       # reface verificarea de fond pe toate clipurile procesate
}

type Subscription {
  monitoringEvents: MonitoringEvent!
}
```

### Operațiile principale ale site-ului

Pagina cu graful și campania:

```graphql
query GraphPage($campaignId: ID) {
  graph(minWeight: 0.1, campaignId: $campaignId) {
    nodes { id handle platform inRoster isAnalyzed followers score risk unreadAlerts }
    edges { source target weight affinity penalizing }
  }
  campaigns(active: true) { id name }
}
```

Dosarul unui influencer:

```graphql
query InfluencerPage($id: ID!, $campaignId: ID!) {
  influencer(id: $id) {
    id handle displayName platform followers
    metrics { medianViews engagementRate growth postsPerWeek anomalyScore }
    dossierSummary
    dossier {
      criterion { id name isRisk }
      status text confidence
      evidence { quote video { id url postedAt } }
    }
    score(campaignId: $campaignId) { fit risk penalty score unverified explanation }
    neighbors { target { id handle } weight }
  }
}
```

Panoul „Activitate”:

```graphql
subscription Activity {
  monitoringEvents {
    __typename
    ... on RunStarted { run { id trigger } accountsTotal }
    ... on RunProgress { runId accountsChecked newVideos }
    ... on AlertCreated { alert { id type severity title influencer { id handle } videos { url } } }
    ... on ScoreChange { campaignId influencerId before after }
    ... on RunFinished { run { id status newVideos alertsCreated } }
  }
}
```
