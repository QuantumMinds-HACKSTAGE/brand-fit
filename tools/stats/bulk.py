#!/usr/bin/env python3
"""All TikTok metadata of the last three months, once, straight into the database. Like dl.py:

    python tools/stats/bulk.py --worker <luca|iosif|vlad|costi>
    python tools/stats/bulk.py status

Takes the next free account from tools/download/accounts.txt and writes to the database
`brandfit` on the compute box: the profile (followers, following, total likes, posts, bio) and
every post since --since with its description and counts (views, likes, comments, shares,
saves). This is state 0. When every account has its stats, machines go on with comments: the
first page (20 most relevant) of every post, without usernames. Any number of machines at once;
stop and start again at any time. Afterwards, tools/stats/update.py keeps the data current.
"""
from __future__ import annotations

import datetime as dt

import common
import dl

if __name__ == "__main__":
    ap = common.parser(__doc__)
    ap.add_argument("--since", default=dl.DEFAULT_SINCE, help="YYYY-MM-DD, UTC")
    a = ap.parse_args()
    box = common.start(a)
    claims_root = f"{dl.ROOT}/stats/claims/bulk"
    if a.cmd == "status":
        common.status(box, claims_root)
    else:
        since = int(dt.datetime.strptime(a.since, "%Y-%m-%d").replace(tzinfo=dt.timezone.utc).timestamp())
        common.log(f"bulk: worker={a.worker} since={a.since} jobs={a.jobs}")
        common.run_jobs(box, a, claims_root, since)
        common.log("finished. Run the same command again to retry what failed.")
