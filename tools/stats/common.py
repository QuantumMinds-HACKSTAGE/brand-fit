"""Shared code of tools/stats/bulk.py and tools/stats/update.py.

Both work like tools/download/dl.py: machines share the accounts of tools/download/accounts.txt
through claims on the compute box, reached over ssh with the same key. Results go straight into
the Postgres database `brandfit` on the compute box, also over ssh (psql runs there; no database
port is open and no database client is needed here). Schema: tools/stats/schema.sql.
"""
from __future__ import annotations

import argparse
import base64
import concurrent.futures as cf
import datetime as dt
import json
import os
import random
import re
import shlex
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "download"))
import dl  # noqa: E402  the downloader: Box (ssh to the compute box), yt-dlp install, account list
from dl import Box, log  # noqa: E402

WORKERS = ["luca", "iosif", "vlad", "costi", "david-box", "david-pc", "david-pc2", "david-mac"]
COMMENTS_PER_POST = 20
FAIL_STREAK_STOP = 5   # this many failed requests in a row: TikTok is probably limiting this IP
BATCH = 25             # comment results written to the database per call
PSQL = "psql -X -q -At -v ON_ERROR_STOP=1 -d brandfit"


def now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


def iso(ts: int | None) -> str | None:
    return dt.datetime.fromtimestamp(ts, dt.timezone.utc).isoformat() if ts else None


# --- dependencies -------------------------------------------------------------------------

def ensure_deps() -> None:
    """yt-dlp as in dl.py, plus curl_cffi; then run inside the Python that has both."""
    dl.ensure_ytdlp()
    has = lambda py: subprocess.run([py, "-c", "import curl_cffi"], capture_output=True).returncode == 0  # noqa: E731
    if not has(dl.PY):
        log("installing curl_cffi")
        subprocess.run([dl.PY, "-m", "pip", "install", "-q", "-U", "curl_cffi"], capture_output=True)
        if not has(dl.PY):
            sys.exit(f"Could not install curl_cffi. Run: {dl.PY} -m pip install -U curl_cffi")
    if os.path.realpath(dl.PY) != os.path.realpath(sys.executable):
        sys.exit(subprocess.run([dl.PY, os.path.abspath(sys.argv[0]), *sys.argv[1:]]).returncode)


# --- the database on the compute box, over ssh ---------------------------------------------

def remote(box: Box, command: str, stdin: str | None = None) -> subprocess.CompletedProcess:
    argv = ["bash", "-c", command] if box.local else ["ssh", *box.opts, box.host, command]
    return subprocess.run(argv, input=stdin, capture_output=True, text=True, encoding="utf-8")


def query(box: Box, sql: str) -> list[list[str]]:
    r = remote(box, f"cd /tmp && {PSQL} -F '\t' -c {shlex.quote(sql)}")
    if r.returncode != 0:
        raise RuntimeError(f"database: {r.stderr.strip()[-300:]}")
    return [ln.split("\t") for ln in r.stdout.splitlines() if ln]


def ingest(box: Box, function: str, payload: object) -> bool:
    """Call ingest_stats / ingest_comments with a JSON payload, in one transaction."""
    data = base64.b64encode(json.dumps(payload, ensure_ascii=False).encode()).decode()
    call = f"SELECT {function}(convert_from(decode(p, 'base64'), 'UTF8')::jsonb) FROM _in"
    r = remote(box, f"cd /tmp && {PSQL} -1 -c 'CREATE TEMP TABLE _in (p text)' "
                    f"-c {shlex.quote(chr(92) + 'copy _in FROM pstdin')} -c {shlex.quote(call)}",
               stdin=data + "\n")
    if r.returncode != 0:
        log(f"   database write failed: {r.stderr.strip()[-300:]}")
    return r.returncode == 0


# --- claims: one folder per job; `mkdir` succeeds for exactly one machine (as in dl.py) ------

def claim(box: Box, c: str, worker: str) -> bool:
    r = box.sh(
        f"mkdir -p {os.path.dirname(c)}; "
        f"if [ -e {c}/done ]; then echo done; "
        f"elif mkdir {c} 2>/dev/null; then echo {worker} > {c}/owner; echo mine; "
        f"elif [ \"$(cat {c}/owner 2>/dev/null)\" = {worker} ]; then touch {c}/owner; echo mine; "
        f"elif [ -n \"$(find {c}/owner -mmin +{dl.STALE_MINUTES} 2>/dev/null)\" ]; then "
        f"echo {worker} > {c}/owner; echo mine; else echo taken; fi")
    return r.stdout.strip() == "mine"


def finish(box: Box, c: str, worker: str, complete: bool) -> None:
    # Only the current owner marks or releases: a slow machine must not undo a takeover.
    mine = f"[ \"$(cat {c}/owner 2>/dev/null)\" = {worker} ]"
    box.sh(f"{mine} && touch {c}/done" if complete else f"{mine} && rm -rf {c}")


# --- TikTok requests (no account, no cookies) ------------------------------------------------

def profile(handle: str) -> dict:
    from curl_cffi import requests
    for attempt in range(3):
        try:
            r = requests.get(f"https://www.tiktok.com/@{handle}", impersonate="chrome", timeout=30)
            m = re.search(r'<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>(.*?)</script>', r.text, re.S)
            info = json.loads(m.group(1))["__DEFAULT_SCOPE__"]["webapp.user-detail"]["userInfo"]
            st, user = info.get("statsV2") or info["stats"], info["user"]  # statsV2 holds exact counts
            return {"display_name": user.get("nickname"), "bio": user.get("signature"),
                    "verified": user.get("verified"), "followers": int(st["followerCount"]),
                    "following": int(st["followingCount"]), "total_likes": int(st["heartCount"]),
                    "video_count": int(st["videoCount"])}
        except Exception as e:  # noqa: BLE001  network error, captcha page or changed layout
            log(f"[{handle}] profile failed (try {attempt + 1}/3): {type(e).__name__}: {str(e)[:120]}")
            time.sleep(20 * (attempt + 1))
    raise RuntimeError("profile unavailable")


def list_posts(handle: str, since: int) -> list[dict] | None:
    """Every post since `since`, with its counts; None if listing failed.
    TikTok pages from newest to oldest (15 per page), so listing stops one page past `since`."""
    for attempt in range(3):
        posts, older, seen = [], 0, 0
        with tempfile.TemporaryFile("w+", encoding="utf-8") as err:
            # --lazy-playlist: entries come out as pages arrive, so the listing can stop early
            p = subprocess.Popen([dl.PY, "-m", "yt_dlp", "--no-warnings", "--flat-playlist", "--lazy-playlist",
                                  "-j", f"https://www.tiktok.com/@{handle}"],
                                 stdout=subprocess.PIPE, stderr=err, text=True, encoding="utf-8",
                                 errors="replace", env=dict(os.environ, PYTHONUTF8="1"))
            for line in p.stdout:
                try:
                    e = json.loads(line)
                except ValueError:
                    continue
                if not str(e.get("id", "")).isdigit():
                    continue
                seen += 1
                ts = dl.post_time(e["id"], str(e.get("timestamp")))
                if ts < since:
                    older += 1
                    if older >= 15:
                        break
                    continue
                desc = e.get("description") or ""
                posts.append({
                    "id": e["id"], "posted_at": iso(ts), "duration_s": e.get("duration"),
                    "description": desc, "hashtags": re.findall(r"#(\w+)", desc),
                    "mentions": re.findall(r"@([\w.\-]+)", desc),
                    "sound": {"title": e.get("track"), "author": ", ".join(e.get("artists") or []) or None},
                    "views": e.get("view_count"), "likes": e.get("like_count"),
                    "comments": e.get("comment_count"), "shares": e.get("repost_count"),
                    "saves": e.get("save_count")})
            p.kill()
            code = p.wait()
            err.seek(0)
            message = err.read().strip()[-200:]
        if seen or code == 0:
            return posts
        log(f"[{handle}] listing failed (try {attempt + 1}/3): {message}")
        time.sleep(20 * (attempt + 1))
    return None


def comments(video_id: str) -> dict:
    from curl_cffi import requests
    time.sleep(random.uniform(1, 3))
    r = requests.get("https://www.tiktok.com/api/comment/list/",
                     params={"aweme_id": video_id, "count": COMMENTS_PER_POST, "cursor": 0, "aid": 1988},
                     impersonate="chrome", timeout=30)
    d = r.json()
    if d.get("status_code") != 0:
        raise RuntimeError(f"http {r.status_code}, status_code {d.get('status_code')}")
    # Commenters are private people: no usernames are kept (doc/09).
    return {"video_id": video_id, "taken_at": now_iso(), "total": d.get("total"),
            "comments": [{"text": c.get("text"), "likes": c.get("digg_count"),
                          "replies": c.get("reply_comment_total"), "posted_at": iso(c.get("create_time")),
                          "language": c.get("comment_language")} for c in d.get("comments") or []]}


# --- the two steps for one account -------------------------------------------------------

def do_stats(handle: str, box: Box, since: int) -> bool:
    """Profile and every post since `since`, written to the database as one measurement."""
    since = dl.since_for(handle, since)
    taken_at = now_iso()
    try:
        prof = profile(handle)
    except RuntimeError:
        return False
    posts = list_posts(handle, since)
    if posts is None:
        return False
    ok = ingest(box, "ingest_stats", {"handle": handle, "taken_at": taken_at, "since": iso(since),
                                     "profile": prof, "posts": posts})
    log(f"[{handle}] {prof['followers']} followers, {len(posts)} posts" + ("" if ok else ": DATABASE WRITE FAILED"))
    return ok


def do_comments(handle: str, box: Box, since: int, claim_dir: str, a: argparse.Namespace,
                min_age_hours: float = 0) -> bool:
    """First page of comments for every post since `since` that has none yet, once per post."""
    since = dl.since_for(handle, since)
    rows = query(box, "SELECT v.id, coalesce(v.metrics->>'comments', '') FROM videos v "
                      "JOIN influencers i ON i.id = v.influencer_id "
                      f"WHERE i.platform = 'tiktok' AND i.handle = '{handle}' AND v.comments_fetched_at IS NULL "
                      f"AND v.posted_at >= to_timestamp({since}) "
                      f"AND v.posted_at <= now() - interval '{min_age_hours:g} hours' "
                      "ORDER BY v.posted_at DESC")
    if a.limit:
        rows = rows[:a.limit]
    if not rows:
        return True
    log(f"[{handle}] comments for {len(rows)} posts")
    saved, failed, streak, pending = 0, 0, 0, []

    def flush() -> None:
        nonlocal saved, pending
        if pending and ingest(box, "ingest_comments", pending):
            saved += len(pending)
            box.sh(f"touch {claim_dir}/owner")  # still alive: keep the claim
        pending = []

    def one(row: list[str]) -> dict:
        if row[1] == "0":  # TikTok reports no comments: nothing to ask for
            return {"video_id": row[0], "taken_at": now_iso(), "total": 0, "comments": []}
        return comments(row[0])

    with cf.ThreadPoolExecutor(a.jobs) as pool:
        futures = {pool.submit(one, r): r[0] for r in rows}
        for fut in cf.as_completed(futures):
            try:
                pending.append(fut.result())
                streak = 0
            except Exception as e:  # noqa: BLE001  one bad post must not stop the account
                failed += 1
                streak += 1
                log(f"[{handle}] {futures[fut]} comments FAILED: {type(e).__name__}: {str(e)[:120]}")
                if streak >= FAIL_STREAK_STOP:
                    log(f"[{handle}] {streak} failures in a row: TikTok may be limiting this IP. "
                        "Stopping; run again later, with --jobs 1.")
                    for f in futures:
                        f.cancel()
                    break
                continue
            if len(pending) >= BATCH:
                flush()
    flush()
    log(f"[{handle}] comments: {saved} saved, {failed} failed")
    return failed == 0 and saved == len(rows) and not a.limit


def run_jobs(box: Box, a: argparse.Namespace, claims_root: str, since: int, min_age_hours: float = 0) -> None:
    """Stats for every account first, then comments, each account claimed by one machine."""
    for phase in ("stats", "comments"):
        tried: set[str] = set()
        while True:
            pool = [h for h in ([a.only] if a.only else dl.accounts()) if h not in tried]
            random.shuffle(pool)  # machines that start together spread out
            c_of = lambda h: f"{claims_root}/{phase}/{h}"  # noqa: E731
            handle = next((h for h in pool if claim(box, c_of(h), a.worker)), None)
            if handle is None:
                break
            tried.add(handle)
            if not re.fullmatch(r"[a-z0-9._]+", handle):
                log(f"[{handle}] skipped: unexpected characters in the handle")
                finish(box, c_of(handle), a.worker, complete=False)
                continue
            ok = (do_stats(handle, box, since) if phase == "stats"
                  else do_comments(handle, box, since, c_of(handle), a, min_age_hours))
            finish(box, c_of(handle), a.worker, complete=ok)
        log(f"no {phase} work left for this machine")


# --- command line --------------------------------------------------------------------------

def parser(doc: str) -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(description=doc, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", nargs="?", default="run", choices=["run", "status"])
    ap.add_argument("--worker", choices=WORKERS, help="your name")
    ap.add_argument("--host", default=dl.DEFAULT_HOST)
    ap.add_argument("--key", default=str(dl.DEFAULT_KEY), help="private key; ssh defaults if missing")
    ap.add_argument("--local", action="store_true", default=socket.gethostname() == dl.BOX_HOSTNAME,
                    help="running on the compute box itself (detected automatically)")
    ap.add_argument("--jobs", type=int, default=2, help="comment requests in parallel")
    ap.add_argument("--limit", type=int, default=0, help="comments for at most N posts per account (testing)")
    ap.add_argument("--only", help="work on this single account (testing)")
    return ap


def start(a: argparse.Namespace) -> Box:
    if a.cmd == "run":
        if not a.worker:
            sys.exit(f"--worker is required: one of {', '.join(WORKERS)}")
        ensure_deps()
    box = Box(a.host, Path(a.key) if a.key else None, a.local)
    box.check()
    return box


def status(box: Box, claims_root: str) -> None:
    rows = {r[0]: r[1:] for r in query(box, """
        SELECT i.handle, coalesce(i.followers::text, '-'), count(v.id), count(v.comments_fetched_at),
               coalesce(to_char((SELECT max(taken_at) FROM influencer_snapshots s WHERE s.influencer_id = i.id)
                                AT TIME ZONE 'UTC', 'DD.MM HH24:MI'), '-')
        FROM influencers i LEFT JOIN videos v ON v.influencer_id = i.id
        WHERE i.platform = 'tiktok' GROUP BY i.id""")}
    claims = {}
    for ln in box.sh(f"for p in stats comments; do for d in {claims_root}/$p/*/; do [ -d \"$d\" ] || continue; "
                     "echo \"$p $(basename $d) $(cat $d/owner 2>/dev/null) "
                     "$([ -e $d/done ] && echo done || echo running)\"; done; done").stdout.splitlines():
        p = ln.split()
        if len(p) == 4:
            claims[(p[0], p[1])] = f"{p[3]} {p[2]}"
    print(f"{'account':26}{'followers':>11}{'posts':>7}{'comments':>10}{'measured UTC':>14}  stats / comments")
    for h in dl.accounts():
        f, n, c, t = rows.get(h, ("-", "0", "0", "-"))
        print(f"{h:26}{f:>11}{n:>7}{c:>10}{t:>14}  "
              f"{claims.get(('stats', h), 'waiting')} / {claims.get(('comments', h), 'waiting')}")
