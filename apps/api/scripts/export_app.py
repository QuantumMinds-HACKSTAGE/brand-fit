#!/usr/bin/env python3
"""Exportă datele aplicației de pe computebox în fișierele pe care le citește prototipul (src/proto/store.ts).

Sursa: baza `brandfit_app` (construită de tools/appdata/build.py) și pachetele per clip din
{DATA_ROOT}/packages (VideoPackage, doc/02). Doar citire: nu scrie nimic în afara folderului de ieșire.

Rulează pe computebox, doar cu biblioteca standard și `psql`:

    python3 export_app.py <folder_iesire>

Scrie în <folder_iesire>:
    influencers.json, influencer_snapshots.json, interactions.json, videos.json,
    extras.json (detecții și etichete de reclamă), dossier_entries.json,
    transcripts/<handle>/<video_id>.json, snapshot_at.txt
"""
from __future__ import annotations

import datetime as dt
import glob
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(os.environ.get("DATA_ROOT", "/srv/brandfit"))
APP_DB = os.environ.get("BRANDFIT_APP_DB", "brandfit_app")


def query(sql: str) -> list:
    """Un SELECT din baza aplicației, ca listă de obiecte JSON."""
    out = subprocess.run(
        ["psql", "-d", APP_DB, "-At", "-c", f"SELECT coalesce(json_agg(t), '[]') FROM ({sql}) t"],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    return json.loads(out or "[]")


def write(out: Path, name: str, data) -> None:
    (out / name).write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    print(f"  {name}: {len(data) if isinstance(data, (list, dict)) else 1}", file=sys.stderr)


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit("folosire: export_app.py <folder_iesire>")
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)

    influencers = query("SELECT id, handle, platform, display_name, in_roster, followers, aliases FROM influencers")
    write(out, "influencers.json", influencers)
    write(out, "influencer_snapshots.json", query("SELECT influencer_id, taken_at, followers FROM influencer_snapshots ORDER BY taken_at"))
    write(out, "interactions.json", query("SELECT id, video_id, src_id, dst_id, type, source, ts, evidence_text FROM interactions"))
    write(out, "dossier_entries.json", query("SELECT influencer_id, criterion_id, status, summary, value, confidence, evidence, updated_at FROM dossier_entries"))

    # etichetele de reclamă, textul de pe clip și clipurile șterse, din appdata.video_extras
    extras_rows = query(
        "SELECT video_id, doc->'ad' AS ad, doc->'sticker_texts' AS sticker_texts, doc->>'deleted_at' AS deleted_at FROM appdata.video_extras"
    )
    details: dict = {}
    deleted: set = set()
    for r in extras_rows:
        if r.get("deleted_at"):
            deleted.add(r["video_id"])
        ad = r.get("ad") or {}
        stickers = [s for s in (r.get("sticker_texts") or []) if s]
        if ad.get("is_ad") or ad.get("ad_authorization") or ad.get("brand_organic_type") or stickers:
            details[r["video_id"]] = {"ad": ad, "sticker_texts": stickers}

    id_of = {(i["platform"], i["handle"]): i["id"] for i in influencers}
    videos: list = []
    detections: dict = {}
    transcripts = 0
    for path in glob.glob(str(ROOT / "packages" / "*" / "*" / "*.json")):
        try:
            p = json.loads(Path(path).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        inf_id = id_of.get((p.get("platform"), p.get("influencer_handle")))
        if inf_id is None:
            continue
        vid = p["video_id"]
        sound = p.get("sound") or {}
        videos.append(
            {
                "id": vid,
                "influencer_id": inf_id,
                "url": p.get("url"),
                "posted_at": p.get("posted_at"),
                "caption": p.get("caption"),
                "sound_title": sound.get("title"),
                "metrics": p.get("metrics") or {},
                "top_comments": p.get("top_comments") or [],
                "deleted_at": "deleted" if vid in deleted else None,
            }
        )
        # pachetul conține doar detecțiile confirmate (doc/03)
        dets = [
            {"category": d.get("category"), "label": d.get("label"), "description": d.get("description"), "start": d.get("start")}
            for d in p.get("detections") or []
        ]
        if dets:
            detections[vid] = dets
        t = p.get("transcript")
        if isinstance(t, dict) and (t.get("text") or t.get("segments")):
            folder = out / "transcripts" / p["influencer_handle"]
            folder.mkdir(parents=True, exist_ok=True)
            (folder / f"{vid}.json").write_text(json.dumps({"text": t.get("text"), "segments": t.get("segments")}, ensure_ascii=False), encoding="utf-8")
            transcripts += 1
    write(out, "videos.json", videos)
    write(out, "extras.json", {"detections": detections, "details": details})
    print(f"  transcripts: {transcripts}", file=sys.stderr)

    (out / "snapshot_at.txt").write_text(dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ") + "\n")
    print(f"Gata: {out}", file=sys.stderr)


if __name__ == "__main__":
    main()
