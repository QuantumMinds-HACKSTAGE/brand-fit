#!/usr/bin/env python3
"""Compute-box side of voice_levels.py. Only the standard library and ffmpeg.

    voice_prep.py list [--all]     clips that still need a voice-level file: `handle id language`
                                   (default: clips with at least one speech flag; --all: every clip with speech)
    voice_prep.py audio            reads `handle id` lines on stdin, writes a tar of 16 kHz mono WAV files to stdout
    voice_prep.py store            reads a tar of <handle>/<id>.json on stdin into voice_levels/tiktok/
"""
import json
import os
import subprocess
import sys
import tarfile
from pathlib import Path

ROOT = Path(os.environ.get("DATA_ROOT", "/srv/brandfit"))
cmd = sys.argv[1]
if cmd == "list":
    every = "--all" in sys.argv
    for f in sorted((ROOT / "speech_flags" / "tiktok").glob("*/*.json")):
        handle, vid = f.parent.name, f.stem
        if (ROOT / "voice_levels" / "tiktok" / handle / f"{vid}.json").exists():
            continue
        d = json.loads(f.read_text("utf-8"))
        if d.get("flags") or every:
            if every and not d.get("flags"):
                t = ROOT / "transcripts" / "tiktok" / handle / f"{vid}.json"
                if not (t.exists() and json.loads(t.read_text("utf-8")).get("text")):
                    continue
            print(handle, vid, d.get("language") or "")
elif cmd == "audio":
    tmp = ROOT / "tmp" / "voice"
    tmp.mkdir(parents=True, exist_ok=True)
    with tarfile.open(fileobj=sys.stdout.buffer, mode="w|") as tar:
        for line in sys.stdin:
            handle, vid = line.split()[:2]
            src = next(iter((ROOT / "videos" / "tiktok" / handle).glob(f"{vid}.*")), None)
            if not src:
                continue
            out = tmp / f"{vid}.wav"
            r = subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(src), "-vn", "-ac", "1", "-ar", "16000",
                                "-c:a", "pcm_s16le", str(out)], capture_output=True)
            if r.returncode == 0 and out.exists():
                tar.add(out, arcname=f"{handle}__{vid}.wav")
                out.unlink()
elif cmd == "store":
    dst = ROOT / "voice_levels" / "tiktok"
    dst.mkdir(parents=True, exist_ok=True)
    with tarfile.open(fileobj=sys.stdin.buffer, mode="r|") as tar:
        n = 0
        for m in tar:
            if m.isfile() and m.name.endswith(".json") and ".." not in m.name and not m.name.startswith("/"):
                p = dst / m.name
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_bytes(tar.extractfile(m).read())
                n += 1
    print(f"stored {n}")
