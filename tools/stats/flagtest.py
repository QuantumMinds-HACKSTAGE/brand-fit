#!/usr/bin/env python3
"""Does TikTok limit us, and at what rate? Run once per machine before the stats collection.

    python tools/stats/flagtest.py --worker <your name>

Three stages of 5 minutes each, with the same mix of requests the stats script will make
(profile page, a page of the post listing, a page of comments), at rising rates:
one request every 3 s, one per second, then 3 in parallel. Stops by itself after 3 blocked
requests in a row. Writes one line per request and prints, per stage, what share was blocked.
No cookies, no TikTok account. Needs: python -m pip install -U "yt-dlp[default,curl-cffi]"
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import json
import random
import re
import statistics
import sys
import threading
import time
from pathlib import Path

import yt_dlp
from curl_cffi import requests

ACCOUNTS = Path(__file__).resolve().parent.parent / "download" / "accounts.txt"
STAGES = [("1 per 3 s", 3.0, 1), ("1 per s", 1.0, 1), ("3 parallel", 1.0, 3)]
MIX = [("profile", 0.2), ("listing", 0.1), ("comments", 0.7)]  # comments are the bulk of a real run
BLOCKS_TO_STOP = 3

lock = threading.Lock()
pool_ids: list[str] = []  # video ids seen in listings, used for comment requests


def profile(handle: str) -> tuple[str, str]:
    r = requests.get(f"https://www.tiktok.com/@{handle}", impersonate="chrome", timeout=30)
    if r.status_code in (403, 429):
        return "blocked", f"http {r.status_code}"
    m = re.search(r'<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>(.*?)</script>', r.text, re.S)
    try:
        info = json.loads(m.group(1))["__DEFAULT_SCOPE__"]["webapp.user-detail"]["userInfo"]
        int((info.get("statsV2") or info["stats"])["followerCount"])
        return "ok", f"http {r.status_code}"
    except (AttributeError, KeyError, TypeError, ValueError):
        hint = "captcha" if re.search(r"captcha|verify", r.text, re.I) else "no profile data"
        return "blocked", f"http {r.status_code} {hint}"


def listing(handle: str) -> tuple[str, str]:
    opts = {"quiet": True, "no_warnings": True, "extract_flat": True, "playlistend": 30}
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            entries = ydl.extract_info(f"https://www.tiktok.com/@{handle}", download=False).get("entries") or []
    except Exception as e:  # noqa: BLE001  yt-dlp raises many kinds
        return "blocked", f"{type(e).__name__}: {str(e)[-120:]}"
    ids = [e["id"] for e in entries if str(e.get("id", "")).isdigit()]
    with lock:
        pool_ids.extend(ids)
    return ("ok", f"{len(ids)} posts") if ids else ("blocked", "0 posts")


def comments(video_id: str) -> tuple[str, str]:
    r = requests.get("https://www.tiktok.com/api/comment/list/",
                     params={"aweme_id": video_id, "count": 20, "cursor": 0, "aid": 1988},
                     impersonate="chrome", timeout=30)
    if r.status_code in (403, 429):
        return "blocked", f"http {r.status_code}"
    try:
        d = r.json()
    except ValueError:
        return "blocked", f"http {r.status_code} not json, {len(r.text)} bytes"
    if d.get("status_code") != 0:
        return "blocked", f"status_code {d.get('status_code')} {d.get('status_msg', '')}"[:120]
    return "ok", f"{len(d.get('comments') or [])} comments of {d.get('total')}"


def one_request(handles: list[str]) -> tuple[str, str, str, str]:
    kind = random.choices([k for k, _ in MIX], [w for _, w in MIX])[0]
    with lock:
        vid = random.choice(pool_ids) if pool_ids else None
    if kind == "comments" and vid is None:
        kind = "listing"
    target = vid if kind == "comments" else random.choice(handles)
    try:
        result, detail = {"profile": profile, "listing": listing, "comments": comments}[kind](target)
    except Exception as e:  # noqa: BLE001  a network error is a result, not a crash
        result, detail = "error", f"{type(e).__name__}: {str(e)[:120]}"
    return kind, target, result, detail


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--worker", default="unknown", help="your name, as in tools/download/README.md")
    ap.add_argument("--minutes", type=float, default=5, help="length of each stage")
    ap.add_argument("--out", default=str(Path.home() / "brandfit-dl" / "flagtest"))
    a = ap.parse_args()

    handles = [h.lstrip("@").lower() for h in ACCOUNTS.read_text(encoding="utf-8").split() if not h.startswith("#")]
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    path = out / f"{a.worker}-{time.strftime('%Y%m%d-%H%M%S')}.tsv"
    log = path.open("w", encoding="utf-8")
    log.write("time\tstage\tkind\ttarget\tresult\tseconds\tdetail\n")
    print(f"log: {path}", flush=True)

    rows: list[tuple[str, str, str, float]] = []  # stage, kind, result, seconds
    streak = 0
    stopped = False
    spans: dict[str, float] = {}  # stage -> minutes it actually ran
    for stage, interval, parallel in STAGES:
        print(f"--- stage '{stage}' for {a.minutes:g} min", flush=True)
        start = time.time()
        end = start + a.minutes * 60
        with cf.ThreadPoolExecutor(parallel) as ex:
            while time.time() < end and not stopped:
                t0 = time.time()
                futures = [ex.submit(one_request, handles) for _ in range(parallel)]
                for f in futures:
                    kind, target, result, detail = f.result()
                    secs = time.time() - t0
                    rows.append((stage, kind, result, secs))
                    log.write(f"{time.strftime('%H:%M:%S')}\t{stage}\t{kind}\t{target}\t{result}\t{secs:.2f}\t{detail}\n")
                    log.flush()
                    streak = streak + 1 if result == "blocked" else 0
                    if result != "ok":
                        print(f"  {kind} {target}: {result} ({detail})", flush=True)
                    if streak >= BLOCKS_TO_STOP:
                        stopped = True
                time.sleep(max(0.0, interval - (time.time() - t0)) + random.uniform(0, 0.3))
        spans[stage] = (time.time() - start) / 60
        if stopped:
            print(f"stopped: {BLOCKS_TO_STOP} blocked requests in a row", flush=True)
            break
    log.close()

    print()
    for stage, minutes in spans.items():
        print(f"{stage:12}{sum(r[0] == stage for r in rows) / minutes:6.1f} requests/min actually made")
    print(f"\n{'stage':12}{'kind':10}{'requests':>9}{'ok':>6}{'blocked':>9}{'error':>7}{'median s':>10}")
    for stage, _, _ in STAGES:
        for kind, _ in MIX:
            sel = [r for r in rows if r[0] == stage and r[1] == kind]
            if sel:
                n = lambda res: sum(r[2] == res for r in sel)  # noqa: E731
                print(f"{stage:12}{kind:10}{len(sel):>9}{n('ok'):>6}{n('blocked'):>9}{n('error'):>7}"
                      f"{statistics.median(r[3] for r in sel):>10.2f}")
    sys.exit(1 if stopped else 0)


if __name__ == "__main__":
    main()
