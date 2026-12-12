#!/usr/bin/env python3
"""Transcribe brand-fit clips with Whisper large-v3 on this machine's GPU.

    python whisper_worker.py --worker david-pc     # NVIDIA GPU, faster-whisper
    python whisper_worker.py --worker david-mac    # Apple silicon, mlx-whisper

Any number of machines can run it. Each asks the compute box for a batch of
clips (newest first), downloads their audio, transcribes, uploads the
transcripts, and repeats until nothing is left. Safe to stop and restart.

The backend is picked automatically: mlx-whisper on macOS, faster-whisper
elsewhere. Install the one you need first:

    pip install faster-whisper nvidia-cublas-cu12 nvidia-cudnn-cu12    # NVIDIA
    pip install mlx-whisper                                             # Mac

Output per clip follows the Transcript contract in doc/02. Segments that
Whisper itself marks as unlikely speech are dropped, so a music-only clip ends
up with empty text instead of invented words.
"""
from __future__ import annotations

import argparse
import glob
import io
import json
import os
import platform
import queue
import shutil
import site
import subprocess
import sys
import tarfile
import threading
import time
import wave
from pathlib import Path

import numpy as np

HOST = "root@195.201.29.65"
KEY = Path.home() / ".ssh" / "brandfit"
QUEUE = "python3 /srv/brandfit/repo-tools/transcribe/stt_queue.py"
MODEL_NAME = "whisper-large-v3"


def log(msg: str) -> None:
    print(time.strftime("%H:%M:%S"), msg, flush=True)


def ssh_argv() -> list[str]:
    argv = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=20",
            "-o", "StrictHostKeyChecking=accept-new"]
    if KEY.exists():
        argv += ["-i", str(KEY), "-o", "IdentitiesOnly=yes"]
    return argv + [HOST]


def ssh(command: str, stdin: bytes | None = None) -> subprocess.CompletedProcess:
    return subprocess.run(ssh_argv() + [command], input=stdin, capture_output=True)


def keep(seg: dict) -> bool:
    """Whisper's own signals that a segment is not real speech."""
    return (seg["no_speech_prob"] < 0.6 and seg["avg_logprob"] > -1.0
            and seg["compression_ratio"] < 2.4 and seg["text"].strip() != "")


class FasterWhisper:
    name = "faster-whisper"

    def __init__(self) -> None:
        # On Windows the CUDA libraries from pip are not on the DLL search path.
        for sp in site.getsitepackages() + [site.getusersitepackages()]:
            for d in glob.glob(os.path.join(sp, "nvidia", "*", "bin")):
                os.add_dll_directory(d)
                os.environ["PATH"] = d + os.pathsep + os.environ["PATH"]
        from faster_whisper import BatchedInferencePipeline, WhisperModel
        self.pipe = BatchedInferencePipeline(
            WhisperModel("large-v3", device="cuda", compute_type="int8_float16"))

    def run(self, audio: np.ndarray) -> tuple[str | None, float | None, list[dict]]:
        segs, info = self.pipe.transcribe(audio, batch_size=8, beam_size=5, vad_filter=True)
        out = [{"start": s.start, "end": s.end, "text": s.text, "no_speech_prob": s.no_speech_prob,
                "avg_logprob": s.avg_logprob, "compression_ratio": s.compression_ratio}
               for s in segs]
        return info.language, info.language_probability, out


class MlxWhisper:
    name = "mlx-whisper"

    def __init__(self) -> None:
        import mlx_whisper
        self.mlx = mlx_whisper
        self.repo = "mlx-community/whisper-large-v3-mlx"
        self.mlx.transcribe(np.zeros(16000, dtype=np.float32), path_or_hf_repo=self.repo)

    def run(self, audio: np.ndarray) -> tuple[str | None, float | None, list[dict]]:
        r = self.mlx.transcribe(audio, path_or_hf_repo=self.repo,
                                condition_on_previous_text=False)
        return r.get("language"), None, r.get("segments", [])


def load_wav(path: Path) -> np.ndarray:
    with wave.open(str(path)) as w:
        return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768


def transcribe(engine, vid: str, wav: Path, worker: str) -> dict:
    audio = load_wav(wav)
    duration = len(audio) / 16000
    language, prob, segs = engine.run(audio)
    good = [{"start": round(s["start"], 2), "end": round(s["end"], 2), "text": s["text"].strip()}
            for s in segs if keep(s)]
    return {
        "video_id": vid,
        "language": language if good else None,
        "text": " ".join(s["text"] for s in good),
        "segments": good,
        "language_probability": prob,
        "duration": duration,
        "dropped_segments": len(segs) - len(good),
        "model": MODEL_NAME,
        "engine": engine.name,
        "worker": worker,
    }


def main() -> None:
    global KEY
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--worker", required=True, help="your name, shown in status")
    ap.add_argument("--batch", type=int, default=20, help="clips taken from the queue at a time")
    ap.add_argument("--limit", type=int, default=0, help="stop after N clips (testing)")
    ap.add_argument("--key", default=str(KEY), help="ssh private key for the compute box")
    ap.add_argument("--workdir", default=str(Path.home() / "brandfit-stt"),
                    help="local temporary folder")
    a = ap.parse_args()
    KEY = Path(a.key).expanduser()

    engine = MlxWhisper() if platform.system() == "Darwin" else FasterWhisper()
    log(f"worker={a.worker} engine={engine.name} model={MODEL_NAME}")
    work = Path(a.workdir).expanduser() / a.worker
    shutil.rmtree(work, ignore_errors=True)
    done = 0
    t0, audio_s = time.time(), 0.0

    # Batches are claimed and downloaded in a background thread, so the GPU never
    # waits for the network. At most two batches are held ahead.
    ready: queue.Queue = queue.Queue(maxsize=2)

    def fetcher() -> None:
        idle = fetched = seq = 0
        while not a.limit or fetched < a.limit:
            n = min(a.batch, a.limit - fetched) if a.limit else a.batch
            r = ssh(f"{QUEUE} claim {a.worker} {n}")
            clips = [json.loads(ln) for ln in r.stdout.decode().splitlines() if ln.startswith("{")]
            if not clips:
                if r.returncode != 0:
                    log(f"queue error: {r.stderr.decode()[-200:]}")
                idle += 1
                if a.limit or idle > 30:   # half an hour with nothing new: finished
                    break
                time.sleep(60)
                continue
            idle = 0
            seq += 1
            folder = work / f"batch{seq}"
            folder.mkdir(parents=True)
            names = " ".join(f"{c['video_id']}.wav" for c in clips)
            r = ssh(f"tar cf - -C /srv/brandfit/tmp/stt/{a.worker} {names}")
            if r.returncode != 0:
                log(f"download failed: {r.stderr.decode()[-200:]}")
                time.sleep(30)
                continue
            with tarfile.open(fileobj=io.BytesIO(r.stdout)) as tar:
                tar.extractall(folder)
            fetched += len(clips)
            ready.put((folder, clips))
        ready.put(None)

    threading.Thread(target=fetcher, daemon=True).start()

    while (item := ready.get()) is not None:
        folder, clips = item
        buf = io.BytesIO()
        with tarfile.open(fileobj=buf, mode="w") as tar:
            for c in clips:
                vid = c["video_id"]
                try:
                    doc = transcribe(engine, vid, folder / f"{vid}.wav", a.worker)
                except Exception as e:  # noqa: BLE001  one bad clip must not stop the run
                    log(f"[{c['handle']}] {vid} FAILED {type(e).__name__}: {e}")
                    continue
                raw = json.dumps(doc, ensure_ascii=False).encode("utf-8")
                info = tarfile.TarInfo(f"{vid}.json")
                info.size = len(raw)
                tar.addfile(info, io.BytesIO(raw))
                done += 1
                audio_s += doc["duration"]
                log(f"[{c['handle']}] {vid} {doc['language'] or 'no speech'} "
                    f"{len(doc['text'])} chars")
        shutil.rmtree(folder, ignore_errors=True)
        r = ssh(f"{QUEUE} submit {a.worker}", stdin=buf.getvalue())
        speed = audio_s / max(time.time() - t0, 1)
        log(f"batch uploaded: {r.stdout.decode().strip() or r.stderr.decode()[-200:]} "
            f"| total {done} clips, {audio_s / 3600:.1f} audio h, {speed:.1f}x real time")

    log(f"finished: {done} clips, {audio_s / 3600:.1f} audio hours")


if __name__ == "__main__":
    main()
