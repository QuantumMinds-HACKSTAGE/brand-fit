#!/usr/bin/env python3
"""Export the TikTok stats database (tools/stats, Luca) into the file layout the ingest reads.

The stats database is a source, not the application database. The application schema
(apps/api/src/db/schema.ts, doc/02) is the ground truth; nothing here writes to it. This script
turns the stats rows into plain files under DATA_ROOT, next to meta/ and transcripts/, so the
package builder and the raw dataset join them like every other source:

    comments/tiktok/<handle>/<video_id>.json   comments of one post (doc/03, section 2)
    profiles/tiktok/<handle>.json              profile and its measurement history
    stats/tiktok/<handle>/<video_id>.json      counts of one post at every measurement

Join keys are the platform's video id and (platform, handle). The serial ids of the stats
database (influencers.id, run_id) mean nothing outside it and are never exported.

Run on the compute box, any time; a file is rewritten only when its content changed:

    python3 stats_export.py            # export
    python3 stats_export.py status     # counts
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(os.environ.get("DATA_ROOT", "/srv/brandfit"))
DB = os.environ.get("STATS_DB", "brandfit")


def rows(sql: str):
    """One JSON object per row, streamed from psql."""
    p = subprocess.Popen(["psql", "-d", DB, "-AtXq", "-c", f"SELECT row_to_json(t) FROM ({sql}) t"],
                         stdout=subprocess.PIPE, text=True, encoding="utf-8")
    for line in p.stdout:
        if line.strip():
            yield json.loads(line)
    if p.wait() != 0:
        sys.exit("psql failed")


def write(path: Path, doc: dict) -> bool:
    raw = json.dumps(doc, ensure_ascii=False, sort_keys=True)
    if path.exists() and path.read_text(encoding="utf-8") == raw:
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(raw, encoding="utf-8")
    tmp.replace(path)
    return True


def export() -> None:
    changed = {"profiles": 0, "comments": 0, "stats": 0}
    total = {"profiles": 0, "comments": 0, "stats": 0}

    for r in rows("""
        SELECT i.handle, i.platform, i.display_name, i.bio, i.verified, i.followers,
               (SELECT coalesce(json_agg(json_build_object(
                           'taken_at', s.taken_at, 'followers', s.followers,
                           'following', s.following, 'total_likes', s.total_likes,
                           'video_count', s.video_count) ORDER BY s.taken_at), '[]')
                  FROM influencer_snapshots s WHERE s.influencer_id = i.id) AS snapshots
          FROM influencers i"""):
        total["profiles"] += 1
        changed["profiles"] += write(ROOT / "profiles" / r["platform"] / f"{r['handle']}.json", r)

    # Only posts whose comments were fetched: a missing file means "not fetched yet",
    # a file with an empty list means "fetched, the post has none".
    for r in rows("""
        SELECT v.id AS video_id, v.platform, i.handle, v.comments_fetched_at AS fetched_at,
               v.comments_total AS total, v.top_comments AS comments
          FROM videos v JOIN influencers i ON i.id = v.influencer_id
         WHERE v.comments_fetched_at IS NOT NULL"""):
        total["comments"] += 1
        changed["comments"] += write(
            ROOT / "comments" / r["platform"] / r["handle"] / f"{r['video_id']}.json", r)

    for r in rows("""
        SELECT v.id AS video_id, v.platform, i.handle, v.posted_at, v.duration_s,
               v.mentions, v.sound_id, v.sound_title, v.sound_author,
               v.collab_handles, v.duet_of, v.stitch_of,
               (SELECT coalesce(json_agg(json_build_object(
                           'taken_at', s.taken_at, 'views', s.views, 'likes', s.likes,
                           'comments', s.comments, 'shares', s.shares, 'saves', s.saves)
                           ORDER BY s.taken_at), '[]')
                  FROM video_snapshots s WHERE s.video_id = v.id) AS snapshots
          FROM videos v JOIN influencers i ON i.id = v.influencer_id"""):
        total["stats"] += 1
        changed["stats"] += write(
            ROOT / "stats" / r["platform"] / r["handle"] / f"{r['video_id']}.json", r)

    for k in total:
        print(f"{k}: {total[k]} exported, {changed[k]} written")


def status() -> None:
    for k, pattern in (("profiles", "profiles/*/*.json"), ("comments", "comments/*/*/*.json"),
                       ("stats", "stats/*/*/*.json")):
        print(f"{k}: {sum(1 for _ in ROOT.glob(pattern))} files")


if __name__ == "__main__":
    status() if sys.argv[1:] == ["status"] else export()
