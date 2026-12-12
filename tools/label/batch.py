#!/usr/bin/env python3
"""Labeler client: fetch a batch of candidate detections with their frames, submit verdicts.

    python tools/label/batch.py fetch <labeler> --model <model> [-n 20] [--category a,b]
    python tools/label/batch.py submit <batch folder>
    python tools/label/batch.py status

`fetch` claims candidates on the compute box (label_queue.py), downloads the frames into
<out>/<batch>/ (default C:\\Users\\<you>\\brandfit-dl\\label\\), and writes there:

    batch.json       what the queue handed out (caption, transcript window, OCR text, ...)
    verdicts.json    a template with every id; fill it in and pass the folder to `submit`
    NN_frame.jpg     the frame the detector flagged (448 px on the short side)
    NN_crop.jpg      only when the detector gave a box: the area around it, enlarged
    NN_hires.jpg     the same second cut again from the video at full size
    NN_before.jpg, NN_after.jpg    one second earlier and later, full size

`submit` sends verdicts.json to the queue, which validates it and writes the detection
files. It prints the queue's answer; exit code 0 only when the verdicts were accepted.

Needs the ssh key ~/.ssh/brandfit and Pillow (only for the crops).
"""
from __future__ import annotations

import argparse
import io
import json
import re
import subprocess
import sys
import tarfile
from pathlib import Path

HOST = "root@195.201.29.65"
KEY = Path.home() / ".ssh" / "brandfit"
SSH = ["ssh", "-i", str(KEY), "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes",
       "-o", "ConnectTimeout=20", HOST]
REMOTE_ROOT = "/srv/brandfit"
QUEUE = f"python3 {REMOTE_ROOT}/repo-tools/label/label_queue.py"
OUT = Path.home() / "brandfit-dl" / "label"
NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$")
MODEL_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,59}$")
PATH_RE = re.compile(r"^(frames|tmp/label/batches)/[A-Za-z0-9_./-]+\.jpg$")
CROP_MIN_SIDE = 0.35      # the crop covers at least this share of the frame's short side
CROP_OUT = 900            # the crop is enlarged to about this many pixels


def ssh(command: str, stdin: bytes | None = None, timeout: int = 600) -> subprocess.CompletedProcess:
    return subprocess.run(SSH + [command], input=stdin, capture_output=True, timeout=timeout)


def fail(msg: str) -> None:
    print(msg, file=sys.stderr)
    sys.exit(1)


def make_crop(frame: Path, box: list[float], dest: Path) -> bool:
    """A square around the detector's box (2x its size, never tiny), enlarged."""
    try:
        from PIL import Image
    except ImportError:
        print("Pillow is missing (pip install pillow): no enlarged crops", file=sys.stderr)
        return False
    try:
        im = Image.open(frame).convert("RGB")
        w, h = im.size
        x1, y1, x2, y2 = box[0] * w, box[1] * h, box[2] * w, box[3] * h
        side = max(2.0 * max(x2 - x1, y2 - y1), CROP_MIN_SIDE * min(w, h))
        side = min(side, max(w, h))
        cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
        left = min(max(cx - side / 2, 0), max(w - side, 0))
        top = min(max(cy - side / 2, 0), max(h - side, 0))
        crop = im.crop((round(left), round(top), round(min(left + side, w)), round(min(top + side, h))))
        k = CROP_OUT / max(crop.size)
        if k > 1:
            crop = crop.resize((round(crop.width * k), round(crop.height * k)), Image.LANCZOS)
        crop.save(dest, quality=92)
        return True
    except (OSError, ValueError, TypeError, IndexError) as e:
        print(f"no crop for {frame.name}: {e}", file=sys.stderr)
        return False


def cmd_fetch(a) -> None:
    if not NAME_RE.match(a.labeler):
        fail("labeler name: letters, digits, . _ - only")
    if not MODEL_RE.match(a.model):
        fail("--model: a plain model name, for example claude-haiku-4-5")
    if a.category and not re.match(r"^[a-z_,]+$", a.category):
        fail("--category: category names separated by commas")
    cmd = f"{QUEUE} claim {a.labeler} {int(a.n)}"
    if a.category:
        cmd += f" --category {a.category}"
    if a.no_context:
        cmd += " --no-context"
    if a.detector:
        if not NAME_RE.match(a.detector):
            fail("--detector: letters, digits, . _ - only")
        cmd += f" --detector {a.detector}"
    r = ssh(cmd)
    if r.returncode != 0:
        fail("claim failed: " + r.stderr.decode("utf-8", "replace").strip())
    batch = json.loads(r.stdout.decode("utf-8"))
    items = batch["items"]
    if not items:
        print("NOTHING TO LABEL: no free candidates right now. Stop here; do not submit anything.")
        return

    folder = Path(a.out) / batch["batch"]
    folder.mkdir(parents=True, exist_ok=True)
    # Every remote image -> its local name. One tar stream for the whole batch.
    wanted: dict[str, Path] = {}
    for k, it in enumerate(items, 1):
        it["n"] = k
        stem = f"{k:02d}"
        for name, remote in [("frame", it.get("frame"))] + list((it.get("context") or {}).items()):
            if remote and PATH_RE.match(remote) and ".." not in remote:
                wanted[remote] = folder / f"{stem}_{name}.jpg"
    listing = "\n".join(wanted).encode("utf-8")
    r = ssh(f"tar -C {REMOTE_ROOT} -cf - --ignore-failed-read -T -", stdin=listing)
    if not r.stdout:
        fail("downloading the frames failed: " + r.stderr.decode("utf-8", "replace").strip()
             + f"\nThe batch {batch['batch']} stays claimed for 30 minutes, then is handed out again.")
    with tarfile.open(fileobj=io.BytesIO(r.stdout)) as tar:
        for member in tar:
            dest = wanted.get(member.name)
            if dest is None or not member.isfile():
                continue
            dest.write_bytes(tar.extractfile(member).read())

    for it in items:
        stem = f"{it['n']:02d}"
        local = {}
        for name in ("frame", "crop", "hires", "before", "after"):
            p = folder / f"{stem}_{name}.jpg"
            if name == "crop":
                if it.get("box") and (folder / f"{stem}_frame.jpg").exists():
                    if make_crop(folder / f"{stem}_frame.jpg", it["box"], p):
                        local[name] = str(p)
                    # the same area from the full-size frame, when there is one
                    hp = folder / f"{stem}_hires.jpg"
                    if hp.exists() and make_crop(hp, it["box"], folder / f"{stem}_crop_hires.jpg"):
                        local["crop_hires"] = str(folder / f"{stem}_crop_hires.jpg")
            elif p.exists():
                local[name] = str(p)
        it["images"] = local
    batch["model"] = a.model
    batch["folder"] = str(folder)
    (folder / "batch.json").write_text(json.dumps(batch, ensure_ascii=False, indent=1), encoding="utf-8")
    template = {"batch": batch["batch"], "model": a.model, "verdicts": [
        {"id": it["id"], "status": None, "label": None, "description": None}
        | ({"placement": None} if it["category"] == "logo_brand" else {}) for it in items]}
    (folder / "verdicts.json").write_text(json.dumps(template, ensure_ascii=False, indent=1), encoding="utf-8")

    print(f"BATCH {batch['batch']}: {len(items)} items, claimed for {batch['stale_after_minutes']} minutes")
    print(f"folder: {folder}")
    print(f"fill in: {folder / 'verdicts.json'}")
    for it in items:
        print(f"\n[{it['n']:02d}] {it['id']}")
        print(f"     category: {it['category']}   detector: {it['detector']}   score: {it['score']}"
              f"   second {it['peak']} of {it['duration']}")
        if it.get("prompt"):
            print(f"     detector matched: \"{it['prompt']}\"")
        if it.get("ocr_text"):
            print(f"     OCR text in frame: {it['ocr_text']}")
        print(f"     caption: {(it.get('caption') or '').strip()[:300] or '(none)'}")
        tr = (it.get("transcript") or "").strip()
        more = " [... full text in batch.json]" if len(tr) > 500 else ""
        print(f"     transcript ({it['transcript_note']}): {(tr[:500] + more) if tr else '(none)'}")
        if "frame" not in it["images"]:
            if "hires" in it["images"]:
                # the small detector frame is gone (frames/ is emptied for some clips), the full-size cut is not
                print("     detector frame missing: judge this item from hires, before and after")
            else:
                print("     NO IMAGE AT ALL: do not judge this item; leave it out of verdicts.json")
        for name in ("frame", "crop", "crop_hires", "hires", "before", "after"):
            if name in it["images"]:
                print(f"     {name + ':':12}{it['images'][name]}")


def cmd_submit(a) -> None:
    folder = Path(a.folder)
    try:
        batch = json.loads((folder / "batch.json").read_text("utf-8"))
        raw = (folder / "verdicts.json").read_bytes()
    except OSError as e:
        fail(f"cannot read batch.json / verdicts.json in {folder}: {e}")
    try:
        json.loads(raw.decode("utf-8-sig"))
    except (ValueError, UnicodeDecodeError) as e:
        fail(f"REJECTED: verdicts.json is not valid UTF-8 JSON: {e}. Nothing was sent.")
    r = ssh(f"{QUEUE} submit {batch['labeler']}", stdin=raw.decode("utf-8-sig").encode("utf-8"))
    out = (r.stdout.decode("utf-8", "replace") + r.stderr.decode("utf-8", "replace")).strip()
    print(out)
    sys.exit(0 if r.returncode == 0 else 1)


def cmd_status(a) -> None:
    r = ssh(f"{QUEUE} status")
    print((r.stdout.decode("utf-8", "replace") + r.stderr.decode("utf-8", "replace")).strip())


def main() -> None:
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding="utf-8", errors="replace")
        except AttributeError:
            pass
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fetch", help="claim a batch and download its frames")
    f.add_argument("labeler")
    f.add_argument("--model", required=True, help="the model doing the labeling, recorded in labeled_by")
    f.add_argument("-n", type=int, default=20)
    f.add_argument("--category", default="", help="only these categories, comma separated")
    f.add_argument("--no-context", action="store_true", help="only the detector's frame, no larger frames")
    f.add_argument("--detector", default="", help="only candidates whose detector name starts with this (e.g. d3)")
    f.add_argument("--out", default=str(OUT))
    f.set_defaults(fn=cmd_fetch)
    s = sub.add_parser("submit", help="send verdicts.json of a batch folder")
    s.add_argument("folder")
    s.set_defaults(fn=cmd_submit)
    t = sub.add_parser("status", help="queue status on the compute box")
    t.set_defaults(fn=cmd_status)
    a = ap.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
