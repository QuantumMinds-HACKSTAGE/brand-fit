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
  aliases       TEXT[] DEFAULT '{}',        -- nume rostite, alte handle-uri
  UNIQUE (platform, handle)
);

CREATE TABLE videos (
  id             TEXT PRIMARY KEY,          -- id-ul platformei
  influencer_id  INT REFERENCES influencers(id),
  platform       TEXT NOT NULL,
  url            TEXT NOT NULL,
  posted_at      TIMESTAMPTZ NOT NULL,
  caption        TEXT,
  hashtags       TEXT[] DEFAULT '{}',
  mentions       TEXT[] DEFAULT '{}',       -- handle-uri fără @
  sound_id       TEXT,
  sound_title    TEXT,
  collab_handles TEXT[] DEFAULT '{}',
  duet_of        TEXT,                      -- handle sau null
  stitch_of      TEXT,
  metrics        JSONB NOT NULL,            -- {views, likes, comments, shares}
  transcript     TEXT,
  top_comments   JSONB DEFAULT '[]',        -- [{text, likes}]
  processed_at   TIMESTAMPTZ                -- null = neprocesat (rezervat pentru demo live)
);

CREATE TABLE criteria (
  id             TEXT PRIMARY KEY,          -- ex: brand_safety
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
  evidence           JSONB NOT NULL DEFAULT '[]',  -- [{video_id, quote, posted_at}]
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (influencer_id, criterion_id)
);

CREATE TABLE interactions (
  id             SERIAL PRIMARY KEY,
  video_id       TEXT REFERENCES videos(id),
  src_id         INT REFERENCES influencers(id),
  dst_id         INT REFERENCES influencers(id),
  type           TEXT NOT NULL,             -- co_appearance | duet_stitch | mention | shared_sound | shared_brand
  source         TEXT NOT NULL,             -- metadata | llm
  ts             TIMESTAMPTZ NOT NULL,
  evidence_text  TEXT
);

CREATE TABLE edges (
  src_id     INT REFERENCES influencers(id),
  dst_id     INT REFERENCES influencers(id),  -- src_id < dst_id, muchie neorientată
  weight     REAL NOT NULL,                   -- apropiere, 0–1
  affinity   REAL NOT NULL DEFAULT 0,         -- sunet și brand comun, doar afișare
  breakdown  JSONB NOT NULL,                  -- {co_appearance: n, mention: n, ...}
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
  matches             JSONB NOT NULL DEFAULT '[]',  -- [{video_id, quote}]
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

## JSON-urile dintre componente

### VideoPackage (Ingestie → Dosar și Graf)

Salvat în `data/packages/{video_id}.json`.

```json
{
  "video_id": "7301234567890",
  "platform": "tiktok",
  "influencer_handle": "exemplu.creator",
  "url": "https://www.tiktok.com/@exemplu.creator/video/7301234567890",
  "posted_at": "2026-11-28T18:42:00Z",
  "caption": "text caption",
  "hashtags": ["fyp"],
  "mentions": ["alt.creator"],
  "collab_handles": [],
  "duet_of": null,
  "stitch_of": null,
  "sound": {"id": "123", "title": "Titlu piesă", "author": "Artist"},
  "metrics": {"views": 120000, "likes": 9800, "comments": 310, "shares": 120},
  "transcript": {"language": "ro", "text": "transcript complet", "segments": [{"start": 0.0, "end": 3.2, "text": "..."}]},
  "frames": ["data/media/7301234567890/frames/01.jpg"],
  "top_comments": [{"text": "comentariu", "likes": 52}]
}
```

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

`category` este unul dintre flag-urile `brand_safety` din `04-criterii.md`, sau `logo_brand`. `logo_brand` nu e un flag de risc: marchează un logo sau un produs de marcă vizibil în cadru; la etichetare, `label` primește numele mărcii. Servește criteriului `colaborari_comerciale` (ce mărci apar la un influencer, inclusiv concurenți ai brandului din brief). Pentru `logo_brand`, detecția poate avea și câmpul opțional `text`, cu textul citit din cadru. `frame` este relativ la `/srv/brandfit/`. `status` este `candidate` (găsit de model, neverificat), `confirmed` sau `rejected` (după etichetare). La etichetare se completează `label` (ce se vede, pe scurt, de exemplu „deget mijlociu”), `description` (o propoziție) și `labeled_by`.

Reguli:

1. Doar detecțiile `confirmed` pot ajunge dovadă într-un `DossierDiff`. Un `candidate` nu se afișează ca semnal.
2. Un fișier cu `detections` gol înseamnă „scanat, nimic găsit”. Un fișier lipsă înseamnă „nescanat”.
3. Detectorul caută obiecte, gesturi și simboluri în cadru. Nu identifică persoane și nu deduce atribute personale. `simbol_religios` spune că simbolul apare în clip, nu spune nimic despre om.

### DossierDiff (LLM → merger)

```json
{
  "video_id": "7301234567890",
  "updates": [
    {
      "criterion_id": "brand_safety",
      "action": "add",
      "value": {"flags": ["alcool"]},
      "summary": "Apare consumând bere într-un skit la petrecere.",
      "quote": "fragment din transcript sau descrierea frame-ului"
    }
  ]
}
```

`action` este `add` (informație nouă), `reinforce` (confirmă ce există) sau `contradict` (contrazice o informație existentă). Un criteriu care nu apare în `updates` rămâne neschimbat. Merger-ul respinge orice update fără `quote`.

### InteractionCandidate (LLM → graf)

```json
{
  "video_id": "7301234567890",
  "interactions": [
    {"name_or_handle": "alt.creator", "type": "co_appearance", "evidence": "îl prezintă pe nume la secunda 4 și apare în cadru"}
  ]
}
```

Graful acceptă un candidat doar dacă `name_or_handle` se potrivește cu `handle` sau `aliases` ale unui influencer.

### ParsedBrief (LLM → scorare)

```json
{
  "campaign_name": "Lansare băutură energizantă iarnă",
  "brand": "BrandX",
  "audience": {"age_range": "16-24", "countries": ["RO"], "language": "ro"},
  "required": [
    {"criterion_id": "nisa_teme", "desired": "lifestyle, sport, gaming", "weight": 1.0},
    {"criterion_id": "ton_limbaj", "desired": "energic, umor, fără limbaj vulgar excesiv", "weight": 0.6}
  ],
  "excluded": [
    {"criterion_id": "brand_safety", "condition": "alcool sau pariuri", "severity": 0.8, "hard": false},
    {"criterion_id": "colaborari_comerciale", "condition": "promovează Red Bull sau Monster în ultimele 90 de zile", "severity": 1.0, "hard": true}
  ],
  "sensitivity": "mica",
  "lambda": 0.3
}
```

`sensitivity` este `mica` (λ = 0.3), `medie` (λ = 0.6) sau `mare` (λ = 0.9).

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
    "own_risk": {"criterion_id": "brand_safety", "severity": 0.8, "confidence": 0.12, "video_ids": ["7299..."]},
    "penalties": [
      {"neighbor_id": 7, "w": 0.78, "neighbor_risk": 0.6, "delta": -0.10, "reason": "brand_safety: pariuri", "video_ids": ["7290...", "7295..."]}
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
    {"video_id": "7301234567890", "quote": "„vorbim azi despre alegeri și despre ce au promis partidele” (sec. 12)"}
  ]
}
```

Un clip intră în rezultat doar dacă are `quote`, iar `video_id` trebuie să fie unul dintre clipurile trimise. Numărul de clipuri găsite și de clipuri căutate vine din cod.

## API GraphQL

Un singur endpoint, `/graphql`, servit de Mercurius peste Fastify. Query-urile și mutațiile merg prin HTTP, subscriptions prin WebSocket pe aceeași cale. În afară de GraphQL, API-ul mai are doar `GET /health`, pentru verificarea serverului.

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
  followers: Float
  metrics: InfluencerMetrics
  dossier: [DossierEntry!]!
  dossierSummary: String        # paragraful de sinteză din 05
  neighbors(minWeight: Float = 0.1): [Edge!]!
  videos(limit: Int = 30): [Video!]!
  alerts(unread: Boolean): [Alert!]!
  score(campaignId: ID!): ScoreResult
  customCriteria: [CustomCriterion!]!   # criteriile urmărite pentru acest influencer (14)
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
}

type Evidence {
  video: Video!
  quote: String!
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
  influencers(inRoster: Boolean): [Influencer!]!
  influencer(id: ID!): Influencer
  graph(minWeight: Float = 0.1, campaignId: ID): Graph!
  edge(source: ID!, target: ID!): Edge
  campaigns(active: Boolean): [Campaign!]!
  campaign(id: ID!): Campaign
  monitoringRuns(limit: Int = 10): [MonitoringRun!]!
  monitoringRun(id: ID!): MonitoringRun
  alerts(unread: Boolean, campaignId: ID, limit: Int = 50): [Alert!]!
}

type Mutation {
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
