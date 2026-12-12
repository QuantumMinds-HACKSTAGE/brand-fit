#!/usr/bin/env python3
"""Copy detect2 (v2) items into the v1 detection files that the label queue and the demo read.
Runs on the compute box. NOT run by the detector: someone decides the policy first.

    merge_v2.py --policy as-candidates --dry-run        # count what would change
    merge_v2.py --policy as-candidates                  # reviewers then see v2 items in the label queue
    merge_v2.py --policy verified-as-confirmed --min-score 0.9

Policies (nothing else is ever done):

    as-candidates          every v2 item is appended to detections/<platform>/<handle>/<id>.json
                           with status `candidate`. The demo shows nothing new until a reviewer
                           confirms an item. This is the safe default.
    verified-as-confirmed  v2 items whose `verification` is a verifier verdict with score at or
                           above --min-score, or a distinctive brand name read by OCR, are
                           appended with status `confirmed` and labeled_by `detect2/<model>`;
                           the others are appended as `candidate`. A model's verdict is then
                           shown as if a reviewer had confirmed it: use only if the project
                           owner accepts the precision measured for the verifier (README).

Rules: an item already present (same id) is skipped, so the script can be run again; existing
v1 items are never changed; v2 ids contain `_v2_` and cannot collide with v1 ids. A clip v1 has
not scanned has no v1 file: it is skipped unless --create is given (the file is then made from
the v2 header, and v1 will treat that clip as scanned). Files are written atomically and under
the label queue's lock (tmp/label/.lock is assumed; check LOCK below against label_queue.py
before the first real run). The label queue cuts its larger frames at `peak + 0.5 / fps` because
v1's times are early by that much; v2 times are exact, so `peak` is written minus that amount
and the exact time is kept in `peak_exact`.
"""
from __future__ import annotations

import argparse
import fcntl
import json
import os
from pathlib import Path

ROOT = Path(os.environ.get("BRANDFIT_ROOT", "/srv/brandfit"))
LOCK = ROOT / "tmp" / "label" / ".lock"     # ASSUMED: compare with the lock file of tools/label/label_queue.py


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--policy", required=True, choices=["as-candidates", "verified-as-confirmed"])
    ap.add_argument("--min-score", type=float, default=0.9, help="verifier score needed for `confirmed`")
    ap.add_argument("--create", action="store_true", help="also create v1 files for clips v1 has not scanned")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()

    added = confirmed = skipped_files = present = 0
    LOCK.parent.mkdir(parents=True, exist_ok=True)
    with open(LOCK, "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        for src in sorted((ROOT / "detections_v2").glob("*/*/*.json")):
            v2 = json.loads(src.read_text("utf-8"))
            items = v2.get("detections") or []
            if not items:
                continue
            dst = ROOT / "detections" / src.relative_to(ROOT / "detections_v2")
            if dst.exists():
                doc = json.loads(dst.read_text("utf-8"))
            elif a.create:
                doc = {k: v2.get(k) for k in ("video_id", "platform", "handle", "duration", "frames_scanned",
                                              "fps", "models", "scanned_at")} | {"detections": []}
            else:
                skipped_files += 1
                continue
            have = {d.get("id") for d in doc["detections"]}
            shift = 0.5 / (doc.get("fps") or 0.5)
            changed = False
            for d in items:
                if d.get("id") in have:
                    present += 1
                    continue
                d = dict(d)
                d["peak_exact"] = d["peak"]
                d["peak"] = round(max(d["peak"] - shift, 0.0), 2)
                d["source"] = f"detect2 {v2.get('detector_version')}"
                ver = d.get("verification") or {}
                sure = (ver.get("method") == "vlm" and ver.get("score", 0) >= a.min_score) or \
                       ver.get("method") == "ocr-vocabulary"
                if a.policy == "verified-as-confirmed" and sure:
                    d["status"] = "confirmed"
                    d["labeled_by"] = "detect2/" + str(ver.get("by") or "ocr-vocabulary").split(" ")[0]
                    confirmed += 1
                else:
                    d["status"] = "candidate"
                doc["detections"].append(d)
                added += 1
                changed = True
            if changed and not a.dry_run:
                dst.parent.mkdir(parents=True, exist_ok=True)
                tmp = dst.with_suffix(".tmp")
                tmp.write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
                tmp.replace(dst)
    print(f"policy {a.policy}{' (dry run)' if a.dry_run else ''}: {added} items added, {confirmed} of them as "
          f"confirmed, {present} already there, {skipped_files} clips without a v1 file skipped")


if __name__ == "__main__":
    main()
