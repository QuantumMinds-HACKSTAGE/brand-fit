#!/usr/bin/env python3
"""Work queue for distributed transcription. Lives on the compute box; the
workers (whisper_worker.py on other machines) call it over ssh.

    stt_queue.py claim <worker> <n>   take up to n clips, newest first; prints one JSON line each
    stt_queue.py submit <worker>      read a tar of <video_id>.json transcripts from stdin
    stt_queue.py status               progress per account and per worker

`claim` also converts each clip's audio to 16 kHz mono WAV in
/srv/brandfit/tmp/stt/<worker>/, which the worker then downloads. A claim with
no result for 30 minutes is handed to whoever asks next.
"""
from __future__ import annotations

import io
import json
import subprocess
import sys
import tarfile
import time
from pathlib import Path

ROOT = Path("/srv/brandfit")
CLAIMS = ROOT / "claims_stt"
MEDIA_EXT = {".mp4", ".m4a", ".mp3", ".webm", ".mov"}
STALE = 30 * 60


def transcript_path(platform: str, handle: str, vid: str) -> Path:
    return ROOT / "transcripts" / platform / handle / f"{vid}.json"


def write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


def try_claim(vid: str, worker: str) -> bool:
    c = CLAIMS / vid
    try:
        c.mkdir(parents=True)          # atomic: exactly one worker gets it
    except FileExistsError:
        owner = c / "owner"
        fresh = owner.exists() and time.time() - owner.stat().st_mtime < STALE
        if fresh:
            return False
    (c / "owner").write_text(worker)
    return True


def cmd_claim(worker: str, n: int) -> None:
    out = ROOT / "tmp" / "stt" / worker
    out.mkdir(parents=True, exist_ok=True)
    pending = []
    for media in ROOT.glob("videos/*/*/*"):
        if media.suffix not in MEDIA_EXT:
            continue
        platform, handle, vid = media.parts[-3], media.parts[-2], media.stem
        if not (ROOT / "meta" / platform / handle / f"{vid}.json").exists():
            continue
        if transcript_path(platform, handle, vid).exists():
            continue
        pending.append((int(vid) if vid.isdigit() else 0, platform, handle, vid, media))
    pending.sort(reverse=True)         # TikTok ids grow with time: newest first

    taken = 0
    for _, platform, handle, vid, media in pending:
        if taken >= n:
            break
        if not try_claim(vid, worker):
            continue
        wav = out / f"{vid}.wav"
        r = subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(media), "-vn",
                            "-ac", "1", "-ar", "16000", str(wav)], capture_output=True)
        if r.returncode != 0 or not wav.exists() or wav.stat().st_size < 2000:
            wav.unlink(missing_ok=True)
            write_json(transcript_path(platform, handle, vid),
                       {"video_id": vid, "language": None, "text": "", "segments": [],
                        "model": None, "note": "no audio track"})
            subprocess.run(["rm", "-rf", str(CLAIMS / vid)])
            continue
        (CLAIMS / vid / "path").write_text(f"{platform}/{handle}")
        print(json.dumps({"video_id": vid, "platform": platform, "handle": handle}), flush=True)
        taken += 1


def cmd_submit(worker: str) -> None:
    data = sys.stdin.buffer.read()
    n = 0
    with tarfile.open(fileobj=io.BytesIO(data)) as tar, \
            open(ROOT / "log" / f"stt-{worker}.tsv", "a") as log:
        for member in tar.getmembers():
            if not member.isfile() or not member.name.endswith(".json"):
                continue
            doc = json.loads(tar.extractfile(member).read().decode("utf-8"))
            vid = str(doc["video_id"])
            where = CLAIMS / vid / "path"
            if not vid.isdigit() or not where.exists():
                continue               # not something this queue handed out
            platform, handle = where.read_text().strip().split("/")
            write_json(transcript_path(platform, handle, vid), doc)
            log.write(f"{int(time.time())}\t{handle}\t{vid}\t{doc.get('language')}\t"
                      f"{len(doc.get('text', ''))}\t{doc.get('duration', 0):.0f}\n")
            subprocess.run(["rm", "-rf", str(CLAIMS / vid)])
            (ROOT / "tmp" / "stt" / worker / f"{vid}.wav").unlink(missing_ok=True)
            n += 1
    print(f"accepted {n}")


def cmd_status() -> None:
    total_v = total_t = 0
    print(f"{'account':26}{'clips':>7}{'transcribed':>13}")
    for hdir in sorted(ROOT.glob("meta/*/*")):
        platform, handle = hdir.parts[-2], hdir.parts[-1]
        v = sum(1 for f in hdir.glob("*.json") if not f.name.startswith("_"))
        t = sum(1 for _ in (ROOT / "transcripts" / platform / handle).glob("*.json"))
        total_v, total_t = total_v + v, total_t + t
        print(f"{handle:26}{v:>7}{t:>13}")
    print(f"{'TOTAL':26}{total_v:>7}{total_t:>13}")
    print(f"\n{'worker':20}{'clips':>7}{'audio h':>9}{'last result':>14}")
    for f in sorted((ROOT / "log").glob("stt-*.tsv")):
        rows = [ln.split("\t") for ln in f.read_text().splitlines()]
        hours = sum(float(r[5]) for r in rows) / 3600
        ago = (time.time() - int(rows[-1][0])) / 60 if rows else 0
        print(f"{f.stem[4:]:20}{len(rows):>7}{hours:>9.1f}{ago:>10.0f} min")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "status"
    if cmd == "claim":
        cmd_claim(sys.argv[2], int(sys.argv[3]))
    elif cmd == "submit":
        cmd_submit(sys.argv[2])
    else:
        cmd_status()
