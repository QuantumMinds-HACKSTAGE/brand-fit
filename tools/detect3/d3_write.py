"""Shared by the detect3 steps on the compute box: cut a frame, append candidates to the
detection files without touching anything already there."""
import fcntl
import json
import os
import subprocess
from pathlib import Path

ROOT = Path("/srv/brandfit")
LABEL_LOCK = ROOT / "tmp" / "label" / "lock"      # the review queue's lock: its submit rewrites the same files
SHORT_SIDE = 720


class Lock:
    def __enter__(self):
        LABEL_LOCK.parent.mkdir(parents=True, exist_ok=True)
        self.fh = open(LABEL_LOCK, "w")
        fcntl.flock(self.fh, fcntl.LOCK_EX)
        return self

    def __exit__(self, *exc):
        fcntl.flock(self.fh, fcntl.LOCK_UN)
        self.fh.close()


def frame_rel(handle: str, vid: str, t: float) -> str:
    return f"frames/tiktok/{handle}/{vid}/d3_{round(t * 1000):07d}.jpg"


def cut_frame(handle: str, vid: str, t: float) -> str | None:
    """The frame at second t, cut from the video (short side 720 px). Returns its relative path."""
    rel = frame_rel(handle, vid, t)
    dest = ROOT / rel
    if dest.exists() and dest.stat().st_size > 1000:
        return rel
    media = ROOT / "videos" / "tiktok" / handle / f"{vid}.mp4"
    if not media.exists():
        return None
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".tmp.jpg")
    s = SHORT_SIDE
    scale = f"scale='if(gt(iw,ih),-2,min({s},iw))':'if(gt(iw,ih),min({s},ih),-2)'"
    try:
        subprocess.run(["nice", "-n", "10", "ffmpeg", "-v", "error", "-y", "-threads", "1", "-ss", f"{max(t, 0):.3f}",
                        "-i", str(media), "-an", "-frames:v", "1", "-vf", scale, "-q:v", "3", str(tmp)],
                       capture_output=True, timeout=120)
    except (subprocess.TimeoutExpired, OSError):
        return None
    if tmp.exists() and tmp.stat().st_size > 1000:
        os.replace(tmp, dest)
        return rel
    tmp.unlink(missing_ok=True)
    return None


def append_items(handle: str, vid: str, items: list[dict], refresh: dict | None = None) -> int:
    """Appends items whose id is not in the file yet. Only to a file the v1 detector has already
    written (it skips clips that have one, so it will never overwrite ours). Returns how many."""
    path = ROOT / "detections" / "tiktok" / handle / f"{vid}.json"
    if not path.exists() or not (items or refresh):
        return 0
    with Lock():
        try:
            doc = json.loads(path.read_text("utf-8"))
        except (OSError, ValueError):
            return 0
        if not isinstance(doc.get("detections"), list):
            return 0
        have = {d.get("id") for d in doc["detections"]}
        new = [it for it in items if it["id"] not in have]
        changed = 0
        for d in doc["detections"]:     # our own open candidates: priority and confidence follow the latest calibration
            r = (refresh or {}).get(d.get("id"))
            if r and d.get("status") == "candidate" and str(d.get("detector") or "").startswith("d3") \
                    and (d.get("review_priority"), d.get("confidence")) != r:
                d["review_priority"], d["confidence"] = r
                changed += 1
        if not new and not changed:
            return 0
        doc["detections"].extend(new)
        doc.setdefault("detectors_added", [])
        if "detect3" not in doc["detectors_added"]:
            doc["detectors_added"].append("detect3")
        tmp = path.with_name(path.name + ".d3-tmp")
        with open(tmp, "w", encoding="utf-8") as fh:
            fh.write(json.dumps(doc, ensure_ascii=False, indent=1))
            fh.flush()
            os.fsync(fh.fileno())
        try:
            os.chmod(tmp, path.stat().st_mode & 0o777)
        except OSError:
            pass
        os.replace(tmp, path)
        return len(new)
