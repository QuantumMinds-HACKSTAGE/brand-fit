#!/usr/bin/env python3
"""Distributed TikTok downloader for brand-fit.

Run it and leave it running next to your own work:

    python tools/download/dl.py --worker <your name>

It takes the next free account from accounts.txt, downloads every post of the
last three months, uploads each one to the compute box, then takes the next
account, until nothing is left. Any number of machines can run it at the same
time; they share the work through claims kept on the compute box. It can be
stopped and started again at any time: a clip that is already on the compute
box is never downloaded twice.

    python tools/download/dl.py status     # progress per account and per person

Needs Python 3.9+ and the OpenSSH client (ssh, scp), with your key authorised
on the compute box (doc/11-infrastructura.md). yt-dlp is installed on first run.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import datetime as dt
import getpass
import json
import os
import random
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ACCOUNTS = HERE / "accounts.txt"
DEFAULT_HOST = "root@195.201.29.65"
DEFAULT_KEY = Path.home() / ".ssh" / "brandfit"
BOX_HOSTNAME = "researchbox"
ROOT = "/srv/brandfit"
DEFAULT_SINCE = "2026-09-12"  # three months before the hackathon; same for everyone
# The 1080p variant carries 64 kbps audio, the smaller ones 32 kbps (see doc/13).
FORMAT = "b[height>=1000]/b"
STALE_MINUTES = 30  # a claim with no activity for this long may be taken over

print_lock = threading.Lock()


def log(msg: str) -> None:
    with print_lock:
        print(time.strftime("%H:%M:%S"), msg, flush=True)


class Box:
    """The compute box: reached over ssh, or used directly when the script runs on it."""

    def __init__(self, host: str, key: Path | None, local: bool):
        self.host, self.local = host, local
        self.opts = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=20",
                     "-o", "StrictHostKeyChecking=accept-new"]
        if key and key.exists():
            self.opts += ["-i", str(key), "-o", "IdentitiesOnly=yes"]

    def sh(self, command: str) -> subprocess.CompletedProcess:
        argv = ["bash", "-c", command] if self.local else ["ssh", *self.opts, self.host, command]
        return subprocess.run(argv, capture_output=True, text=True)

    def check(self) -> None:
        r = self.sh(f"mkdir -p {ROOT}/incoming {ROOT}/claims {ROOT}/log && echo ok")
        if r.stdout.strip() != "ok":
            sys.exit(f"Cannot reach the compute box ({self.host}):\n{r.stderr.strip()}\n"
                     "Check that your public key was added (doc/11-infrastructura.md).")

    def put(self, files: list[Path], folder: str) -> bool:
        if self.sh(f"mkdir -p {folder}").returncode != 0:
            return False
        if self.local:
            for f in files:
                shutil.copy2(f, Path(folder) / f.name)
            return True
        r = subprocess.run(["scp", "-q", *self.opts, *map(str, files), f"{self.host}:{folder}/"],
                           capture_output=True, text=True)
        if r.returncode != 0:
            log(f"   scp failed: {r.stderr.strip()[:200]}")
        return r.returncode == 0

    # --- claims: one folder per account; `mkdir` succeeds for exactly one machine ---

    def claim(self, handle: str, worker: str) -> bool:
        """Take an account. True if it is ours: free, already ours, or abandoned."""
        c = f"{ROOT}/claims/{handle}"
        r = self.sh(
            f"if [ -e {c}/done ]; then echo done; "
            f"elif mkdir {c} 2>/dev/null; then echo {worker} > {c}/owner; echo mine; "
            f"elif [ \"$(cat {c}/owner 2>/dev/null)\" = {worker} ]; then touch {c}/owner; echo mine; "
            f"elif [ -n \"$(find {c}/owner -mmin +{STALE_MINUTES} 2>/dev/null)\" ]; then "
            f"echo {worker} > {c}/owner; echo mine; else echo taken; fi")
        return r.stdout.strip() == "mine"

    def finish(self, handle: str, complete: bool, worker: str) -> None:
        c = f"{ROOT}/claims/{handle}"
        # An incomplete account is released, so any machine can retry what is missing.
        # Only the current owner may release it: after a takeover the claim belongs
        # to another machine and must stay.
        self.sh(f"touch {c}/done" if complete else
                f"[ \"$(cat {c}/owner 2>/dev/null)\" = {worker} ] && rm -rf {c}")

    def existing_ids(self, handle: str) -> set[str]:
        r = self.sh(f"ls -1 {ROOT}/meta/tiktok/{handle}/ 2>/dev/null")
        # `.skipped` marks a post that cannot be downloaded (deleted, private, no video).
        return {n.rsplit(".", 1)[0] for n in r.stdout.split()
                if n.endswith((".json", ".skipped")) and not n.startswith("_")}


PY = sys.executable  # the Python that has yt-dlp; replaced by ensure_ytdlp() if needed
VENV = Path.home() / ".brandfit-dl-venv"


def has_ytdlp(python: str) -> bool:
    return subprocess.run([python, "-c", "import yt_dlp"], capture_output=True).returncode == 0


def pip_install(python: str, *extra: str) -> bool:
    """Install yt-dlp, with browser impersonation if that builds, plain otherwise."""
    for pkg in ("yt-dlp[default,curl-cffi]", "yt-dlp"):
        r = subprocess.run([python, "-m", "pip", "install", "-q", "-U", *extra, pkg],
                           capture_output=True, text=True)
        if r.returncode == 0:
            return True
    return False


def ensure_ytdlp() -> None:
    """Find or install yt-dlp. Tries: this Python, a private virtual environment
    (needed where the system Python refuses pip, as on Ubuntu and Homebrew), then
    a per-user install."""
    global PY
    venv_py = VENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    for candidate in (sys.executable, str(venv_py)):
        if Path(candidate).exists() and has_ytdlp(candidate):
            PY = candidate
            return
    log("installing yt-dlp (first run)")
    if pip_install(sys.executable) and has_ytdlp(sys.executable):
        return
    if subprocess.run([sys.executable, "-m", "venv", str(VENV)],
                      capture_output=True).returncode == 0 and pip_install(str(venv_py)):
        PY = str(venv_py)
        return
    if pip_install(sys.executable, "--user", "--break-system-packages") and has_ytdlp(sys.executable):
        return
    sys.exit("Could not install yt-dlp automatically. Install it by hand, then run again:\n"
             "  Ubuntu/Debian:  apt install -y python3-venv   (then re-run this script)\n"
             "  anywhere:       python -m pip install -U \"yt-dlp[default,curl-cffi]\"")


def ytdlp(*args: str, timeout: int = 1800) -> subprocess.CompletedProcess:
    env = dict(os.environ, PYTHONUTF8="1")
    return subprocess.run([PY, "-m", "yt_dlp", "--no-warnings", *args],
                          capture_output=True, text=True, encoding="utf-8",
                          errors="replace", env=env, timeout=timeout)


def post_time(video_id: str, reported: str) -> int:
    """Upload time of a post. TikTok ids hold the timestamp in their high bits,
    which covers posts where the listing reports no date."""
    try:
        return int(float(reported))
    except ValueError:
        return int(video_id) >> 32


def list_account(handle: str, since: int) -> list[dict] | None:
    """All posts of an account uploaded at or after `since`; None if listing failed."""
    for attempt in range(3):
        r = ytdlp("--flat-playlist", "--print", "%(id)s\t%(timestamp)s\t%(duration)s",
                  f"https://www.tiktok.com/@{handle}")
        rows = [ln.split("\t") for ln in r.stdout.splitlines() if ln.count("\t") == 2]
        if rows:
            break
        log(f"[{handle}] listing failed (try {attempt + 1}/3): {r.stderr.strip()[-200:]}")
        time.sleep(20 * (attempt + 1))
    else:
        return None
    posts = []
    for vid, ts, dur in rows:
        if vid.isdigit() and (t := post_time(vid, ts)) >= since:
            posts.append({"id": vid, "timestamp": t,
                          "duration": None if dur == "NA" else float(dur)})
    log(f"[{handle}] {len(rows)} posts listed, {len(posts)} since cutoff")
    return posts


def fetch_one(handle: str, post: dict, workdir: Path, box: Box, worker: str) -> str:
    """Download one post and upload it. Returns 'ok' or a short error."""
    vid = post["id"]
    time.sleep(random.uniform(1, 3))
    r = ytdlp("-f", FORMAT, "--write-info-json", "--retries", "5", "--extractor-retries", "5",
              "--socket-timeout", "30", "-o", str(workdir / f"{vid}.%(ext)s"),
              f"https://www.tiktok.com/@{handle}/video/{vid}")
    media = [f for f in workdir.glob(f"{vid}.*")
             if not f.name.endswith((".info.json", ".part", ".ytdl"))]
    info = workdir / f"{vid}.info.json"
    if r.returncode != 0 or not media or not info.exists():
        # Second try with any format: photo posts have no 1080p variant.
        r = ytdlp("-f", "b", "--write-info-json", "--retries", "5", "--extractor-retries", "5",
                  "--socket-timeout", "30", "-o", str(workdir / f"{vid}.%(ext)s"),
                  f"https://www.tiktok.com/@{handle}/video/{vid}")
        media = [f for f in workdir.glob(f"{vid}.*")
                 if not f.name.endswith((".info.json", ".part", ".ytdl"))]
    if r.returncode != 0 or not media or not info.exists():
        err = (r.stderr.strip().splitlines() or ["no file produced"])[-1][:200]
        network = ("resolve", "connect", "timed out", "reset", "HTTP Error 5", "429", "curl:")
        if not any(w.lower() in err.lower() for w in network):
            # Not a network problem: the post itself cannot be fetched. Record it so the
            # account can complete instead of being retried forever.
            mdir = f"{ROOT}/meta/tiktok/{handle}"
            box.sh(f"mkdir -p {mdir} && echo {json.dumps(err)!r} > {mdir}/{vid}.skipped")
            return "skipped: " + err
        return err
    size = sum(f.stat().st_size for f in media)

    # Stage first, then move into place, so a half-copied file is never seen as done.
    # The metadata file is moved last: its presence is what marks a clip as finished.
    staging = f"{ROOT}/incoming/{worker}/{handle}"
    vdir, mdir = f"{ROOT}/videos/tiktok/{handle}", f"{ROOT}/meta/tiktok/{handle}"
    if not box.put([*media, info], staging):
        return "upload failed"
    moves = " && ".join(f"mv -f {staging}/{m.name} {vdir}/{m.name}" for m in media)
    r = box.sh(f"mkdir -p {vdir} {mdir} && {moves} && "
               f"mv -f {staging}/{info.name} {mdir}/{vid}.json && "
               f"echo \"$(date +%s)\t{handle}\t{vid}\t{size}\t{post['duration'] or 0}\" "
               f">> {ROOT}/log/{worker}.tsv && touch {ROOT}/claims/{handle}/owner")
    if r.returncode != 0:
        return f"remote move failed: {r.stderr.strip()[:150]}"
    for f in [*media, info]:
        f.unlink(missing_ok=True)
    return "ok"


def do_account(handle: str, a: argparse.Namespace, box: Box, since: int) -> tuple[int, int]:
    """Download one claimed account. Returns (uploaded, failed)."""
    since = since_for(handle, since)
    posts = list_account(handle, since)
    if posts is None:
        box.finish(handle, complete=False, worker=a.worker)
        return 0, 1
    workdir = Path(a.workdir).expanduser() / handle
    workdir.mkdir(parents=True, exist_ok=True)
    # The list of expected posts goes to the compute box, so completeness can be checked there.
    manifest = workdir / "_manifest.json"
    manifest.write_text(json.dumps({"handle": handle, "since": a.since, "worker": a.worker,
                                    "listed_at": int(time.time()), "posts": posts}),
                        encoding="utf-8")
    box.put([manifest], f"{ROOT}/meta/tiktok/{handle}")

    done = box.existing_ids(handle)
    todo = [p for p in posts if p["id"] not in done]
    already = len(posts) - len(todo)
    if a.limit:
        todo = todo[:a.limit]
    log(f"[{handle}] {already} already on the compute box, {len(todo)} to download")

    ok = failed = 0
    with cf.ThreadPoolExecutor(a.jobs) as pool:
        futures = {pool.submit(fetch_one, handle, p, workdir, box, a.worker): p for p in todo}
        for n, fut in enumerate(cf.as_completed(futures), 1):
            vid = futures[fut]["id"]
            try:
                result = fut.result()
            except Exception as e:  # noqa: BLE001  one bad clip must not stop the run
                result = f"{type(e).__name__}: {e}"
            if result == "ok":
                ok += 1
                log(f"[{handle}] {n}/{len(todo)} {vid} ok")
            elif result.startswith("skipped"):
                log(f"[{handle}] {n}/{len(todo)} {vid} {result}")
            else:
                failed += 1
                log(f"[{handle}] {n}/{len(todo)} {vid} FAILED: {result}")
    box.finish(handle, complete=(failed == 0 and not a.limit), worker=a.worker)
    return ok, failed


def accounts() -> list[str]:
    lines = ACCOUNTS.read_text(encoding="utf-8").split()
    return [h.lstrip("@").lower() for h in lines if not h.startswith("#")]


def since_for(handle: str, since: int) -> int:
    """The cutoff for one account: `since`, or the later date given in accounts_since.txt.

    accounts_since.txt has lines `handle YYYY-MM-DD` for accounts that are followed only from
    that date on (the accounts added on 2026-12-13 are followed from 2026-11-29)."""
    f = HERE / "accounts_since.txt"
    if not f.exists():
        return since
    for line in f.read_text(encoding="utf-8").splitlines():
        p = line.split()
        if len(p) == 2 and not line.startswith("#") and p[0].lstrip("@").lower() == handle.lower():
            own = int(dt.datetime.strptime(p[1], "%Y-%m-%d").replace(tzinfo=dt.timezone.utc).timestamp())
            return max(since, own)
    return since


def cmd_run(a: argparse.Namespace) -> None:
    ensure_ytdlp()
    since = int(dt.datetime.strptime(a.since, "%Y-%m-%d")
                .replace(tzinfo=dt.timezone.utc).timestamp())
    box = Box(a.host, Path(a.key) if a.key else None, a.local)
    box.check()
    log(f"worker={a.worker} since={a.since} jobs={a.jobs}")
    ok = failed = rounds = 0
    tried: set[str] = set()
    while True:
        # Start at a random point so machines that begin together spread out.
        pool = [h for h in ([a.only] if a.only else accounts()) if h not in tried]
        random.shuffle(pool)
        handle = next((h for h in pool if box.claim(h, a.worker)), None)
        if handle is None:
            break
        tried.add(handle)
        o, f = do_account(handle, a, box, since)
        ok, failed, rounds = ok + o, failed + f, rounds + 1
    log(f"finished: {rounds} accounts handled here, {ok} clips uploaded, {failed} failed")
    if failed:
        log("Run the same command again to retry what failed.")


def cmd_status(a: argparse.Namespace) -> None:
    box = Box(a.host, Path(a.key) if a.key else None, a.local)
    script = (
        f"cd {ROOT}/meta/tiktok 2>/dev/null && for d in */; do h=${{d%/}}; "
        "n=$(ls $h | grep -vc '^_'); "
        "e=$(python3 -c \"import json,sys;print(len(json.load(open(sys.argv[1]))['posts']))\" "
        "$h/_manifest.json 2>/dev/null || echo '?'); echo \"A $h $n $e\"; done; "
        f"cd {ROOT}/claims 2>/dev/null && for d in */; do h=${{d%/}}; "
        "echo \"C $h $(cat $h/owner 2>/dev/null) $([ -e $h/done ] && echo done || echo running)\"; done; "
        f"cd {ROOT}/log 2>/dev/null && for f in *.tsv; do "
        "awk -F'\\t' -v w=${f%.tsv} '{n++; b+=$4; s+=$5} END {print \"W\", w, n, b, s}' $f; done")
    have, claims, workers = {}, {}, []
    for ln in box.sh(script).stdout.splitlines():
        p = ln.split()
        if p[0] == "A":
            have[p[1]] = (p[2], p[3])
        elif p[0] == "C" and len(p) == 4:
            claims[p[1]] = (p[2], p[3])
        elif p[0] == "W":
            workers.append((p[1], int(p[2]), float(p[3]), float(p[4])))

    print(f"{'account':26}{'state':10}{'done':>6}{'expected':>10}  worker")
    for h in accounts():
        n, e = have.get(h, ("0", "?"))
        owner, state = claims.get(h, ("", "waiting"))
        print(f"{h:26}{state:10}{n:>6}{e:>10}  {owner}")
    print(f"\n{'worker':30}{'clips':>7}{'GB':>8}{'audio h':>9}")
    for w, n, b, s in sorted(workers, key=lambda x: -x[1]):
        print(f"{w:30}{n:>7}{b / 1e9:>8.2f}{s / 3600:>9.1f}")


def main() -> None:
    default_worker = re.sub(r"[^a-z0-9_-]+", "-",
                            f"{getpass.getuser()}-{socket.gethostname()}".lower()).strip("-")
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", nargs="?", default="run", choices=["run", "status"])
    ap.add_argument("--worker", default=default_worker,
                    help="your name, shown in status: vlad, iosif, luca, costi, "
                         f"david-pc, david-box, david-mac (default: {default_worker})")
    ap.add_argument("--host", default=DEFAULT_HOST)
    ap.add_argument("--key", default=str(DEFAULT_KEY), help="private key; ssh defaults if missing")
    ap.add_argument("--local", action="store_true",
                    default=socket.gethostname() == BOX_HOSTNAME,
                    help="running on the compute box itself (detected automatically)")
    ap.add_argument("--since", default=DEFAULT_SINCE, help="YYYY-MM-DD, UTC")
    ap.add_argument("--jobs", type=int, default=3, help="clips downloaded in parallel")
    ap.add_argument("--limit", type=int, default=0, help="at most N clips per account (testing)")
    ap.add_argument("--only", help="work on this single account (testing)")
    ap.add_argument("--workdir", default=str(Path.home() / "brandfit-dl"),
                    help="local temporary folder")
    a = ap.parse_args()
    a.worker = re.sub(r"[^a-z0-9_-]+", "-", a.worker.lower()).strip("-")
    (cmd_status if a.cmd == "status" else cmd_run)(a)


if __name__ == "__main__":
    main()
