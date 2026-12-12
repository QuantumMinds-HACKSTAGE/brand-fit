#!/usr/bin/env python3
"""Work queue for the v2 visual detector (detect2). Lives on the compute box; the GPU
workers (detect2_worker.py on other machines) call it over ssh.

    det2_queue.py claim <worker> <n>     take up to n clips, cut their keyframes, print one JSON line each
    det2_queue.py fetch <worker> <id>..  write a tar of the keyframes of these claimed clips to stdout
    det2_queue.py submit <worker>        read a tar of <video_id>.json results from stdin
    det2_queue.py release <worker>       give back everything this worker still holds
    det2_queue.py vclaim <worker> <n>    verifier pass: take up to n clips whose items wait for the verifier
    det2_queue.py vfetch <worker> <id>.. tar of their crops to stdout
    det2_queue.py vsubmit <worker>       read the verifier's answers (JSON) from stdin
    det2_queue.py status                 progress, speed per worker, projected finish, candidates per category

Order of work: round-robin across creators, newest clip first within each creator, so
a run that is stopped early still leaves every creator covered. Pass 1 is the newest 150
clips of every creator; pass 2 (everything older) starts only when pass 1 is complete.

The video is decoded here, not on the workers, and only its keyframes are read (one
about every 6 to 8 seconds in these files), which costs well under a second of CPU per
clip. `claim` writes them as full-size JPEGs named <milliseconds>.jpg under
tmp/det2/kf/<video_id>/; `submit` copies the peak frame of every candidate to
frames_v2/<platform>/<handle>/<video_id>/ and deletes the rest.

A clip is done when detections_v2/<platform>/<handle>/<video_id>.json exists; that file
is written last. A claim with no result for 10 minutes is handed to whoever asks next.
Nothing is written outside detections_v2/, frames_v2/, claims_det2/, tmp/det2/ and
log/det2-*.tsv.

For evaluation runs set DET2_TAG=<name> (everything then lives under tmp/det2/<name>/)
and DET2_ONLY=<file with one video id per line>.

Python 3 standard library only. Needs ffmpeg.
"""
from __future__ import annotations

import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(os.environ.get("BRANDFIT_ROOT", "/srv/brandfit"))
TAG = os.environ.get("DET2_TAG", "")
if TAG:                                   # evaluation run: nothing touches the real output
    BASE = ROOT / "tmp" / "det2" / TAG
    OUT, FRAMES, CLAIMS, KF, LOGDIR = (BASE / "detections", BASE / "frames", BASE / "claims",
                                       BASE / "kf", BASE / "log")
    PEND = BASE / "pending"
else:
    OUT, FRAMES, CLAIMS = ROOT / "detections_v2", ROOT / "frames_v2", ROOT / "claims_det2"
    KF, LOGDIR = ROOT / "tmp" / "det2" / "kf", ROOT / "log"
    PEND = ROOT / "tmp" / "det2" / "pending"   # crops waiting for the verifier, one folder per clip
ONLY = os.environ.get("DET2_ONLY", "")
STALE = 10 * 60
PASS1 = 150                               # pass 1 = the newest PASS1 clips of every creator; pass 2 = the rest
MAX_FRAMES = 160                          # a very long clip keeps this many keyframes, evenly spread
CUTTERS = 4                               # ffmpeg processes per claim (the box is busy)


def write_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_bytes(data)
    tmp.replace(path)                     # the file appears complete or not at all


def clips(everything: bool = False) -> list[tuple[int, str, str, str, Path]]:
    """(rank, handle, platform, video_id, media) of every clip not scanned yet (or, with
    `everything`, of all clips). rank = position of the clip among its creator's clips,
    newest first. Sorted by rank, then creator: that is round-robin across creators,
    newest first, and it finishes pass 1 (rank < PASS1) before pass 2 starts."""
    only = None
    if ONLY:
        only = {ln.strip() for ln in Path(ONLY).read_text().split() if ln.strip()}
    by_creator: dict[tuple[str, str], list[tuple[int, Path]]] = {}
    for media in ROOT.glob("videos/*/*/*.mp4"):       # .m4a/.mp3 are photo posts: nothing to look at
        platform, handle, vid = media.parts[-3], media.parts[-2], media.stem
        if not vid.isdigit() or (only is not None and vid not in only):
            continue
        by_creator.setdefault((platform, handle), []).append((int(vid), media))
    rows = []
    for (platform, handle), items in by_creator.items():
        items.sort(reverse=True)                      # TikTok ids grow with time: newest first
        for rank, (_, media) in enumerate(items):
            if everything or not (OUT / platform / handle / f"{media.stem}.json").exists():
                rows.append((rank, handle, platform, media.stem, media))
    rows.sort(key=lambda r: (r[0], r[1]))
    return rows


def try_claim(vid: str, worker: str) -> bool:
    c = CLAIMS / vid
    try:
        c.mkdir(parents=True)             # atomic: exactly one worker gets it
    except FileExistsError:
        owner = c / "owner"
        try:
            fresh = time.time() - owner.stat().st_mtime < STALE
        except FileNotFoundError:
            fresh = time.time() - c.stat().st_mtime < 60
        if fresh:
            return False
    (c / "owner").write_text(worker)
    return True


def cut_keyframes(media: Path, dest: Path) -> list[int]:
    """Every keyframe of the clip as dest/<milliseconds>.jpg, full size. Returns the times (ms).
    The time of each frame is read from ffmpeg's own report, so it is exact."""
    part = dest.with_name(dest.name + ".part")
    shutil.rmtree(part, ignore_errors=True)
    shutil.rmtree(dest, ignore_errors=True)
    part.mkdir(parents=True)
    r = subprocess.run(["nice", "-n", "5", "ffmpeg", "-hide_banner", "-nostats", "-loglevel", "info", "-y",
                        "-threads", "2", "-skip_frame", "nokey", "-i", str(media), "-an",
                        "-vf", "showinfo", "-fps_mode", "passthrough", "-q:v", "4",
                        "-start_number", "0", str(part / "%05d.jpg")],
                       capture_output=True, text=True, errors="replace", timeout=900)
    times = [round(float(t) * 1000) for t in re.findall(r"pts_time:\s*(-?[0-9.]+)", r.stderr)]
    files = sorted(part.glob("*.jpg"))
    n = min(len(times), len(files))
    if n == 0:
        shutil.rmtree(part, ignore_errors=True)
        raise RuntimeError("ffmpeg: " + (r.stderr.strip()[-200:] or "no frames"))
    keep = set(range(n))
    if n > MAX_FRAMES:
        keep = {round(i * (n - 1) / (MAX_FRAMES - 1)) for i in range(MAX_FRAMES)}
    out, seen = [], set()
    for i in range(n):
        ms = max(times[i], 0)
        if i not in keep or ms in seen:
            continue
        seen.add(ms)
        files[i].replace(part / f"{ms:07d}.jpg")
        out.append(ms)
    for f in part.glob("?????.jpg"):                  # frames that were not kept
        f.unlink()
    part.replace(dest)
    return out


def meta_of(platform: str, handle: str, vid: str) -> tuple[float, str]:
    try:
        meta = json.loads((ROOT / "meta" / platform / handle / f"{vid}.json").read_text("utf-8"))
        return float(meta.get("duration") or 0), str(meta.get("description") or meta.get("title") or "")[:800]
    except (OSError, ValueError, TypeError):
        return 0.0, ""


def unreadable(platform: str, handle: str, vid: str, duration: float, error: str) -> None:
    """A clip ffmpeg cannot read stays unreadable: record it so it is not tried forever."""
    doc = {"video_id": vid, "platform": platform, "handle": handle, "duration": duration,
           "frames_scanned": 0, "fps": 0, "detector_version": None, "models": {},
           "scanned_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
           "detections": [], "error": error[:300]}
    write_bytes(OUT / platform / handle / f"{vid}.json",
                json.dumps(doc, ensure_ascii=False, indent=1).encode("utf-8"))
    shutil.rmtree(CLAIMS / vid, ignore_errors=True)


def cmd_claim(worker: str, n: int) -> None:
    taken = []
    for _, handle, platform, vid, media in clips():
        if len(taken) >= n:
            break
        if try_claim(vid, worker):
            (CLAIMS / vid / "path").write_text(f"{platform}/{handle}")
            taken.append((platform, handle, vid, media))

    def prepare(job):
        platform, handle, vid, media = job
        duration, caption = meta_of(platform, handle, vid)
        try:
            frames = cut_keyframes(media, KF / vid)
        except (RuntimeError, subprocess.TimeoutExpired, OSError) as e:
            unreadable(platform, handle, vid, duration, str(e))
            return None
        return {"video_id": vid, "platform": platform, "handle": handle,
                "duration": duration or round(frames[-1] / 1000 + 1, 1), "frames": frames,
                "caption": caption}

    with ThreadPoolExecutor(CUTTERS) as pool:
        for row in pool.map(prepare, taken):
            if row:
                print(json.dumps(row, ensure_ascii=False), flush=True)


def cmd_fetch(worker: str, vids: list[str]) -> None:
    ok = [v for v in vids if v.isdigit() and (KF / v).is_dir()]
    if not ok:
        sys.exit("nothing to fetch")
    os.execvp("tar", ["tar", "cf", "-", "-C", str(KF)] + ok)


def place_frame(vid: str, platform: str, handle: str, d: dict) -> None:
    """Copy the peak frame of one item from the keyframes to frames_v2 and note its path."""
    ms = int(d.pop("_frame_ms", -1))
    src = KF / vid / f"{ms:07d}.jpg"
    dst = FRAMES / platform / handle / vid / f"{ms:07d}.jpg"
    if src.exists():
        if not dst.exists():
            write_bytes(dst, src.read_bytes())
        d["frame"] = str(dst.relative_to(ROOT))
    else:
        d["frame"] = None


def cmd_submit(worker: str) -> None:
    """Tar on stdin: <video_id>.json per clip and, for items that still wait for the verifier,
    crops/<video_id>/<detection id>.jpg."""
    data = sys.stdin.buffer.read()
    n = 0
    LOGDIR.mkdir(parents=True, exist_ok=True)
    docs, crops = {}, {}
    with tarfile.open(fileobj=io.BytesIO(data)) as tar:
        for m in tar.getmembers():
            if not m.isfile():
                continue
            parts = m.name.split("/")
            if len(parts) == 1 and m.name.endswith(".json"):
                docs[m.name[:-5]] = tar.extractfile(m).read()
            elif len(parts) == 3 and parts[0] == "crops" and parts[2].endswith(".jpg"):
                crops.setdefault(parts[1], {})[parts[2]] = tar.extractfile(m).read()
    with open(LOGDIR / f"det2-{worker}.tsv", "a") as log:
        for vid, body in docs.items():
            where = CLAIMS / vid / "path"
            if not vid.isdigit() or not where.exists():
                continue                  # not something this queue handed out
            platform, handle = where.read_text().strip().split("/")
            out = OUT / platform / handle / f"{vid}.json"
            if out.exists():              # another worker finished it first; keep that result
                shutil.rmtree(CLAIMS / vid, ignore_errors=True)
                shutil.rmtree(KF / vid, ignore_errors=True)
                continue
            doc = json.loads(body.decode("utf-8"))
            if str(doc.get("video_id")) != vid or not isinstance(doc.get("detections"), list):
                continue
            for d in doc["detections"]:
                place_frame(vid, platform, handle, d)
            pending = []
            for d in doc.get("pending") or []:
                name = f"{d.get('id')}.jpg"
                if name in crops.get(vid, {}) and re.fullmatch(r"[\w.-]+", name):
                    place_frame(vid, platform, handle, d)
                    write_bytes(PEND / vid / name, crops[vid][name])
                    pending.append(d)
            doc["pending"] = pending
            if pending:
                write_bytes(PEND / vid / "where", f"{platform}/{handle}".encode())
            write_bytes(out, json.dumps(doc, ensure_ascii=False, indent=1).encode("utf-8"))  # marks it done
            cats = ",".join(sorted(d["category"] for d in doc["detections"]))
            log.write(f"{int(time.time())}\t{handle}\t{vid}\t{float(doc.get('duration') or 0):.0f}\t"
                      f"{doc.get('frames_scanned', 0)}\t{len(doc['detections'])}\t{cats}\t{len(pending)}\n")
            shutil.rmtree(KF / vid, ignore_errors=True)
            shutil.rmtree(CLAIMS / vid, ignore_errors=True)
            n += 1
    print(f"accepted {n}")


# ---- second pass: the verifier's questions -------------------------------------------------

def cmd_vclaim(worker: str, n: int) -> None:
    """Hand out up to n clips whose items wait for the verifier; one JSON line each."""
    taken = 0
    for folder in sorted(PEND.glob("*"), key=lambda f: f.stat().st_mtime) if PEND.exists() else []:
        if taken >= n:
            break
        where, claim = folder / "where", folder / "claim"
        if not where.exists():
            continue
        try:
            if time.time() - claim.stat().st_mtime < STALE:
                continue                  # another verifier holds it
        except FileNotFoundError:
            pass
        claim.write_text(worker)
        platform, handle = where.read_text().strip().split("/")
        try:
            doc = json.loads((OUT / platform / handle / f"{folder.name}.json").read_text("utf-8"))
        except (OSError, ValueError):
            continue
        if not doc.get("pending"):
            shutil.rmtree(folder, ignore_errors=True)
            continue
        print(json.dumps({"video_id": folder.name, "platform": platform, "handle": handle,
                          "pending": doc["pending"]}, ensure_ascii=False), flush=True)
        taken += 1


def cmd_vfetch(worker: str, vids: list[str]) -> None:
    ok = [v for v in vids if v.isdigit() and (PEND / v).is_dir()]
    if not ok:
        sys.exit("nothing to fetch")
    os.execvp("tar", ["tar", "cf", "-", "-C", str(PEND), "--exclude=where", "--exclude=claim"] + ok)


def cmd_vsubmit(worker: str) -> None:
    """JSON on stdin: {"verifier": "...", "clips": {video_id: {"kept": [items], "scores": [...]}}}.
    Approved items join `detections` (still `candidate`: a model looked, not a reviewer);
    the frames of the others are removed."""
    data = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    n = kept_n = 0
    LOGDIR.mkdir(parents=True, exist_ok=True)
    with open(LOGDIR / f"det2v-{worker}.tsv", "a") as log:
        for vid, res in data.get("clips", {}).items():
            folder = PEND / vid
            if not vid.isdigit() or not (folder / "where").exists():
                continue
            platform, handle = (folder / "where").read_text().strip().split("/")
            out = OUT / platform / handle / f"{vid}.json"
            try:
                doc = json.loads(out.read_text("utf-8"))
            except (OSError, ValueError):
                continue
            pend = {d.get("id"): d for d in doc.get("pending") or []}
            kept = [d for d in res.get("kept", []) if d.get("id") in pend]
            for d in kept:
                d["frame"] = pend[d["id"]].get("frame")       # the path this queue wrote, not the worker's
                for k in [k for k in d if k.startswith("_")]:
                    d.pop(k)
            doc["detections"] = sorted(doc["detections"] + kept, key=lambda d: (d.get("start", 0), d["category"]))
            used = {d.get("frame") for d in doc["detections"]}
            for d in pend.values():
                if d.get("frame") and d["frame"] not in used:
                    (ROOT / d["frame"]).unlink(missing_ok=True)
            doc["pending"] = []
            doc["verifier_scores"] = (doc.get("verifier_scores") or []) + res.get("scores", [])
            doc.setdefault("models", {})["verifier"] = data.get("verifier")
            doc["verified_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            write_bytes(out, json.dumps(doc, ensure_ascii=False, indent=1).encode("utf-8"))
            cats = ",".join(sorted(d["category"] for d in kept))
            log.write(f"{int(time.time())}\t{handle}\t{vid}\t{len(pend)}\t{len(kept)}\t{cats}\n")
            shutil.rmtree(folder, ignore_errors=True)
            n += 1
            kept_n += len(kept)
    print(f"verified {n} clips, {kept_n} items approved")


def cmd_release(worker: str) -> None:
    n = 0
    for c in CLAIMS.glob("*"):
        try:
            if (c / "owner").read_text() == worker:
                shutil.rmtree(c, ignore_errors=True)
                shutil.rmtree(KF / c.name, ignore_errors=True)
                n += 1
        except FileNotFoundError:
            pass
    print(f"released {n}")


def cmd_status() -> None:
    every = clips(everything=True)
    left = [r for r in every if not (OUT / r[2] / r[1] / f"{r[3]}.json").exists()]
    left_ids = {r[3] for r in left}
    done_by: dict[str, int] = {}
    left_by: dict[str, int] = {}
    for rank, handle, _, vid, _ in every:
        d = left_by if vid in left_ids else done_by
        d[handle] = d.get(handle, 0) + 1
    done = len(every) - len(left)
    held = sum(1 for _ in CLAIMS.glob("*")) if CLAIMS.exists() else 0
    creators = set(done_by) | set(left_by)
    untouched = sorted(h for h in creators if not done_by.get(h))
    print(f"clips {len(every)}  scanned {done}  claimed now {held}  left {len(left)}")
    for name, part in ((f"pass 1 (newest {PASS1} per creator)", [r for r in every if r[0] < PASS1]),
                       ("pass 2 (older clips)", [r for r in every if r[0] >= PASS1])):
        n = sum(1 for r in part if r[3] not in left_ids)
        state = "COMPLETE" if part and n == len(part) else "not started" if n == 0 else "running"
        print(f"{name}: {n} of {len(part)} scanned  {state}")
    print(f"creators {len(creators)}  with nothing scanned yet {len(untouched)}"
          + (f"  ({', '.join(untouched[:8])}{' ...' if len(untouched) > 8 else ''})" if untouched else ""))
    cats: dict[str, int] = {}
    now, recent = time.time(), 0
    print(f"\n{'worker':16}{'clips':>7}{'frames':>8}{'video h':>9}{'clips/min now':>15}{'last result':>13}")
    for f in sorted(LOGDIR.glob("det2-*.tsv")):
        rows = [ln.split("\t") for ln in f.read_text().splitlines() if ln.strip()]
        if not rows:
            continue
        last5 = sum(1 for r in rows if now - int(r[0]) < 300)
        recent += last5
        for r in rows:
            for c in filter(None, r[6].split(",")):
                cats[c] = cats.get(c, 0) + 1
        print(f"{f.stem[5:]:16}{len(rows):>7}{sum(int(r[4]) for r in rows):>8}"
              f"{sum(float(r[3]) for r in rows) / 3600:>9.1f}{last5 / 5:>15.1f}"
              f"{(now - int(rows[-1][0])) / 60:>9.0f} min")
    waiting = sum(1 for f in PEND.glob("*/where")) if PEND.exists() else 0
    asked = approved = 0
    for f in sorted(LOGDIR.glob("det2v-*.tsv")):
        for r in (ln.split("\t") for ln in f.read_text().splitlines() if ln.strip()):
            asked, approved = asked + int(r[3]), approved + int(r[4])
            for c in filter(None, r[5].split(",")):
                cats[c] = cats.get(c, 0) + 1
    print(f"\nverifier pass: {waiting} clips wait for it; {asked} questions answered, {approved} approved")
    print("candidates:", ", ".join(f"{c} {n}" for c, n in sorted(cats.items())) or "none")
    if recent:
        eta = time.time() + len(left) / (recent / 300)
        print(f"speed now: {recent / 5:.0f} clips/min over all workers (last 5 minutes); "
              f"at this speed the rest is done at {time.strftime('%H:%M', time.localtime(eta))} server time (UTC)")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "status"
    if cmd == "claim":
        cmd_claim(sys.argv[2], int(sys.argv[3]))
    elif cmd == "fetch":
        cmd_fetch(sys.argv[2], sys.argv[3:])
    elif cmd == "submit":
        cmd_submit(sys.argv[2])
    elif cmd == "release":
        cmd_release(sys.argv[2])
    elif cmd == "vclaim":
        cmd_vclaim(sys.argv[2], int(sys.argv[3]))
    elif cmd == "vfetch":
        cmd_vfetch(sys.argv[2], sys.argv[3:])
    elif cmd == "vsubmit":
        cmd_vsubmit(sys.argv[2])
    else:
        cmd_status()
