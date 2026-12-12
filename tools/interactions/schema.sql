-- Mentions and collaborations between tracked influencers (doc/02: "InteractionCandidate",
-- "Potrivirea identității", table `interactions`). Lives in the stats database on the compute box,
-- next to `influencers` and `videos` (tools/stats/schema.sql). Safe to run again: drops nothing.
-- Apply: ssh root@195.201.29.65 psql -d brandfit -f - < tools/interactions/schema.sql

-- Every @ found in a post's description, matched to a tracked influencer or not.
CREATE TABLE IF NOT EXISTS video_mentions (
  video_id     TEXT REFERENCES videos(id),
  position     INT  NOT NULL,              -- order inside the description
  src_id       INT  REFERENCES influencers(id),
  raw_text     TEXT NOT NULL,              -- the handle (source = details) or the text after @ (source = description)
  handle       TEXT,                       -- real handle, when the video page gave it
  user_id      TEXT,                       -- platform user id, when the video page gave it
  kind         TEXT NOT NULL,              -- mention | reply (reply = answer to a private commenter)
  source       TEXT NOT NULL,              -- details (video page) | description (caption text)
  dst_id       INT  REFERENCES influencers(id),   -- the tracked influencer it points to, if any
  match_method TEXT,                       -- handle | display_name | alias
  PRIMARY KEY (video_id, position)
);
CREATE INDEX IF NOT EXISTS video_mentions_dst ON video_mentions (dst_id) WHERE dst_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS video_mentions_handle ON video_mentions (handle);

-- One row per post and ordered pair of tracked influencers: the candidate found in code, then the
-- relation the classifier read from the post (prompts/extragere-interactiuni.md).
CREATE TABLE IF NOT EXISTS interaction_candidates (
  video_id      TEXT REFERENCES videos(id),
  src_id        INT  REFERENCES influencers(id),
  dst_id        INT  REFERENCES influencers(id),
  found_in      TEXT NOT NULL,             -- tag_descriere | nume_rostit
  match_method  TEXT NOT NULL,             -- handle | display_name | alias
  fragment      TEXT,                      -- where it was found
  relation      TEXT,                      -- co_appearance | mention | conflict | neclar; null = not classified yet
  evidence      TEXT,                      -- exact quote that supports the relation
  classified_by TEXT,
  classified_at TIMESTAMPTZ,
  PRIMARY KEY (video_id, src_id, dst_id)
);

-- Same shape as `interactions` in doc/02.
CREATE TABLE IF NOT EXISTS interactions (
  id             SERIAL PRIMARY KEY,
  video_id       TEXT REFERENCES videos(id),
  src_id         INT REFERENCES influencers(id),
  dst_id         INT REFERENCES influencers(id),
  type           TEXT NOT NULL,             -- co_appearance | duet_stitch | mention | shared_sound | shared_brand
  source         TEXT NOT NULL,             -- metadata | llm
  match_method   TEXT NOT NULL,             -- handle | display_name | alias
  ts             TIMESTAMPTZ NOT NULL,
  evidence_text  TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS interactions_proximity ON interactions (video_id, src_id, dst_id)
  WHERE type IN ('co_appearance', 'duet_stitch', 'mention');
CREATE UNIQUE INDEX IF NOT EXISTS interactions_affinity ON interactions (video_id, src_id, dst_id, type)
  WHERE type IN ('shared_sound', 'shared_brand');

-- Who mentioned or worked with whom, per ordered pair, readable by handle.
CREATE OR REPLACE VIEW influencer_links AS
SELECT s.handle AS src, d.handle AS dst,
       count(*) FILTER (WHERE x.type = 'co_appearance') AS collaborations,
       count(*) FILTER (WHERE x.type = 'duet_stitch')   AS duets,
       count(*) FILTER (WHERE x.type = 'mention')       AS mentions,
       min(x.ts) AS first_at, max(x.ts) AS last_at
FROM interactions x
JOIN influencers s ON s.id = x.src_id
JOIN influencers d ON d.id = x.dst_id
GROUP BY 1, 2;

-- Snowball report (doc/02, identity matching, rule 4): accounts outside the list that at least
-- two tracked influencers tagged. Replies to commenters are left out.
CREATE OR REPLACE VIEW snowball_report AS
SELECT m.handle, count(DISTINCT m.src_id) AS tagged_by_accounts, count(*) AS posts,
       array_agg(DISTINCT s.handle) AS tagged_by
FROM video_mentions m JOIN influencers s ON s.id = m.src_id
WHERE m.dst_id IS NULL AND m.kind = 'mention' AND m.handle IS NOT NULL
GROUP BY m.handle
HAVING count(DISTINCT m.src_id) >= 2;
