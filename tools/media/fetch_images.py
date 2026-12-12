#!/usr/bin/env python3
"""Descarcă o singură dată pozele de profil și coperțile clipurilor TikTok, pe computebox.

    avatars/<platforma>/<handle>.jpg               poza de profil, din pagina publică a contului
    covers/<platforma>/<handle>/<video_id>.jpg     coperta clipului, din `thumbnail` (meta/); dacă linkul
                                                   a expirat, un cadru din clip, cu ffmpeg

Scrie doar în cele două foldere de mai sus și sare peste ce există deja, deci se poate rula oricând din nou.
Doar biblioteca standard. Se rulează fără să copieze scriptul pe server:

    ssh root@195.201.29.65 'python3 - avatars covers' < tools/media/fetch_images.py
"""
import concurrent.futures as cf
import glob
import json
import os
import re
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(os.environ.get("DATA_ROOT", "/srv/brandfit"))
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"


def get(url: str) -> bytes:
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=30) as r:
        return r.read()


def save(dst: Path, data: bytes) -> None:
    if data[:2] != b"\xff\xd8" or len(data) < 1000:
        raise ValueError("nu e JPEG")
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_suffix(".part")
    tmp.write_bytes(data)
    tmp.replace(dst)


def avatar(handle: str) -> str:
    dst = ROOT / "avatars" / "tiktok" / f"{handle}.jpg"
    if dst.exists():
        return "exista"
    err = None
    for attempt in range(4):
        try:
            page = get(f"https://www.tiktok.com/@{handle}").decode("utf-8", "replace")
            m = re.search(r'"uniqueId":"%s".{0,4000}?"avatarLarger":("[^"]+")' % re.escape(handle), page, re.S)
            m = m or re.search(r'"avatarLarger":("[^"]+")', page)
            if not m:
                raise ValueError("pagina fara avatar")
            save(dst, get(json.loads(m[1])))
            return "descarcat"
        except Exception as e:  # reincercam; pagina vine uneori fara date
            err = e
            time.sleep(3 * (attempt + 1))
    return f"esuat {handle}: {err}"


def cover(meta: str) -> str:
    handle, vid = Path(meta).parent.name, Path(meta).stem
    dst = ROOT / "covers" / "tiktok" / handle / f"{vid}.jpg"
    if dst.exists():
        return "exista"
    try:
        url = json.loads(Path(meta).read_text(encoding="utf-8")).get("thumbnail")
        if url:
            save(dst, get(url))
            return "descarcat"
    except Exception:
        pass
    mp4 = ROOT / "videos" / "tiktok" / handle / f"{vid}.mp4"
    if not mp4.exists():
        return "fara sursa"
    try:
        save(dst, subprocess.run(["ffmpeg", "-v", "error", "-ss", "1", "-i", str(mp4), "-frames:v", "1", "-vf", "scale=540:-2",
                                  "-f", "mjpeg", "-"], capture_output=True, timeout=60).stdout)
        return "cadru"
    except Exception:
        return "esuat"


def run(name: str, fn, jobs: list, workers: int) -> None:
    count: dict = {}
    with cf.ThreadPoolExecutor(workers) as ex:
        for i, r in enumerate(ex.map(fn, jobs), 1):
            count[r] = count.get(r, 0) + 1
            if i % 1000 == 0:
                print(f"{name} {i}/{len(jobs)} {count}", flush=True)
    print(f"{name} gata: {len(jobs)} {count}", flush=True)


if __name__ == "__main__":
    what = sys.argv[1:] or ["avatars", "covers"]
    if "avatars" in what:
        run("avatars", avatar, sorted(Path(p).stem for p in glob.glob(str(ROOT / "profiles/tiktok/*.json"))), 2)
    if "covers" in what:
        run("covers", cover, sorted(p for p in glob.glob(str(ROOT / "meta/tiktok/*/*.json")) if Path(p).stem.isdigit()), 8)
