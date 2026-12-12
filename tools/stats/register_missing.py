#!/usr/bin/env python3
"""Register downloaded clips that TikTok no longer lists, and mark them deleted.

A clip can be on the compute box (meta/, videos/) and absent from the stats database: it was
downloaded, then deleted or made private before the first stats listing. This adds it to `videos`
from the yt-dlp metadata, with `deleted_at` set, so the record of the post is kept. Run on the
compute box; safe to run again.
"""
import glob
import json
import os
import subprocess

ROOT = os.environ.get("DATA_ROOT", "/srv/brandfit")
sql = lambda s: subprocess.run(["psql", "-d", "brandfit", "-AtXq", "-v", "ON_ERROR_STOP=1", "-c", s],
                               capture_output=True, text=True, check=True).stdout.split()
known = set(sql("SELECT id FROM videos"))
ids = {h: i for h, i in (ln.split("|") for ln in sql("SELECT handle || '|' || id FROM influencers"))}
rows = []
for f in glob.glob(f"{ROOT}/meta/tiktok/*/[0-9]*.json"):
    vid, handle = os.path.basename(f)[:-5], f.split("/")[-2]
    if vid in known or handle not in ids:
        continue
    m = json.load(open(f, encoding="utf-8"))
    rows.append({"id": vid, "influencer_id": int(ids[handle]), "handle": handle, "ts": m.get("timestamp"),
                 "duration": m.get("duration"), "caption": m.get("description"),
                 "metrics": {"views": m.get("view_count"), "likes": m.get("like_count"),
                             "comments": m.get("comment_count"), "shares": m.get("repost_count"),
                             "saves": m.get("save_count")}})
tag = "$reg$"
out = subprocess.run(["psql", "-d", "brandfit", "-AtXq", "-v", "ON_ERROR_STOP=1", "-f", "-"], text=True,
                     capture_output=True, encoding="utf-8", input=f"""
INSERT INTO videos (id, influencer_id, platform, url, posted_at, duration_s, caption, metrics,
                    missing_since, deleted_at)
SELECT x.id, x.influencer_id, 'tiktok', 'https://www.tiktok.com/@' || x.handle || '/video/' || x.id,
       to_timestamp(x.ts), x.duration, x.caption, x.metrics, now(), now()
FROM jsonb_to_recordset({tag}{json.dumps(rows, ensure_ascii=False)}{tag}::jsonb)
     AS x(id text, influencer_id int, handle text, ts bigint, duration real, caption text, metrics jsonb)
ON CONFLICT (id) DO NOTHING;
SELECT 'deleted posts on record: ' || count(*) FROM videos WHERE deleted_at IS NOT NULL;
""")
print(f"registered {len(rows)} downloaded clips missing from the listing:", [r["id"] for r in rows])
print(out.stdout.strip() or out.stderr[-300:])
