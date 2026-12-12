#!/usr/bin/env python3
"""How loud each spoken word is, so that speech in the background can be told from the main voice.

A restaurant clip can be flagged for alcohol because someone at the next table, barely audible,
says a word from the keyword lists. Whisper writes that word down like any other. This pass listens
again to the clips that have speech flags, with word timestamps, and measures the level of the
audio under every word. Per clip it writes voice_levels/tiktok/<handle>/<id>.json on the compute box:

    {"video_id", "model", "ref_db", "words": [{"s": 12.31, "e": 12.58, "w": "bere", "p": 0.94, "db": -9.5}]}

`db` is the word's level relative to `ref_db`, the level of the clip's typical loud speech (75th
percentile of its words). tools/dataset/speech_flags.py reads these files: a flagged sentence
well below the clip's main level gets `voice: "background"`.

Runs on a machine with an NVIDIA GPU and faster-whisper (same setup as whisper_worker.py):

    python voice_levels.py [--all] [--batch 25] [--key KEY]
"""
from __future__ import annotations

import argparse
import io
import json
import subprocess
import tarfile
import tempfile
import time
from pathlib import Path

import numpy as np

import whisper_worker as W

PREP = "python3 /srv/brandfit/repo-tools/transcribe/voice_prep.py"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--all", action="store_true", help="every clip with speech, not only flagged ones")
    ap.add_argument("--batch", type=int, default=25)
    ap.add_argument("--key", default=str(W.KEY))
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--shard", default="0/1", help="i/n: take every n-th clip, for several machines")
    ap.add_argument("--workdir", default=None, help="unused; accepted for the same launch scripts as the worker")
    a = ap.parse_args()
    W.KEY = Path(a.key)
    r = W.ssh(f"{PREP} list{' --all' if a.all else ''}")
    todo = [ln.split() for ln in r.stdout.decode().splitlines() if ln.strip()]
    i0, n0 = map(int, a.shard.split("/"))
    todo = [c for k, c in enumerate(todo) if k % n0 == i0]
    if a.limit:
        todo = todo[:a.limit]
    print(f"{len(todo)} clips to measure", flush=True)
    if not todo:
        return
    pipe = W.FasterWhisper().pipe   # same model and CUDA setup as the worker, batched
    done, t0 = 0, time.time()
    for i in range(0, len(todo), a.batch):
        chunk = todo[i:i + a.batch]
        lang = {c[1]: (c[2] if len(c) > 2 else None) for c in chunk}
        r = W.ssh(f"{PREP} audio", stdin="\n".join(f"{c[0]} {c[1]}" for c in chunk).encode())
        if r.returncode != 0 or not r.stdout:
            print("audio fetch failed:", r.stderr.decode()[-200:], flush=True)
            continue
        out = io.BytesIO()
        with tempfile.TemporaryDirectory() as tmp, tarfile.open(fileobj=io.BytesIO(r.stdout)) as src, \
                tarfile.open(fileobj=out, mode="w") as dst:
            src.extractall(tmp, filter="data")
            for f in sorted(Path(tmp).glob("*.wav")):
                handle, vid = f.stem.split("__")
                try:
                    audio = W.load_wav(f)
                    segs, _ = pipe.transcribe(audio, batch_size=8, word_timestamps=True, vad_filter=True,
                                              beam_size=5, language=lang.get(vid) or None)
                    words = []
                    for s in segs:
                        for w in s.words or []:
                            x = audio[max(0, int((w.start - 0.03) * 16000)):int((w.end + 0.03) * 16000)]
                            if len(x) < 160:
                                continue
                            db = 20 * np.log10(float(np.sqrt(np.mean(x * x))) + 1e-7)
                            words.append([round(w.start, 2), round(w.end, 2), w.word.strip(), round(w.probability, 2), db])
                    ref = float(np.percentile([w[4] for w in words], 75)) if words else None
                    doc = {"video_id": vid, "model": "whisper-large-v3 word timestamps", "ref_db": ref and round(ref, 1),
                           "words": [{"s": w[0], "e": w[1], "w": w[2], "p": w[3], "db": round(w[4] - ref, 1)} for w in words]}
                except Exception as e:  # noqa: BLE001  one bad file must not stop the run
                    doc = {"video_id": vid, "error": f"{type(e).__name__}: {str(e)[:120]}", "words": []}
                data = json.dumps(doc, ensure_ascii=False).encode()
                ti = tarfile.TarInfo(f"{handle}/{vid}.json")
                ti.size = len(data)
                dst.addfile(ti, io.BytesIO(data))
                done += 1
                print(f"  {handle} {vid} {len(doc['words'])} words {doc.get('error') or ''}", flush=True)
        r = W.ssh(f"{PREP} store", stdin=out.getvalue())
        print(f"{time.strftime('%H:%M:%S')} {done}/{len(todo)} {r.stdout.decode().strip()} "
              f"({done / max(1, time.time() - t0) * 60:.0f} clips/min)", flush=True)


if __name__ == "__main__":
    main()
