#!/usr/bin/env python3
"""Transcribe every downloaded clip with ElevenLabs Scribe. Runs on the compute box.

    python3 transcribe.py            # run until stopped; picks up new clips as they land
    python3 transcribe.py status     # how many clips are transcribed, per account
    python3 transcribe.py --limit 5  # stop after 5 clips (testing)

Newest clips first, across all accounts. For each clip under
/srv/brandfit/videos/<platform>/<handle>/ it writes:

    audio/<platform>/<handle>/<id>.m4a               audio track, copied without re-encoding
    transcripts_raw/<platform>/<handle>/<id>.json    the full Scribe response (word timings, speakers, events)
    transcripts/<platform>/<handle>/<id>.json        the contract from doc/02 and doc/03

A clip with no speech gets a transcript with empty `text`. A missing transcript
file means the clip has not been processed yet. Safe to stop and restart.

API keys: one per line in /srv/brandfit/secrets/elevenlabs_keys.txt. A key that
runs out of quota is skipped from then on. Needs ffmpeg and curl; no Python packages.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

ROOT = Path("/srv/brandfit")
KEYS_FILE = ROOT / "secrets" / "elevenlabs_keys.txt"
KEY_STATE = ROOT / "secrets" / "elevenlabs_state.json"
LOG = ROOT / "log" / "transcribe.tsv"
API = "https://api.elevenlabs.io/v1/speech-to-text"
MODEL = "scribe_v3"
MEDIA_EXT = {".mp4", ".m4a", ".mp3", ".webm", ".mov"}
# Scribe answers with three-letter codes; the contract in doc/02 uses two-letter ones.
LANG2 = {"ron": "ro", "eng": "en", "fra": "fr", "deu": "de", "spa": "es", "ita": "it",
         "hun": "hu", "rus": "ru", "ukr": "uk", "bul": "bg", "tur": "tr", "por": "pt",
         "nld": "nl", "pol": "pl", "ell": "el", "srp": "sr", "ara": "ar"}

lock = threading.Lock()


def log(msg: str) -> None:
    with lock:
        print(time.strftime("%H:%M:%S"), msg, flush=True)


class Keys:
    """Hands out API keys in turn and remembers which ones are used up."""

    def __init__(self) -> None:
        self.keys = [k.strip() for k in KEYS_FILE.read_text().split() if k.strip()]
        self.dead: dict[str, str] = {}
        if KEY_STATE.exists():
            self.dead = json.loads(KEY_STATE.read_text())
        self.i = 0

    def next(self) -> tuple[int, str] | None:
        with lock:
            for _ in range(len(self.keys)):
                self.i = (self.i + 1) % len(self.keys)
                if str(self.i) not in self.dead:
                    return self.i, self.keys[self.i]
        return None

    def retire(self, idx: int, reason: str) -> None:
        with lock:
            if str(idx) not in self.dead:
                self.dead[str(idx)] = reason
                KEY_STATE.write_text(json.dumps(self.dead, indent=1))
                print(time.strftime("%H:%M:%S"),
                      f"key {idx + 1} retired: {reason} ({len(self.keys) - len(self.dead)} left)",
                      flush=True)


def pending() -> list[tuple[str, str, Path]]:
    """(platform, handle, media file) for finished downloads with no transcript, newest first."""
    out = []
    for media in ROOT.glob("videos/*/*/*"):
        if media.suffix not in MEDIA_EXT:
            continue
        platform, handle, vid = media.parts[-3], media.parts[-2], media.stem
        if not (ROOT / "meta" / platform / handle / f"{vid}.json").exists():
            continue  # upload not finished
        if (ROOT / "transcripts" / platform / handle / f"{vid}.json").exists():
            continue
        out.append((platform, handle, media))
    # TikTok ids grow with upload time, so sorting by id is sorting by date.
    out.sort(key=lambda t: int(t[2].stem) if t[2].stem.isdigit() else 0, reverse=True)
    return out


def extract_audio(media: Path, audio: Path) -> bool:
    """Copy the audio track out of the clip. False if the clip has no audio."""
    if media.suffix != ".mp4":
        return True  # photo posts are downloaded as audio only; send the file as it is
    audio.parent.mkdir(parents=True, exist_ok=True)
    r = subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(media), "-vn", "-c:a", "copy",
                        str(audio)], capture_output=True, text=True)
    return r.returncode == 0 and audio.exists() and audio.stat().st_size > 0


def call_scribe(path: Path, key: str) -> tuple[int, dict]:
    """POST one file. The key goes through stdin so it never shows in the process list."""
    cfg = f'header = "xi-api-key: {key}"\n'
    r = subprocess.run(
        ["curl", "-sS", "-m", "600", "-K", "-", "-o", "-", "-w", "\n%{http_code}",
         "-F", f"model_id={MODEL}", "-F", "timestamps_granularity=word",
         "-F", "diarize=true", "-F", "tag_audio_events=true", "-F", f"file=@{path}", API],
        input=cfg, capture_output=True, text=True)
    body, _, code = r.stdout.rpartition("\n")
    try:
        return int(code), json.loads(body)
    except ValueError:
        return 0, {"error": (r.stderr or body)[:300]}


def to_contract(vid: str, raw: dict) -> dict:
    """Scribe response -> {video_id, language, text, segments} plus a few extra fields."""
    segments, events, cur = [], [], None

    def close() -> None:
        nonlocal cur
        if cur and cur["text"].strip():
            cur["text"] = cur["text"].strip()
            segments.append(cur)
        cur = None

    for w in raw.get("words") or []:
        kind, text = w.get("type"), w.get("text", "")
        if kind == "audio_event":
            events.append({"start": w.get("start"), "end": w.get("end"), "text": text})
            continue
        if kind == "spacing":
            if cur:
                cur["text"] += text
            continue
        start, end, speaker = w.get("start"), w.get("end"), w.get("speaker_id")
        if cur and (speaker != cur["speaker"] or (start or 0) - cur["end"] > 1.0
                    or len(cur["text"]) > 220):
            close()
        if cur is None:
            cur = {"start": start, "end": end, "text": "", "speaker": speaker}
        cur["text"] += text
        cur["end"] = end
        if text.rstrip().endswith((".", "!", "?", "…")):
            close()
    close()
    return {
        "video_id": vid,
        "language": LANG2.get(code := raw.get("language_code"), code) if segments else None,
        "text": " ".join(s["text"] for s in segments),
        "segments": segments,
        "language_probability": raw.get("language_probability"),
        "audio_events": events,
        "model": MODEL,
    }


def write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)  # the transcript appears complete or not at all


def do_clip(platform: str, handle: str, media: Path, keys: Keys) -> str:
    vid = media.stem
    out = ROOT / "transcripts" / platform / handle / f"{vid}.json"
    audio = ROOT / "audio" / platform / handle / f"{vid}.m4a"
    if not extract_audio(media, audio):
        write_json(out, {"video_id": vid, "language": None, "text": "", "segments": [],
                         "audio_events": [], "model": None, "note": "no audio track"})
        return "no audio"
    source = audio if media.suffix == ".mp4" else media

    for attempt in range(8):
        picked = keys.next()
        if picked is None:
            return "NO KEYS LEFT"
        idx, key = picked
        code, raw = call_scribe(source, key)
        if code == 200:
            write_json(ROOT / "transcripts_raw" / platform / handle / f"{vid}.json", raw)
            doc = to_contract(vid, raw)
            write_json(out, doc)
            with lock, open(LOG, "a") as fh:
                dur = max((s["end"] or 0) for s in doc["segments"]) if doc["segments"] else 0
                fh.write(f"{int(time.time())}\t{handle}\t{vid}\t{doc['language']}\t"
                         f"{len(doc['text'])}\t{dur:.0f}\t{idx + 1}\n")
            return f"ok {doc['language'] or 'no speech'} {len(doc['text'])} chars"
        detail = raw.get("detail") if isinstance(raw.get("detail"), dict) else {}
        status = str(detail.get("status") or raw.get("detail") or raw.get("error") or code)
        if "unusual_activity" in status:
            # ElevenLabs has blocked free-tier use for this key. Trying the other keys
            # would only get them blocked too, so the run stops here.
            keys.retire(idx, status[:80])
            return "BLOCKED"
        if code in (401, 402, 403) or "quota" in status:
            keys.retire(idx, status[:80])   # this key is finished; try the next one
            continue
        if code == 429 or code >= 500 or code == 0:
            time.sleep(5 * (attempt + 1))   # busy or network trouble; wait and retry
            continue
        return f"FAILED {code} {status[:120]}"
    return "FAILED after retries"


def cmd_status() -> None:
    rows, total_v, total_t = [], 0, 0
    for hdir in sorted(ROOT.glob("meta/*/*")):
        platform, handle = hdir.parts[-2], hdir.parts[-1]
        v = sum(1 for f in hdir.glob("*.json") if not f.name.startswith("_"))
        t = sum(1 for _ in (ROOT / "transcripts" / platform / handle).glob("*.json"))
        rows.append((handle, v, t))
        total_v, total_t = total_v + v, total_t + t
    print(f"{'account':26}{'clips':>7}{'transcribed':>13}")
    for h, v, t in rows:
        print(f"{h:26}{v:>7}{t:>13}")
    print(f"{'TOTAL':26}{total_v:>7}{total_t:>13}")
    k = Keys()
    print(f"\nAPI keys: {len(k.keys) - len(k.dead)} usable of {len(k.keys)}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", nargs="?", default="run", choices=["run", "status"])
    ap.add_argument("--jobs", type=int, default=6, help="clips transcribed in parallel")
    ap.add_argument("--limit", type=int, default=0, help="stop after N clips (testing)")
    a = ap.parse_args()
    if a.cmd == "status":
        return cmd_status()

    keys = Keys()
    LOG.parent.mkdir(parents=True, exist_ok=True)
    done = 0
    while True:
        todo = pending()
        if a.limit:
            todo = todo[:a.limit - done]
        if not todo:
            if a.limit:
                break
            time.sleep(60)  # wait for more downloads
            continue
        log(f"{len(todo)} clips to transcribe")
        # Work in slices, so clips that land meanwhile are picked up newest first.
        batch = todo[:200]
        with cf.ThreadPoolExecutor(a.jobs) as pool:
            futures = {pool.submit(do_clip, p, h, m, keys): (h, m.stem) for p, h, m in batch}
            for fut in cf.as_completed(futures):
                h, vid = futures[fut]
                try:
                    result = fut.result()
                except Exception as e:  # noqa: BLE001  one bad clip must not stop the run
                    result = f"FAILED {type(e).__name__}: {e}"
                done += 1
                log(f"[{h}] {vid} {result}")
                if result == "NO KEYS LEFT":
                    log("All API keys are used up. Add keys to the keys file and start again.")
                    os._exit(2)
                if result == "BLOCKED":
                    log("ElevenLabs blocked free-tier use (detected_unusual_activity). "
                        "Stopping. Use a paid key.")
                    os._exit(3)
        if a.limit and done >= a.limit:
            break


if __name__ == "__main__":
    main()
