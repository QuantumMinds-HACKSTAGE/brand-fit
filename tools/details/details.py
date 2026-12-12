#!/usr/bin/env python3
"""Per-post details from the public TikTok video page: who is mentioned, duets, ads, sound id.

yt-dlp metadata and tools/stats keep the caption only, where "@Display Name" cannot be turned
back into an account. The video page carries the real data: for every mention the handle and
user id, whether the post answers a comment, the sound id, the duet source, the ad labels the
creator or TikTok set, and the text of on-screen stickers. No account or cookies are needed.

One file per post on the compute box:

    /srv/brandfit/details/tiktok/<handle>/<video_id>.json

    {video_id, handle, fetched_at,
     mentions: [{handle, user_id, kind: "mention" | "reply"}],   # reply = answer to a comment
     hashtags: [..],
     sound: {id, title, author, original},
     duet_of: {video_id, handle} | null,
     ad: {is_ad, ad_authorization, ad_label_version, brand_organic_type},
     sticker_texts: [..],            # text typed on the video by the creator
     location: {name, city, ...} | null,
     raw: {...}}                     # the page's item, without media URLs

A post that TikTok no longer serves gets {video_id, handle, fetched_at, error} so it is not
retried forever. People mentioned in a reply are private commenters: `kind` separates them so
later stages can leave them out.

Work is split by shard, not by claims, so machines never talk to each other:

    python tools/details/details.py --shard 0/4      # machine 1 of 4
    python tools/details/details.py --shard 1/4      # machine 2 of 4 ...
    python tools/details/details.py status

Stop and restart at any time: posts that already have a file are skipped.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import io
import json
import random
import re
import socket
import subprocess
import sys
import tarfile
import time
import zlib
from pathlib import Path

BOX = "root@195.201.29.65"
BOX_HOSTNAME = "researchbox"
ROOT = "/srv/brandfit"
OUT = f"{ROOT}/details/tiktok"
FAIL_STREAK_STOP = 12
KEY = Path.home() / ".ssh" / "brandfit"
LOCAL = socket.gethostname() == BOX_HOSTNAME


def log(msg: str) -> None:
    print(f"{time.strftime('%H:%M:%S')} {msg}", flush=True)


def sh(cmd: str, stdin: bytes | None = None) -> subprocess.CompletedProcess:
    if LOCAL:
        return subprocess.run(["bash", "-c", cmd], input=stdin, capture_output=True)
    args = ["ssh", "-o", "BatchMode=yes", "-o", "ServerAliveInterval=30"]
    if KEY.exists():
        args += ["-i", str(KEY), "-o", "IdentitiesOnly=yes"]
    return subprocess.run(args + [BOX, cmd], input=stdin, capture_output=True)


def strip_urls(x):
    """Drop media URLs: they are signed, expire within hours and make the file ten times larger."""
    if isinstance(x, dict):
        return {k: strip_urls(v) for k, v in x.items()
                if not (isinstance(v, str) and v.startswith("http"))}
    if isinstance(x, list):
        return [strip_urls(v) for v in x if not (isinstance(v, str) and v.startswith("http"))]
    return x


def fetch(handle: str, vid: str) -> dict:
    """The parsed details of one post. Raises on a network problem or a blocked page."""
    from curl_cffi import requests
    time.sleep(random.uniform(0.3, 1.2))
    r = requests.get(f"https://www.tiktok.com/@{handle}/video/{vid}", impersonate="chrome", timeout=30)
    m = re.search(r'<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>(.*?)</script>', r.text, re.S)
    if not m:
        raise RuntimeError(f"no data in the page (http {r.status_code})")
    detail = json.loads(m.group(1))["__DEFAULT_SCOPE__"].get("webapp.video-detail") or {}
    base = {"video_id": vid, "handle": handle,
            "fetched_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    item = (detail.get("itemInfo") or {}).get("itemStruct")
    if not item:
        code = detail.get("statusCode")
        if not code:  # neither an item nor a reason: a block page, worth another try
            raise RuntimeError("page without item or status")
        return {**base, "error": {"status_code": code, "status_msg": detail.get("statusMsg")}}

    extras = list(item.get("textExtra") or [])
    for part in item.get("contents") or []:
        extras += part.get("textExtra") or []
    mentions, hashtags = {}, []
    for t in extras:
        if t.get("userUniqueId"):
            mentions[t["userUniqueId"]] = {
                "handle": t["userUniqueId"], "user_id": t.get("userId"),
                "kind": "reply" if t.get("subType") == 2 else "mention"}
        elif t.get("hashtagName") and t["hashtagName"] not in hashtags:
            hashtags.append(t["hashtagName"])
    music, duet, poi = item.get("music") or {}, item.get("duetInfo") or {}, item.get("poi") or {}
    duet_id = duet.get("duetFromId")
    return {
        **base,
        "mentions": list(mentions.values()),
        "hashtags": hashtags,
        "sound": {"id": music.get("id"), "title": music.get("title"),
                  "author": music.get("authorName"), "original": music.get("original")},
        "duet_of": ({"video_id": duet_id, "handle": duet.get("duetFromUniqueId")}
                    if duet_id and duet_id != "0" else None),
        "ad": {"is_ad": item.get("isAd"), "ad_authorization": item.get("adAuthorization"),
               "ad_label_version": item.get("adLabelVersion"),
               "brand_organic_type": item.get("brandOrganicType")},
        "sticker_texts": [s for st in item.get("stickersOnItem") or [] for s in st.get("stickerText") or []],
        "location": ({k: poi.get(k) for k in ("name", "address", "city", "province", "country", "id")}
                     if poi else None),
        "raw": strip_urls(item),
    }


def todo(shard: int, of: int) -> list[tuple[str, str]]:
    have = {ln[:-5] for ln in sh(f"cd {OUT} 2>/dev/null && ls */*.json").stdout.decode().split()}
    listed = sh(f"cd {ROOT}/meta/tiktok && ls */[0-9]*.json").stdout.decode().split()
    posts = [ln[:-5] for ln in listed]
    mine = [p for p in posts if p not in have and zlib.crc32(p.split("/")[1].encode()) % of == shard]
    mine.sort(key=lambda p: p.split("/")[1], reverse=True)  # newest first
    return [tuple(p.split("/")) for p in mine]


def upload(docs: list[dict]) -> bool:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w") as tar:
        for d in docs:
            raw = json.dumps(d, ensure_ascii=False).encode("utf-8")
            info = tarfile.TarInfo(f"{d['handle']}/{d['video_id']}.json")
            info.size, info.mtime, info.mode = len(raw), int(time.time()), 0o644
            tar.addfile(info, io.BytesIO(raw))
    r = sh(f"mkdir -p {OUT} && tar xf - -C {OUT}", stdin=buf.getvalue())
    if r.returncode != 0:
        log(f"upload failed: {r.stderr.decode()[-200:]}")
    return r.returncode == 0


def status() -> None:
    n = sh(f"cd {OUT} 2>/dev/null && ls */*.json | wc -l").stdout.decode().strip() or "0"
    total = sh(f"cd {ROOT}/meta/tiktok && ls */[0-9]*.json | wc -l").stdout.decode().strip()
    print(f"details: {n} of {total} posts")


def main() -> None:
    global KEY
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", nargs="?", default="run", choices=["run", "status"])
    ap.add_argument("--shard", default="0/1", help="i/n: this machine takes part i of n")
    ap.add_argument("--jobs", type=int, default=4, help="pages fetched in parallel")
    ap.add_argument("--limit", type=int, default=0, help="stop after N posts (testing)")
    ap.add_argument("--key", default=str(KEY), help="ssh private key for the compute box")
    a = ap.parse_args()
    KEY = Path(a.key).expanduser()
    if a.cmd == "status":
        return status()
    shard, of = (int(x) for x in a.shard.split("/"))
    posts = todo(shard, of)
    if a.limit:
        posts = posts[:a.limit]
    log(f"details: shard {shard}/{of}, {len(posts)} posts to fetch, jobs={a.jobs}")
    done = failed = streak = 0
    pending: list[dict] = []
    with cf.ThreadPoolExecutor(a.jobs) as pool:
        futures = {pool.submit(fetch, h, v): (h, v) for h, v in posts}
        for fut in cf.as_completed(futures):
            h, v = futures[fut]
            try:
                pending.append(fut.result())
                done, streak = done + 1, 0
            except cf.CancelledError:
                continue
            except Exception as e:  # noqa: BLE001  network error or block page: left for the next run
                failed, streak = failed + 1, streak + 1
                log(f"[{h}] {v} FAILED: {type(e).__name__}: {str(e)[:120]}")
                if streak >= FAIL_STREAK_STOP:
                    log(f"{streak} failures in a row: TikTok may be limiting this IP. Stopping; run again later.")
                    for f in futures:
                        f.cancel()
                    break
            if len(pending) >= 100:
                if upload(pending):
                    pending = []
                log(f"{done} fetched, {failed} failed, {len(posts) - done - failed} left")
    if pending:
        upload(pending)
    log(f"finished: {done} fetched, {failed} failed. Run again to retry what failed.")


if __name__ == "__main__":
    main()
