# Propunere: news în `doc/02-contracte-api-si-date.md`

**Status: propunere, nu decizie.** Conform `doc/07-plan-echipa.md` ("Un contract din 02 se
schimbă doar după ce anunți pe grup"), nimic din acest fișier nu intră în `doc/02` până nu
e discutat. Fișierul stă aici tocmai ca `doc/` să rămână neatins.

## Problema

`doc/` v1 nu are nicio componentă de news. Verificat: 11 tabele în `02`, niciuna pentru
articole; toate cele 13 criterii din `04-criterii.md` se derivă din conținutul clipurilor;
zero potriviri pentru `news|presă|știri|articol|rss` în tot folderul `doc/`; cele patru
roluri din `07` sunt Date (ingestie video + monitorizare), AI, Graf, Frontend.

Modulul `news-ingestion/` scrie deci fișiere pe care nimic din arhitectura Postgres +
GraphQL nu citește. Propunerea de mai jos e minimul necesar ca news să devină o sursă de
dovezi de primă clasă, fără să schimbe niciun contract existent.

## Principiul de integrare

Un articol de presă este **o dovadă pentru un criteriu**, exact ca un clip. Diferența e că
sursa nu e contul creatorului, ci un outlet cu un nivel de încredere.

Asta respectă principiile din `01-arhitectura.md`:

- *"Cifrele vin din cod"* — clusterizarea, ponderile de tier și offset-urile de mențiune se
  calculează în modul, nu de LLM.
- *"Fiecare etapă scrie pe disc rezultatul"* — `data/articles/`, `data/raw/` sunt exact asta.
- *"Nu sunt informații despre X"* — un articol fără mențiune nu se stochează deloc.

## 1. Tabele noi

Niciun tabel existent nu se modifică structural, cu excepția punctului 2.

```sql
-- Un cluster = UN eveniment de presă. 40 de outlet-uri care reia un comunicat
-- sunt un singur rând aici si 40 in news_articles.
CREATE TABLE news_clusters (
  id              TEXT PRIMARY KEY,          -- ex: syn-122435cc
  canonical_id    TEXT,                      -- news_articles.id reprezentativ
  first_seen_at   TIMESTAMPTZ NOT NULL,
  article_count   INT NOT NULL DEFAULT 1,
  max_tier        INT NOT NULL               -- cel mai de încredere tier din cluster
);

CREATE TABLE news_sources (
  id       TEXT PRIMARY KEY,                 -- ex: digi24
  name     TEXT NOT NULL,
  domains  TEXT[] NOT NULL,
  tier     INT NOT NULL,                     -- 1 | 2 | 3, pondere de încredere
  lang     TEXT NOT NULL,
  country  TEXT NOT NULL,
  enabled  BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE news_articles (
  id             TEXT PRIMARY KEY,           -- sha256(canonical_url)
  cluster_id     TEXT REFERENCES news_clusters(id),
  is_canonical   BOOLEAN NOT NULL DEFAULT false,
  source_id      TEXT REFERENCES news_sources(id),
  canonical_url  TEXT NOT NULL UNIQUE,
  title          TEXT NOT NULL,
  dek            TEXT,
  excerpt        TEXT NOT NULL,
  body_text      TEXT NOT NULL,              -- pentru analiză, NU pentru afișare
  authors        TEXT[] DEFAULT '{}',
  published_at   TIMESTAMPTZ NOT NULL,       -- UTC, axa de timp pentru trend-uri
  modified_at    TIMESTAMPTZ,
  ingested_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  lang           TEXT NOT NULL,
  simhash        TEXT NOT NULL,
  images         JSONB NOT NULL DEFAULT '[]', -- [{media_id, role, path, width, height, alt, credit}]
  -- Despre CINE e articolul, nu doar pe cine menționează. Vezi secțiunea 6.
  is_primary_subject BOOLEAN NOT NULL,         -- cel puțin o mențiune a trecut poarta
  top_prominence     REAL NOT NULL,            -- 0..1, pentru sortare
  quality        JSONB NOT NULL,              -- {extraction_confidence, word_count, is_paywalled, is_opinion}
  provenance     JSONB NOT NULL,              -- {adapter, http_status, raw_path, run_id, fetched_at}
  ingest_status  TEXT NOT NULL                -- ok | partial | extract_failed
);

CREATE INDEX news_articles_published ON news_articles(published_at DESC);
CREATE INDEX news_articles_cluster   ON news_articles(cluster_id);

-- Legătura cu influencers, CU OFFSET-URI. Asta e tot rostul tabelului:
-- riscul se scorează pe propoziția din jurul numelui, nu pe articol întreg.
CREATE TABLE news_mentions (
  article_id    TEXT REFERENCES news_articles(id),
  influencer_id INT  REFERENCES influencers(id),
  surface       TEXT NOT NULL,               -- aliasul exact cum apare în text
  offsets       JSONB NOT NULL,              -- [[start,end], ...] în body_text
  count         INT NOT NULL,
  in_headline   BOOLEAN NOT NULL,
  first_offset_ratio REAL NOT NULL,           -- 0..1, unde cade prima mențiune
  prominence         REAL NOT NULL,           -- 0..1, centralitate, pentru RANKING
  is_primary         BOOLEAN NOT NULL,        -- POARTA: articolul e despre el?
  PRIMARY KEY (article_id, influencer_id, surface)
);

CREATE INDEX news_articles_subject ON news_articles(is_primary_subject)
  WHERE is_primary_subject;

-- Ce a fost respins si de ce. "Surse de încredere" = filtru + grămadă auditabilă.
CREATE TABLE news_quarantine (
  url            TEXT PRIMARY KEY,
  domain         TEXT NOT NULL,
  reason         TEXT NOT NULL,              -- domain_not_allowlisted | source_disabled | robots_disallowed
  discovered_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  run_id         TEXT NOT NULL
);
```

## 2. O singură modificare la un contract existent

`dossier_entries.evidence` e documentat acum ca `[{video_id, quote, posted_at}]` — nu are
formă pentru un articol. Propun un câmp discriminat, compatibil înapoi:

```jsonc
// dossier_entries.evidence
[
  {"kind": "video", "video_id": "7301234567890", "quote": "...", "posted_at": "..."},
  {"kind": "news",  "article_id": "661ef9fc...", "cluster_id": "syn-122435cc",
   "source_id": "digi24", "tier": 1, "quote": "...", "published_at": "..."}
]
```

Intrările existente fără `kind` se citesc implicit ca `"video"`, deci nimic nu se strică.
Regula din `05-dosar-influencer.md` — merger-ul respinge orice update fără `quote` — se
aplică identic: `quote` pentru news e fragmentul din jurul offset-ului de mențiune.

## 3. Criterii

Propun **un criteriu nou**, nu mai multe, ca să nu umflăm `04-criterii.md`:

| ID | Nume | Sursă | Tip | Risc |
| --- | --- | --- | --- | --- |
| `presa_externa` | Acoperire în presă | llm | flags | da |

`value` în forma `flags`: `{"flags": {"controversa": 2, "proces": 1}}`.

**Nu** propun criterii care deduc atribute personale (respectă decizia din `decizii.md`).
Sentimentul pe articol există (din 2026-12-12), dar **nu ca criteriu de risc**: e în
`data/analysis/article_signals.jsonl`, separat de articol, cu cuvintele găsite ca dovadă, și
servește la sortare și la ales ce citește un om primul.

## 4. Alertă nouă pentru monitorizare (`10-monitorizare.md`)

| Tip | Condiție | Severitate |
| --- | --- | --- |
| `presa_negativa` | Un cluster nou cu `max_tier = 1` și flag de risc pe `presa_externa` | mare |

Pe cluster, nu pe articol — altfel un comunicat reluat de 40 de outlet-uri generează 40 de
alerte pentru același eveniment.

## 5. GraphQL

```graphql
type NewsArticle {
  id: ID!
  clusterId: ID!
  isCanonical: Boolean!
  source: NewsSource!
  canonicalUrl: String!
  title: String!
  excerpt: String!          # NU body_text - vezi nota de afișare
  publishedAt: DateTime!
  lang: String!
  quality: JSON!
  images: JSON!
}

type NewsSource { id: ID!, name: String!, tier: Int!, lang: String!, country: String! }

type NewsCluster {
  id: ID!
  canonical: NewsArticle!
  articles: [NewsArticle!]!   # copiile sindicalizate
  articleCount: Int!
  maxTier: Int!
  firstSeenAt: DateTime!
}

extend type Influencer {
  newsClusters(limit: Int = 20, since: DateTime): [NewsCluster!]!
}
```

Expus pe **clustere**, nu pe articole: UI-ul arată un eveniment cu "+N outlet-uri", nu 40 de
carduri identice. Relațiile merg prin loader-e Mercurius, ca în convenția 3 din `02`.

## 6. Poarta de relevanță — cea mai importantă secțiune

La primul backfill real pe cele 4 conturi, pipeline-ul a stocat articole
autentice **și** un morman de falsuri pozitive:

- ~12 articole "Gala MEDIAFAX 35" au matchuit `selly`, pentru că apare într-o
  listă de invitați;
- 3 articole despre dosarul penal al lui Nuțu Cămătaru au matchuit
  `tzanca-uraganu`, pe câte o singură mențiune în treacăt.

Pentru un instrument care semnalează risc reputațional pe oameni cu nume și
prenume, asta nu e o problemă de curățenie. **Un dosar penal care doar
pomenește un artist nu trebuie să ajungă niciodată să se citească drept
dosarul lui.** Dacă CAZIER-ul agregă fără poarta asta, scorul lui Tzancă
conține procesul altcuiva.

Soluția e `is_primary`, o regulă explicită în două clauze — nu un prag pe un
scor continuu, pentru că decide atribuirea unui dosar către o persoană
identificabilă și cineva trebuie să poată s-o citească și să fie de acord:

1. numit în titlu sau în lead → e articolul lui, **sau**
2. prima mențiune în primele 15% din text **și** menționat de mai multe ori →
   tot al lui (pentru titluri care numesc un eveniment, nu o persoană).

Orice altceva e mențiune în treacăt. Măsurat pe prima trecere: **5 clustere
subiect** vs **13 în treacăt**, cu o marjă confortabilă (cel mai slab subiect
`p=0.321`, cea mai puternică mențiune în treacăt `p=0.133`).

**Nu se aruncă nimic.** O mențiune în treacăt poate conta în sine — un label
chiar vrea să știe că artistul lui e pomenit într-un articol despre crimă
organizată. Dar cele două cazuri sunt *etichetate diferit*, iar consumatorii
filtrează pe `is_primary_subject` implicit.

**Ce vă cer concret:** când agregați în CAZIER, porniți de la
`WHERE is_primary_subject`. Mențiunile în treacăt rămân disponibile, dar ca
semnal separat, cu pondere proprie — nu amestecate în același scor.

---

## 7. Două reguli de produs

1. **Numără clustere, nu rânduri.** Dacă scorarea numără `news_articles`, orice comunicat
   reluat umflă riscul cu un ordin de mărime. `is_canonical` + `cluster_id` există exact
   pentru asta.
2. **Stocăm textul integral, afișăm doar excerpt.** `body_text` e pentru analiză. UI-ul arată
   titlu, excerpt, imagine și link extern. Decizia costă zero acum și e neplăcut de retrofitat.

## 8. Ce nu propun

- Fără recunoaștere facială în imagini (respectă `decizii.md`).
- Fără scor de risc calculat în modulul de news — noi producem dovezi cu proveniență,
  judecata rămâne în Data Processing.
- Sentimentul pe articol (TF-IDF + listă de cuvinte, local) nu semnalează pe nimeni: e un
  câmp de sortare cu cuvintele găsite ca dovadă. Flag-urile rămân cu citat și URL, ca să existe
  mereu un răspuns la "de ce e semnalat artistul ăsta".

## Întrebări pentru grup

1. Intră news în v1 sau după freeze-ul de la ora 21?
2. Cine deține `presa_externa` — rolul AI (e un criteriu llm) sau Date?
3. Postgres acum, sau fișierele locale rămân sursa până după demo? Modulul merge deja pe
   fișiere; migrarea e un script de import, nu o rescriere.
