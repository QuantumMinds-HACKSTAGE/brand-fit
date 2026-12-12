#!/usr/bin/env python3
"""Work queue for reviewing visual detections. Lives on the compute box; the
labelers (tools/label/batch.py on other machines) call it over ssh.

    label_queue.py claim <labeler> <n> [--category a,b] [--no-context]
                                       take up to n unlabeled candidates, newest clips first;
                                       prints the batch as one JSON document
    label_queue.py submit <labeler>    read verdicts (JSON) from stdin, write them into the
                                       detection files and the log, release the claim
    label_queue.py status              counts by category and status, and per labeler
    label_queue.py replay [--dry-run]  re-apply log/labels.jsonl to detections that are
                                       `candidate` again (for example after a re-scan)

A candidate belongs to one batch at a time. A batch with no submit for 30 minutes
is stale: its remaining items are handed to whoever asks next.

`submit` changes only `status`, `label`, `description` and `labeled_by` of the
detection with the matching id, writes the file atomically (temp file + rename, same
JSON layout as detect.py) and appends every verdict to log/labels.jsonl.
Malformed input is refused as a whole, with one line per problem; nothing is guessed.

`claim` also cuts three larger frames per item from the video (the detector's frame is
only 448 px wide): the moment of the detector's frame and one second before and after it, into
tmp/label/batches/<batch>/. They are deleted when the batch is fully submitted.

Verdicts on stdin:

    {"batch": "<batch id>", "model": "<model name>", "verdicts": [
      {"id": "<detection id>", "status": "confirmed" | "rejected",
       "label": "short name" | null, "description": "one sentence",
       "placement": "plasare_platita" | "produs_folosit" | "fundal" | "neclar"}]}

`placement` is only for confirmed logo_brand. The contract has no field for it, so it
is added to `description` as a fixed last sentence and kept as a field in the log.

Python 3 standard library only. Needs ffmpeg for the larger frames.
"""
from __future__ import annotations

import argparse
import fcntl
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(os.environ.get("BRANDFIT_ROOT", "/srv/brandfit"))   # the variable is for tests
WORK = ROOT / "tmp" / "label"
CLAIMS = WORK / "claims"            # one JSON file per open batch
BATCHES = WORK / "batches"          # larger frames cut for open batches
LOG = ROOT / "log" / "labels.jsonl"
STALE = 30 * 60
MAX_BATCH = 60
TRANSCRIPT_PAD = 15.0               # seconds of transcript before and after the detection
CONTEXT_OFFSETS = (("before", -1.0), ("hires", 0.0), ("after", 1.0))
CONTEXT_SHORT_SIDE = 1080
NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$")
STATUSES = ("confirmed", "rejected")
PLACEMENTS = {
    "plasare_platita": "Apariție: plasare plătită.",
    "produs_folosit": "Apariție: produs folosit.",
    "fundal": "Apariție: în fundal, întâmplător.",
    "neclar": None,
}
CATEGORIES = ("alcool", "tutun_vape", "pariuri", "violenta", "droguri", "continut_sexual",
              "continut_politic", "gest_obscen", "simbol_controversat", "simbol_religios", "logo_brand")
VERDICT_KEYS = {"id", "status", "label", "description", "placement"}
MAX_LABEL, MAX_DESCRIPTION = 80, 400


def die(msg: str) -> None:
    print(msg, file=sys.stderr)
    sys.exit(2)


class Lock:
    """One claim or submit at a time: both read and change the same small state."""

    def __enter__(self):
        WORK.mkdir(parents=True, exist_ok=True)
        self.fh = open(WORK / "lock", "w")
        fcntl.flock(self.fh, fcntl.LOCK_EX)
        return self

    def __exit__(self, *exc):
        fcntl.flock(self.fh, fcntl.LOCK_UN)
        self.fh.close()


def dump(doc: dict) -> str:
    return json.dumps(doc, ensure_ascii=False, indent=1)     # the layout detect.py writes


def write_atomic(path: Path, text: str) -> None:
    tmp = path.with_name(path.name + ".lbl-tmp")             # not *.json: globs must not see it
    with open(tmp, "w", encoding="utf-8") as fh:
        fh.write(text)
        fh.flush()
        os.fsync(fh.fileno())
    try:
        os.chmod(tmp, path.stat().st_mode & 0o777)
    except OSError:
        pass
    os.replace(tmp, path)


def detection_files() -> list[Path]:
    files = list(ROOT.glob("detections/*/*/*.json"))
    # TikTok ids grow with upload time, so sorting by id is sorting by date.
    files.sort(key=lambda f: int(f.stem) if f.stem.isdigit() else 0, reverse=True)
    return files


def load(path: Path) -> dict | None:
    try:
        doc = json.loads(path.read_text("utf-8"))
        return doc if isinstance(doc.get("detections"), list) else None
    except (OSError, ValueError, AttributeError):
        return None


def open_batches() -> dict[str, dict]:
    out = {}
    for f in CLAIMS.glob("*.json"):
        try:
            out[f.stem] = json.loads(f.read_text("utf-8"))
        except (OSError, ValueError):
            pass
    return out


def save_batch(bid: str, batch: dict) -> None:
    CLAIMS.mkdir(parents=True, exist_ok=True)
    if batch["ids"]:
        tmp = CLAIMS / f"{bid}.tmp"
        tmp.write_text(json.dumps(batch, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, CLAIMS / f"{bid}.json")
    else:                                       # nothing left in it: the batch is closed
        (CLAIMS / f"{bid}.json").unlink(missing_ok=True)
        shutil.rmtree(BATCHES / bid, ignore_errors=True)


def transcript_window(platform: str, handle: str, vid: str, start: float, end: float) -> tuple[str | None, str]:
    """(text around the detection, note). Segments that overlap start-15 s .. end+15 s."""
    path = ROOT / "transcripts" / platform / handle / f"{vid}.json"
    if not path.exists():
        return None, "no transcript yet for this clip"
    try:
        tr = json.loads(path.read_text("utf-8"))
    except (OSError, ValueError):
        return None, "transcript file unreadable"
    segs = tr.get("segments") or []
    if not segs and not (tr.get("text") or "").strip():
        return "", "clip has no speech (or only music)"
    lo, hi = start - TRANSCRIPT_PAD, end + TRANSCRIPT_PAD
    near = [s for s in segs if s.get("end", 0) >= lo and s.get("start", 0) <= hi]
    if not near:
        return "", f"no speech between second {max(lo, 0):.0f} and {hi:.0f}"
    text = " ".join(f"[{s.get('start', 0):.0f}s] {str(s.get('text', '')).strip()}" for s in near)
    if len(text) > 1500:
        text = text[:1500] + " [...]"
    return text, f"speech from second {near[0].get('start', 0):.0f} to {near[-1].get('end', 0):.0f}"


def caption_of(platform: str, handle: str, vid: str) -> str | None:
    try:
        meta = json.loads((ROOT / "meta" / platform / handle / f"{vid}.json").read_text("utf-8"))
        text = meta.get("description") or meta.get("title") or ""
        return text[:800]
    except (OSError, ValueError):
        return None


def cut_context(bid: str, items: list[dict]) -> None:
    """Larger frames around the peak second of each item, straight from the video."""
    out = BATCHES / bid
    out.mkdir(parents=True, exist_ok=True)
    jobs = []
    for it in items:
        media = ROOT / "videos" / it["platform"] / it["handle"] / f"{it['video_id']}.mp4"
        it["context"] = {}
        if not media.exists():
            continue
        s = CONTEXT_SHORT_SIDE
        scale = f"scale='if(gt(iw,ih),-2,min({s},iw))':'if(gt(iw,ih),min({s},ih),-2)'"
        for name, off in CONTEXT_OFFSETS:
            # detect.py samples with ffmpeg's fps filter, whose frame k is taken from about half
            # a step after second k / fps: the frame it stored as `peak` is really this much later.
            # Detectors that store the exact time of their frame say so with `peak_exact`.
            lag = 0.0 if it.get("peak_exact") else 0.5 / (it.get("fps") or 0.5)
            t = it["peak"] + lag + off
            if t < 0 or (it.get("duration") and t > it["duration"]):
                continue
            jobs.append((it, name, out / f"{it['id']}_{name}.jpg",
                         ["nice", "-n", "10", "ffmpeg", "-v", "error", "-y", "-threads", "1",
                          "-ss", f"{t:.2f}", "-i", str(media), "-an", "-frames:v", "1",
                          "-vf", scale, "-q:v", "3", str(out / f"{it['id']}_{name}.jpg")]))

    def cut(job) -> None:
        it, name, dest, cmd = job
        try:
            subprocess.run(cmd, capture_output=True, timeout=60)
        except (subprocess.TimeoutExpired, OSError):
            return
        if dest.exists() and dest.stat().st_size > 1000:
            it["context"][name] = str(dest.relative_to(ROOT))

    with ThreadPoolExecutor(4) as pool:      # the box is busy with the detector: stay small
        list(pool.map(cut, jobs))


def ordered_candidates(categories: set[str] | None, detector: str | None):
    """(path, doc, detection) of every open candidate. Candidates with a `review_priority`
    (detect3 sets one: the likeliest first) come first, highest priority first; then the
    others, newest clip first, as before."""
    ranked, rest = [], []
    for path in detection_files():
        doc = load(path)
        if not doc:
            continue
        for d in doc["detections"]:
            if d.get("status") != "candidate" or "id" not in d:
                continue
            if categories and d.get("category") not in categories:
                continue
            if detector and not str(d.get("detector") or "").startswith(detector):
                continue
            pr = d.get("review_priority")
            if isinstance(pr, (int, float)):
                ranked.append((-pr, len(ranked), path, doc, d))
            else:
                rest.append((path, doc, d))
    ranked.sort(key=lambda r: (r[0], r[1]))
    return [(p, doc, d) for _, _, p, doc, d in ranked] + rest


def cmd_claim(labeler: str, n: int, categories: set[str] | None, context: bool,
              detector: str | None = None) -> None:
    n = max(1, min(n, MAX_BATCH))
    now = time.time()
    bid = f"{labeler}-{time.strftime('%m%d-%H%M%S', time.gmtime(now))}-{secrets.token_hex(2)}"
    items: list[dict] = []
    with Lock():
        batches = open_batches()
        held: dict[str, str] = {}                      # detection id -> batch that holds it
        for b, info in batches.items():
            for i in info["ids"]:
                held[i] = b
        touched: set[str] = set()
        for path, doc, d in ordered_candidates(categories, detector):
            if len(items) >= n:
                break
            holder = held.get(d["id"])
            if holder:
                if now - batches[holder]["claimed_at"] < STALE:
                    continue
                batches[holder]["ids"].remove(d["id"])      # stale: take it over
                batches[holder].setdefault("expired", []).append(d["id"])
                touched.add(holder)
            platform, handle, vid = path.parts[-3], path.parts[-2], path.stem
            text, note = transcript_window(platform, handle, vid, d.get("start", 0), d.get("end", 0))
            items.append({
                "id": d["id"], "video_id": vid, "platform": platform, "handle": handle,
                "category": d.get("category"), "detector": d.get("detector"),
                "prompt": d.get("prompt"), "score": d.get("score"),
                "start": d.get("start"), "end": d.get("end"), "peak": d.get("peak"),
                "peak_exact": bool(d.get("peak_exact")),
                "duration": doc.get("duration"), "fps": doc.get("fps"),
                "frame": d.get("frame"), "box": d.get("box"), "ocr_text": d.get("text"),
                "caption": caption_of(platform, handle, vid),
                "transcript": text, "transcript_note": note,
                "file": str(path.relative_to(ROOT)),
            })
        for b in touched:
            save_batch(b, batches[b])
        if items:
            save_batch(bid, {"labeler": labeler, "claimed_at": now, "ids": [it["id"] for it in items],
                             "files": {it["id"]: it["file"] for it in items}})
    if items and context:                              # outside the lock: ffmpeg takes a while
        cut_context(bid, items)
    print(json.dumps({"batch": bid if items else None, "labeler": labeler,
                      "claimed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now)),
                      "stale_after_minutes": STALE // 60, "items": items}, ensure_ascii=False))


def check_verdicts(data, labeler: str) -> tuple[list[str], list[dict], str, str]:
    """Shape checks that need no state. Returns (problems, verdicts, batch id, model)."""
    errs: list[str] = []
    if not isinstance(data, dict):
        return ["input must be a JSON object: {\"batch\": ..., \"model\": ..., \"verdicts\": [...]}"], [], "", ""
    extra = set(data) - {"batch", "model", "verdicts"}
    if extra:
        errs.append(f"unknown top-level keys: {sorted(extra)}")
    bid, model, verdicts = data.get("batch"), data.get("model"), data.get("verdicts")
    if not isinstance(bid, str) or not bid:
        errs.append("`batch` is missing (the batch id from batch.json)")
    if not isinstance(model, str) or not re.match(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,59}$", model or ""):
        errs.append("`model` is missing or not a plain model name (letters, digits, . _ : -)")
    if not isinstance(verdicts, list) or not verdicts:
        errs.append("`verdicts` must be a non-empty list")
        return errs, [], bid or "", model or ""
    seen: set[str] = set()
    for k, v in enumerate(verdicts):
        where = f"verdict {k + 1}"
        if not isinstance(v, dict):
            errs.append(f"{where}: must be an object")
            continue
        vid = v.get("id")
        if not isinstance(vid, str) or not vid:
            errs.append(f"{where}: `id` is missing")
            continue
        where = f"{where} ({vid})"
        if vid in seen:
            errs.append(f"{where}: this id appears twice")
        seen.add(vid)
        extra = set(v) - VERDICT_KEYS
        if extra:
            errs.append(f"{where}: unknown keys {sorted(extra)}; allowed: {sorted(VERDICT_KEYS)}")
        status = v.get("status")
        if status not in STATUSES:
            errs.append(f"{where}: `status` must be \"confirmed\" or \"rejected\", got {status!r}")
        label = v.get("label")
        if label is not None and (not isinstance(label, str) or not label.strip()
                                  or len(label) > MAX_LABEL or "\n" in label):
            errs.append(f"{where}: `label` must be null or a short one-line text (at most {MAX_LABEL} characters)")
        if status == "confirmed" and not (isinstance(label, str) and label.strip()):
            errs.append(f"{where}: a confirmed detection needs a `label`")
        desc = v.get("description")
        if not isinstance(desc, str) or len(desc.strip()) < 10 or len(desc) > MAX_DESCRIPTION or "\n" in desc:
            errs.append(f"{where}: `description` must be one sentence on one line "
                        f"(10 to {MAX_DESCRIPTION} characters)")
        place = v.get("placement")
        if place is not None and place not in PLACEMENTS:
            errs.append(f"{where}: `placement` must be one of {sorted(PLACEMENTS)} or null")
    return errs, verdicts, bid or "", model or ""


def cmd_submit(labeler: str) -> None:
    try:
        data = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as e:
        die(f"REJECTED: stdin is not valid UTF-8 JSON ({e}). Nothing was written.")
    errs, verdicts, bid, model = check_verdicts(data, labeler)
    if errs:
        die("REJECTED, nothing was written:\n  " + "\n  ".join(errs))
    labeled_by = f"{labeler}/{model}"
    with Lock():
        batch = open_batches().get(bid)
        if not batch:
            die(f"REJECTED: batch {bid!r} is not open (already submitted in full, or never claimed). "
                "Nothing was written.")
        if batch["labeler"] != labeler:
            die(f"REJECTED: batch {bid!r} belongs to labeler {batch['labeler']!r}, not {labeler!r}. "
                "Nothing was written.")
        skipped: list[str] = []
        by_file: dict[str, list[dict]] = {}
        for v in verdicts:
            if v["id"] in batch.get("expired", []):
                skipped.append(f"{v['id']}: claim went stale and the item was handed to another labeler")
            elif v["id"] not in batch["ids"]:
                errs.append(f"{v['id']}: not an open item of batch {bid} (wrong id, or already submitted)")
            else:
                by_file.setdefault(batch["files"][v["id"]], []).append(v)
        # Second pass over the files before anything is written: every id must exist and
        # still be a candidate, and placement must fit the category.
        plans = []
        for rel, vs in by_file.items():
            path = ROOT / rel
            doc = load(path)
            if not doc:
                errs.append(f"{rel}: detection file missing or unreadable")
                continue
            index = {d.get("id"): d for d in doc["detections"]}
            todo = []
            for v in vs:
                d = index.get(v["id"])
                if d is None:
                    skipped.append(f"{v['id']}: no longer in {rel} (clip was re-scanned)")
                elif d.get("status") != "candidate":
                    skipped.append(f"{v['id']}: already {d.get('status')} by {d.get('labeled_by')}")
                elif v.get("placement") and not (d.get("category") == "logo_brand" and v["status"] == "confirmed"):
                    errs.append(f"{v['id']}: `placement` is only for a confirmed logo_brand")
                else:
                    todo.append((d, v))
            plans.append((path, rel, doc, todo))
        if errs:
            die("REJECTED, nothing was written:\n  " + "\n  ".join(errs))

        now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        written = {s: 0 for s in STATUSES}
        LOG.parent.mkdir(parents=True, exist_ok=True)
        with open(LOG, "a", encoding="utf-8") as log:
            for path, rel, doc, todo in plans:
                if not todo:
                    continue
                lines = []
                for d, v in todo:
                    label = v["label"].strip() if isinstance(v.get("label"), str) else None
                    desc = " ".join(v["description"].split())
                    suffix = PLACEMENTS.get(v.get("placement") or "neclar")
                    if suffix:
                        desc = f"{desc} {suffix}"
                    d["status"], d["label"], d["description"], d["labeled_by"] = v["status"], label, desc, labeled_by
                    written[v["status"]] += 1
                    lines.append({"ts": now, "id": d["id"], "video_id": doc.get("video_id"),
                                  "handle": doc.get("handle"), "category": d.get("category"),
                                  "status": v["status"], "label": label, "description": desc,
                                  "placement": v.get("placement"), "labeled_by": labeled_by,
                                  "labeler": labeler, "model": model, "batch": bid, "file": rel})
                # Log first: a verdict that is in a file is always in the log too.
                for ln in lines:
                    log.write(json.dumps(ln, ensure_ascii=False) + "\n")
                log.flush()
                os.fsync(log.fileno())
                write_atomic(path, dump(doc))
        done = {v["id"] for v in verdicts}
        batch["ids"] = [i for i in batch["ids"] if i not in done]
        batch["expired"] = [i for i in batch.get("expired", []) if i not in done]
        save_batch(bid, batch)
    print(f"ACCEPTED {sum(written.values())} verdicts ({written['confirmed']} confirmed, "
          f"{written['rejected']} rejected) as {labeled_by}")
    for s in skipped:
        print(f"skipped  {s}")
    if batch["ids"]:
        print(f"still open in batch {bid}: {len(batch['ids'])} items without a verdict: "
              + ", ".join(batch["ids"]))
    else:
        print(f"batch {bid} closed")


def cmd_status() -> None:
    now = time.time()
    counts: dict[str, dict[str, int]] = {}
    per: dict[str, dict[str, int]] = {}
    clips = 0
    for path in detection_files():
        doc = load(path)
        if not doc:
            continue
        clips += 1
        for d in doc["detections"]:
            st = d.get("status", "candidate")
            counts.setdefault(d.get("category", "?"), {}).setdefault(st, 0)
            counts[d.get("category", "?")][st] += 1
            if st != "candidate":
                who = per.setdefault(d.get("labeled_by") or "?", {})
                who[st] = who.get(st, 0) + 1
    held = fresh = 0
    open_per: dict[str, int] = {}
    for info in open_batches().values():
        held += len(info["ids"])
        if now - info["claimed_at"] < STALE:
            fresh += len(info["ids"])
            open_per[info["labeler"]] = open_per.get(info["labeler"], 0) + len(info["ids"])
    cols = ("candidate", "confirmed", "rejected")
    print(f"{clips} clips scanned\n")
    print(f"{'category':22}" + "".join(f"{c:>11}" for c in cols) + f"{'total':>8}")
    tot = dict.fromkeys(cols, 0)
    for cat in list(CATEGORIES) + sorted(set(counts) - set(CATEGORIES)):
        row = counts.get(cat, {})
        for c in cols:
            tot[c] += row.get(c, 0)
        print(f"{cat:22}" + "".join(f"{row.get(c, 0):>11}" for c in cols) + f"{sum(row.values()):>8}")
    print(f"{'TOTAL':22}" + "".join(f"{tot[c]:>11}" for c in cols) + f"{sum(tot.values()):>8}")
    print(f"\ncandidates in an open batch: {fresh} (plus {held - fresh} in stale batches, free to re-issue); "
          f"free to claim now: {tot['candidate'] - fresh}")
    try:
        logged = sum(1 for _ in open(LOG, encoding="utf-8"))
    except OSError:
        logged = 0
    print(f"verdicts in {LOG.relative_to(ROOT)}: {logged}")
    print(f"\n{'labeled_by':44}{'confirmed':>11}{'rejected':>10}{'open':>7}")
    names = sorted(set(per) | set(open_per))
    for who in names:
        row = per.get(who, {})
        print(f"{who:44}{row.get('confirmed', 0):>11}{row.get('rejected', 0):>10}{open_per.get(who, 0):>7}")


def cmd_replay(dry: bool) -> None:
    """Last verdict per id from the log, applied where the detection is `candidate` again."""
    last: dict[str, dict] = {}
    with open(LOG, encoding="utf-8") as fh:
        for ln in fh:
            if ln.strip():
                v = json.loads(ln)
                last[v["id"]] = v
    by_file: dict[str, list[dict]] = {}
    for v in last.values():
        by_file.setdefault(v["file"], []).append(v)
    applied = 0
    with Lock():
        for rel, vs in by_file.items():
            path = ROOT / rel
            doc = load(path)
            if not doc:
                continue
            index = {d.get("id"): d for d in doc["detections"]}
            changed = False
            for v in vs:
                d = index.get(v["id"])
                if d is not None and d.get("status") == "candidate":
                    d["status"], d["label"], d["description"], d["labeled_by"] = (
                        v["status"], v["label"], v["description"], v["labeled_by"])
                    changed, applied = True, applied + 1
            if changed and not dry:
                write_atomic(path, dump(doc))
    print(f"{'would re-apply' if dry else 're-applied'} {applied} of {len(last)} logged verdicts")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd")
    c = sub.add_parser("claim")
    c.add_argument("labeler")
    c.add_argument("n", type=int)
    c.add_argument("--category", default="", help="only these categories, comma separated")
    c.add_argument("--no-context", action="store_true", help="do not cut the larger frames from the video")
    c.add_argument("--detector", default="", help="only candidates whose detector name starts with this")
    s = sub.add_parser("submit")
    s.add_argument("labeler")
    sub.add_parser("status")
    r = sub.add_parser("replay")
    r.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    if a.cmd in ("claim", "submit") and not NAME_RE.match(a.labeler):
        die("labeler name: letters, digits, . _ - only (at most 40 characters)")
    if a.cmd == "claim":
        cats = {x.strip() for x in a.category.split(",") if x.strip()} or None
        if cats and cats - set(CATEGORIES):
            die(f"unknown category {sorted(cats - set(CATEGORIES))}; known: {', '.join(CATEGORIES)}")
        if a.detector and not NAME_RE.match(a.detector):
            die("--detector: letters, digits, . _ - only")
        cmd_claim(a.labeler, a.n, cats, not a.no_context, a.detector or None)
    elif a.cmd == "submit":
        cmd_submit(a.labeler)
    elif a.cmd == "replay":
        cmd_replay(a.dry_run)
    else:
        cmd_status()


if __name__ == "__main__":
    main()
