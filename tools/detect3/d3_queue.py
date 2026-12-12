"""detect3 queue on the compute box (standard library only). Hands clips to the screening workers
(d3_vlm.py) and stores what they send back.

    d3_queue.py claim <worker> <n>     JSON lines: {platform, handle, video_id, duration, extra}
    d3_queue.py submit <worker>        stdin: JSON lines, one per clip, from the worker
    d3_queue.py status

Order: clips with a text prior or a v2 object proposal in the six categories first (priority 0),
then every other clip; inside a priority, round-robin across creators, newest clips first.
`extra` = seconds the worker must look at besides the keyframes: the text priors with a time and
the v2 proposals' peaks. Results: /srv/brandfit/tmp/detect3/vlm/<platform>/<handle>/<id>.json.
"""
import json
import os
import shutil
import sys
import time
from pathlib import Path

ROOT = Path("/srv/brandfit")
WORK = ROOT / "tmp" / "detect3"
CLAIMS = WORK / "claims"
RES = WORK / "vlm"
STALE = 20 * 60
CATS = {"tutun_vape", "alcool", "droguri", "violenta", "continut_sexual", "gest_obscen"}


def priors() -> dict[str, list[float]]:
    out: dict[str, list[float]] = {}
    p = WORK / "text_hits.jsonl"
    if p.exists():
        for ln in p.read_text("utf-8").splitlines():
            r = json.loads(ln)
            out.setdefault(r["video_id"], [])
            if r.get("t") is not None:
                out[r["video_id"]].append(float(r["t"]))
    p = WORK / "v2_props.jsonl"
    if p.exists():
        for ln in p.read_text("utf-8").splitlines():
            r = json.loads(ln)
            out.setdefault(r["video_id"], []).append(float(r["peak"]))
    return out


def clips() -> list[tuple]:
    pri = priors()
    by: dict[str, list] = {}
    for media in ROOT.glob("videos/tiktok/*/*.mp4"):
        vid = media.stem
        if not vid.isdigit():
            continue
        by.setdefault(media.parts[-2], []).append(int(vid))
    rows = []
    for handle, ids in by.items():
        ids.sort(reverse=True)
        for rank, v in enumerate(ids):
            vid = str(v)
            if (RES / "tiktok" / handle / f"{vid}.json").exists():
                continue
            rows.append((0 if vid in pri else 1, rank, handle, vid))
    rows.sort()
    return [(h, v, pri.get(v, [])) for _, _, h, v in rows]


def try_claim(vid: str, worker: str) -> bool:
    c = CLAIMS / vid
    try:
        c.mkdir(parents=True)
    except FileExistsError:
        try:
            if time.time() - c.stat().st_mtime < STALE:
                return False
        except FileNotFoundError:
            return False
        os.utime(c)
    (c / "owner").write_text(worker)
    return True


def duration_of(handle: str, vid: str) -> float:
    try:
        return float(json.loads((ROOT / "meta" / "tiktok" / handle / f"{vid}.json").read_text("utf-8")).get("duration") or 0)
    except (OSError, ValueError, TypeError):
        return 0.0


def cmd_claim(worker: str, n: int) -> None:
    got = 0
    for handle, vid, extra in clips():
        if got >= n:
            break
        if try_claim(vid, worker):
            got += 1
            print(json.dumps({"platform": "tiktok", "handle": handle, "video_id": vid,
                              "duration": duration_of(handle, vid), "extra": sorted(set(extra))[:30]}), flush=True)


def cmd_submit(worker: str) -> None:
    n = 0
    for ln in sys.stdin.read().splitlines():
        if not ln.strip():
            continue
        r = json.loads(ln)
        vid, handle = str(r["video_id"]), str(r["handle"])
        if not vid.isdigit() or "/" in handle or ".." in handle:
            continue
        dest = RES / "tiktok" / handle / f"{vid}.json"
        dest.parent.mkdir(parents=True, exist_ok=True)
        tmp = dest.with_name(dest.name + ".tmp")
        tmp.write_text(json.dumps(r, ensure_ascii=False), "utf-8")
        tmp.replace(dest)
        shutil.rmtree(CLAIMS / vid, ignore_errors=True)
        n += 1
    print(f"stored {n}")


def cmd_status() -> None:
    rows = clips()
    done = list(RES.glob("tiktok/*/*.json"))
    pri = priors()
    p0 = sum(1 for _, v, e in rows if v in pri)
    frames = errs = 0
    per_worker: dict[str, int] = {}
    recent = 0
    now = time.time()
    for f in done:
        try:
            r = json.loads(f.read_text("utf-8"))
        except (OSError, ValueError):
            continue
        frames += len(r.get("frames") or [])
        errs += bool(r.get("error"))
        per_worker[r.get("worker", "?")] = per_worker.get(r.get("worker", "?"), 0) + 1
        if now - f.stat().st_mtime < 600:
            recent += 1
    left = len(rows)
    rate = recent / 10.0
    eta = f"{left / rate:.0f} min" if rate else "?"
    print(f"screened clips: {len(done)} ({frames} frames, {errs} errors); left: {left} "
          f"(with a prior: {p0}); open claims: {len(list(CLAIMS.glob('*')))}")
    print(f"last 10 min: {recent} clips ({rate:.1f}/min), time to finish at that rate: {eta}")
    print("per worker:", per_worker)


def main() -> None:
    cmd = sys.argv[1] if len(sys.argv) > 1 else "status"
    if cmd == "claim":
        cmd_claim(sys.argv[2], int(sys.argv[3]))
    elif cmd == "submit":
        cmd_submit(sys.argv[2])
    else:
        cmd_status()


if __name__ == "__main__":
    main()
