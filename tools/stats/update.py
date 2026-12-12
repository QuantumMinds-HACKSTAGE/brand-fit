#!/usr/bin/env python3
"""Every hour, the last week of TikTok data, straight into the database. Like dl.py:

    python tools/stats/update.py --worker <luca|iosif|vlad|costi>          # every hour, until Ctrl+C
    python tools/stats/update.py --worker <luca|iosif|vlad|costi> --once   # only the current hour
    python tools/stats/update.py status

Each hour (UTC) is a round, the same on every machine. In each round every account of
tools/download/accounts.txt is measured once, by whichever machine claims it first: the profile
and every post of the last --days days, with its counts, added to the database as a new
measurement. Then comments for posts that have none yet and are at least --comments-after hours
old, so they have had time to collect comments. Run tools/stats/bulk.py first.
"""
from __future__ import annotations

import calendar
import random
import time

import common
import dl

if __name__ == "__main__":
    ap = common.parser(__doc__)
    ap.add_argument("--days", type=float, default=7, help="posts of the last N days are measured")
    ap.add_argument("--comments-after", type=float, default=24, help="hours a post must be online before its comments are taken")
    ap.add_argument("--once", action="store_true", help="only the current round, then stop")
    ap.add_argument("--full-hour", type=int, default=None,
                    help="UTC hour of the daily full round: every post since --full-since is measured")
    ap.add_argument("--full-since", default="2026-09-12", help="start date of the daily full round")
    a = ap.parse_args()
    box = common.start(a)
    start = lambda: int(time.time()) // 3600 * 3600  # noqa: E731  the current round
    claims_root = lambda s: f"{dl.ROOT}/stats/claims/update/{time.strftime('%Y%m%dT%H', time.gmtime(s))}"  # noqa: E731
    if a.cmd == "status":
        common.status(box, claims_root(start()))
    else:
        common.log(f"update: worker={a.worker} days={a.days:g} jobs={a.jobs}")
        while True:
            s = start()
            common.log(f"round {time.strftime('%Y-%m-%d %H:00 UTC', time.gmtime(s))}")
            full = a.full_hour is not None and time.gmtime(s).tm_hour == a.full_hour
            since = (calendar.timegm(time.strptime(a.full_since, "%Y-%m-%d"))
                     if full else int(s - a.days * 86400))
            if full:
                common.log(f"daily full round: every post since {a.full_since}")
            common.run_jobs(box, a, claims_root(s), since, a.comments_after)
            if a.once:
                break
            wait = s + 3600 - time.time() + random.uniform(0, 120)
            common.log(f"next round in {wait / 60:.0f} min")
            time.sleep(max(0.0, wait))
