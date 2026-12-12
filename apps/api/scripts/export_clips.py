#!/usr/bin/env python3
"""Detaliile per clip pentru pagina influencerului și pagina clipului, scrise ca JSON pe stdout.

Doar citire, doar biblioteca standard și `psql`; nu scrie nimic pe computebox. Completează export_app.py cu ce
lipsește de acolo: durata, detecțiile confirmate cu dreptunghi, momentele din vorbire, fișa clipului și conturile
neurmărite pe care le menționează un creator. Se rulează din snapshot_box.sh.
"""
import glob
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(os.environ.get("DATA_ROOT", "/srv/brandfit"))


def query(sql: str) -> list:
    out = subprocess.run(["psql", "-d", "brandfit", "-At", "-c", f"SELECT coalesce(json_agg(t), '[]') FROM ({sql}) t"],
                         check=True, capture_output=True, text=True).stdout
    return json.loads(out or "[]")


def read(path: str) -> dict:
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


clips: dict = {}


def clip(vid: str) -> dict:
    return clips.setdefault(vid, {})


for r in query("SELECT id, duration_s FROM videos WHERE duration_s IS NOT NULL"):
    clip(r["id"])["duration"] = r["duration_s"]

for p in glob.glob(str(ROOT / "detections/*/*/*.json")):
    d = read(p)
    # doar cele confirmate (doc/03, „Starea unei detecții vizuale”)
    ok = [{k: x.get(k) for k in ("id", "category", "label", "description", "start", "end", "peak", "frame", "box", "box_source")}
          for x in d.get("detections") or [] if x.get("status") == "confirmed"]
    if ok:
        clip(Path(p).stem)["detections"] = ok

for p in glob.glob(str(ROOT / "speech_flags/*/*/*.json")):
    flags = read(p).get("flags") or []
    if flags:
        clip(Path(p).stem)["speech"] = [{k: f.get(k) for k in ("category", "start", "end", "text", "terms")} for f in flags]

for p in glob.glob(str(ROOT / "clip_cards/*/*/*.json")):
    d = read(p)
    clip(Path(p).stem)["card"] = {
        "about": d.get("about"),
        "ad_label": bool(d.get("tiktok_ad_label")),
        "themes": [{k: t.get(k) for k in ("theme", "summary", "quote", "quote_source", "quote_sec", "evidence_type")} for t in d.get("themes") or []],
        "brands": [{k: b.get(k) for k in ("name", "promoted", "marked_ad", "quote")} for b in d.get("brands") or []],
    }

# Legătura cu brandfit_app se face după handle: aceleași conturi au alte id-uri în cele două baze.
profiles = query("SELECT platform, handle, bio, verified FROM influencers")

# Conturile din afara listei, taguite în descrieri. Răspunsurile la comentarii (`reply`) sunt persoane private: nu se exportă.
mentions = query("""
  SELECT i.platform AS src_platform, i.handle AS src_handle, m.handle, max(raw_text) AS name, count(DISTINCT video_id) AS clips,
         max(v.posted_at) AS last_at, (array_agg(video_id ORDER BY v.posted_at DESC))[1:5] AS video_ids
  FROM video_mentions m JOIN videos v ON v.id = m.video_id JOIN influencers i ON i.id = v.influencer_id
  WHERE m.dst_id IS NULL AND m.kind = 'mention' AND m.handle IS NOT NULL AND v.deleted_at IS NULL
    AND m.handle NOT IN (SELECT handle FROM influencers)
  GROUP BY i.platform, i.handle, m.handle""")

json.dump({"clips": clips, "profiles": profiles, "mentions": mentions}, sys.stdout, ensure_ascii=False)
print(f"  clips.json: {len(clips)} clipuri, {len(mentions)} legături cu conturi neurmărite", file=sys.stderr)
