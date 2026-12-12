-- Baza brandfit pe computebox: profiluri, clipuri, istoricul cifrelor și comentarii TikTok.
-- Aplicare (o dată, și după orice schimbare): ssh root@195.201.29.65 psql -d brandfit -f - < tools/stats/schema.sql
-- Se poate rula de mai multe ori: nu șterge nimic.
--
-- Tabelele influencers, videos, monitoring_runs și influencer_snapshots sunt cele din
-- doc/02-contracte-api-si-date.md. Adăugiri față de 02, de trecut acolo:
--   influencers.bio, influencers.verified; videos.duration_s, videos.sound_author,
--   videos.comments_total, videos.comments_fetched_at, videos.metrics.saves;
--   influencer_snapshots.following; tabelul video_snapshots; view-ul video_latest;
--   funcțiile ingest_stats și ingest_comments, prin care scriu tools/stats/bulk.py și update.py.

CREATE TABLE IF NOT EXISTS influencers (
  id            SERIAL PRIMARY KEY,
  handle        TEXT NOT NULL,
  platform      TEXT NOT NULL,              -- tiktok | instagram | youtube
  display_name  TEXT,
  bio           TEXT,
  verified      BOOLEAN,
  in_roster     BOOLEAN NOT NULL DEFAULT false,
  is_analyzed   BOOLEAN NOT NULL DEFAULT false,
  followers     BIGINT,                     -- ultima valoare; istoricul e în influencer_snapshots
  aliases       TEXT[] DEFAULT '{}',
  UNIQUE (platform, handle)
);

CREATE TABLE IF NOT EXISTS videos (
  id                  TEXT PRIMARY KEY,     -- id-ul platformei
  influencer_id       INT REFERENCES influencers(id),
  platform            TEXT NOT NULL,
  url                 TEXT NOT NULL,
  posted_at           TIMESTAMPTZ NOT NULL,
  duration_s          REAL,
  caption             TEXT,
  hashtags            TEXT[] DEFAULT '{}',
  mentions            TEXT[] DEFAULT '{}',
  sound_id            TEXT,
  sound_title         TEXT,
  sound_author        TEXT,
  collab_handles      TEXT[] DEFAULT '{}',
  duet_of             TEXT,
  stitch_of           TEXT,
  metrics             JSONB NOT NULL,       -- ultima valoare: {views, likes, comments, shares, saves}
  transcript          TEXT,
  top_comments        JSONB DEFAULT '[]',   -- [{text, likes, replies, posted_at, language}], fără nume de utilizator
  comments_total      INT,                  -- câte comentarii raporta TikTok când le-am luat
  comments_fetched_at TIMESTAMPTZ,          -- null = comentariile nu au fost luate încă
  processed_at        TIMESTAMPTZ
);

-- Urmărirea postărilor dispărute (adăugat de David, 2026-12-12). O postare care lipsește din listarea
-- contului primește missing_since; dacă lipsește și la o măsurare cu cel puțin 50 de minute mai târziu,
-- primește deleted_at (ștearsă sau făcută privată). Dacă reapare, ambele se golesc. Rândul și istoricul
-- ei din video_snapshots se păstrează.
ALTER TABLE videos ADD COLUMN IF NOT EXISTS last_seen_at  TIMESTAMPTZ;
ALTER TABLE videos ADD COLUMN IF NOT EXISTS missing_since TIMESTAMPTZ;
ALTER TABLE videos ADD COLUMN IF NOT EXISTS deleted_at    TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS monitoring_runs (
  id               SERIAL PRIMARY KEY,
  trigger          TEXT NOT NULL,           -- schedule | manual_all | manual_one
  status           TEXT NOT NULL,           -- running | done | failed
  started_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at      TIMESTAMPTZ,
  accounts_checked INT NOT NULL DEFAULT 0,
  new_videos       INT NOT NULL DEFAULT 0,
  alerts_created   INT NOT NULL DEFAULT 0,
  report_md        TEXT,
  errors           JSONB NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS influencer_snapshots (
  influencer_id INT REFERENCES influencers(id),
  run_id        INT REFERENCES monitoring_runs(id),
  taken_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  followers     BIGINT,
  following     BIGINT,
  total_likes   BIGINT,
  video_count   INT,
  PRIMARY KEY (influencer_id, taken_at)
);

-- Cifrele fiecărui clip la fiecare măsurare, pentru creșterea în timp.
-- TikTok publică vizionările rotunjite la sute (văzut pe clipuri de 43.700–239.100); restul sunt exacte.
CREATE TABLE IF NOT EXISTS video_snapshots (
  video_id  TEXT REFERENCES videos(id),
  run_id    INT REFERENCES monitoring_runs(id),
  taken_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  views     BIGINT,
  likes     BIGINT,
  comments  BIGINT,
  shares    BIGINT,
  saves     BIGINT,
  PRIMARY KEY (video_id, taken_at)
);

-- Ultima măsurare a fiecărui clip, cu engagement rate = (like + comentarii + share) / vizionări (doc/05).
CREATE OR REPLACE VIEW video_latest AS
SELECT DISTINCT ON (s.video_id)
  i.handle, v.id AS video_id, v.url, v.posted_at, v.duration_s, v.caption,
  s.taken_at, s.views, s.likes, s.comments, s.shares, s.saves,
  round((s.likes + s.comments + s.shares)::numeric / NULLIF(s.views, 0), 4) AS engagement_rate
FROM video_snapshots s
JOIN videos v ON v.id = s.video_id
JOIN influencers i ON i.id = v.influencer_id
ORDER BY s.video_id, s.taken_at DESC;

-- Un cont măsurat: {handle, taken_at, profile: {...}, posts: [{id, posted_at, ..., views, likes, ...}]}.
-- Actualizează contul și clipurile și adaugă câte o măsurare. Întoarce numărul de clipuri.
CREATE OR REPLACE FUNCTION ingest_stats(p jsonb) RETURNS int LANGUAGE plpgsql AS $$
DECLARE
  inf int;
  t   timestamptz := (p->>'taken_at')::timestamptz;
  pr  jsonb := p->'profile';
BEGIN
  INSERT INTO influencers (handle, platform, display_name, bio, verified, followers, is_analyzed)
  VALUES (p->>'handle', 'tiktok', pr->>'display_name', pr->>'bio', (pr->>'verified')::boolean,
          (pr->>'followers')::bigint, true)
  ON CONFLICT (platform, handle) DO UPDATE
    SET display_name = EXCLUDED.display_name, bio = EXCLUDED.bio, verified = EXCLUDED.verified,
        followers = EXCLUDED.followers, is_analyzed = true
  RETURNING id INTO inf;

  INSERT INTO influencer_snapshots (influencer_id, taken_at, followers, following, total_likes, video_count)
  VALUES (inf, t, (pr->>'followers')::bigint, (pr->>'following')::bigint, (pr->>'total_likes')::bigint,
          (pr->>'video_count')::int)
  ON CONFLICT DO NOTHING;

  INSERT INTO videos (id, influencer_id, platform, url, posted_at, duration_s, caption, hashtags, mentions,
                      sound_title, sound_author, metrics)
  SELECT x->>'id', inf, 'tiktok', 'https://www.tiktok.com/@' || (p->>'handle') || '/video/' || (x->>'id'),
         (x->>'posted_at')::timestamptz, (x->>'duration_s')::real, x->>'description',
         ARRAY(SELECT jsonb_array_elements_text(x->'hashtags')),
         ARRAY(SELECT jsonb_array_elements_text(x->'mentions')),
         x->'sound'->>'title', x->'sound'->>'author',
         jsonb_build_object('views', x->'views', 'likes', x->'likes', 'comments', x->'comments',
                            'shares', x->'shares', 'saves', x->'saves')
  FROM jsonb_array_elements(p->'posts') x
  ON CONFLICT (id) DO UPDATE
    SET caption = EXCLUDED.caption, hashtags = EXCLUDED.hashtags, mentions = EXCLUDED.mentions,
        duration_s = EXCLUDED.duration_s, sound_title = EXCLUDED.sound_title,
        sound_author = EXCLUDED.sound_author, metrics = EXCLUDED.metrics;

  INSERT INTO video_snapshots (video_id, taken_at, views, likes, comments, shares, saves)
  SELECT x->>'id', t, (x->>'views')::bigint, (x->>'likes')::bigint, (x->>'comments')::bigint,
         (x->>'shares')::bigint, (x->>'saves')::bigint
  FROM jsonb_array_elements(p->'posts') x
  ON CONFLICT DO NOTHING;

  -- Postări dispărute. Doar când listarea a adus ceva (o listare goală e mai probabil o eroare) și
  -- doar în fereastra listată (`since`), cu o oră de margine la capătul vechi.
  IF p ? 'since' AND jsonb_array_length(p->'posts') > 0 THEN
    UPDATE videos SET last_seen_at = t, missing_since = NULL, deleted_at = NULL
     WHERE id IN (SELECT x->>'id' FROM jsonb_array_elements(p->'posts') x);
    UPDATE videos
       SET deleted_at = CASE WHEN missing_since IS NOT NULL AND t - missing_since >= interval '50 minutes'
                             THEN t END,
           missing_since = COALESCE(missing_since, t)
     WHERE influencer_id = inf AND deleted_at IS NULL
       AND posted_at >= (p->>'since')::timestamptz + interval '1 hour'
       AND id NOT IN (SELECT x->>'id' FROM jsonb_array_elements(p->'posts') x);
  END IF;

  RETURN jsonb_array_length(p->'posts');
END $$;

-- Comentariile mai multor clipuri: [{video_id, taken_at, total, comments: [...]}]. Întoarce câte clipuri.
CREATE OR REPLACE FUNCTION ingest_comments(p jsonb) RETURNS int LANGUAGE sql AS $$
  WITH u AS (
    UPDATE videos v
       SET top_comments = x->'comments', comments_total = (x->>'total')::int,
           comments_fetched_at = (x->>'taken_at')::timestamptz
      FROM jsonb_array_elements(p) x
     WHERE v.id = x->>'video_id'
    RETURNING 1)
  SELECT count(*)::int FROM u
$$;
