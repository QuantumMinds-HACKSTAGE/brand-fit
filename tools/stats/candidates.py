#!/usr/bin/env python3
"""Rank accounts that tracked creators tag but that are not on the account list.

Reads the unknown handles from `video_mentions` (real mentions, never replies to commenters),
fetches each public profile, and writes /srv/brandfit/tmp/candidates.jsonl: handle, display name,
bio, verified, followers, total likes, video count, and how many tracked accounts and posts tag it.
Run on the compute box with the downloader's virtual environment. Safe to run again (skips handles
already fetched).
"""
import json
import os
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402

OUT = "/srv/brandfit/tmp/candidates.jsonl"
rows = subprocess.run(["psql", "-d", "brandfit", "-AtXF", "\t", "-c", """
    SELECT lower(handle), count(DISTINCT src_id), count(*) FROM video_mentions
    WHERE kind = 'mention' AND dst_id IS NULL AND handle IS NOT NULL
      AND lower(handle) NOT IN (SELECT lower(handle) FROM influencers)
    GROUP BY 1"""], capture_output=True, text=True, check=True).stdout.splitlines()
want = {h: (int(a), int(p)) for h, a, p in (r.split("\t") for r in rows)}
done = set()
if os.path.exists(OUT):
    done = {r["handle"] for r in map(json.loads, open(OUT, encoding="utf-8")) if "region" in r or "no profile" in r.get("error", "")}


def one(h: str) -> dict:
    """One public profile page; two quick tries (common.profile waits a minute on a missing account)."""
    import re
    from curl_cffi import requests
    base = {"handle": h, "tagged_by": want[h][0], "tagged_posts": want[h][1]}
    err = "?"
    for attempt in range(2):
        try:
            r = requests.get(f"https://www.tiktok.com/@{h}", impersonate="chrome", timeout=20)
            m = re.search(r'<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>(.*?)</script>', r.text, re.S)
            d = json.loads(m.group(1))["__DEFAULT_SCOPE__"]["webapp.user-detail"]
            if "userInfo" not in d:
                return base | {"error": f"no profile (status {d.get('statusCode')})"}
            info = d["userInfo"]
            st, u = info.get("statsV2") or info["stats"], info["user"]
            return base | {"display_name": u.get("nickname"), "bio": u.get("signature"), "verified": u.get("verified"),
                           "region": u.get("region"), "language": u.get("language"), "private": u.get("privateAccount"),
                           "commerce": (u.get("commerceUserInfo") or {}).get("commerceUser"),
                           "category": (u.get("commerceUserInfo") or {}).get("category"),
                           "followers": int(st["followerCount"]), "total_likes": int(st["heartCount"]),
                           "video_count": int(st["videoCount"])}
        except Exception as e:  # noqa: BLE001
            err = f"{type(e).__name__}: {str(e)[:80]}"
            time.sleep(3)
    return base | {"error": err}


todo = [h for h in want if h not in done]
print(f"{len(want)} unknown handles, {len(todo)} to fetch", flush=True)
with ThreadPoolExecutor(8) as ex, open(OUT, "a", encoding="utf-8") as f:
    for i, r in enumerate(ex.map(one, todo), 1):
        f.write(json.dumps(r, ensure_ascii=False) + "\n")
        f.flush()
        if i % 100 == 0:
            print(i, flush=True)
print("done")
