#!/bin/sh
# detect3 on the compute box, unattended: every 15 minutes, until the given UTC hour,
# refresh the text priors (new transcripts), queue new proposals for the ranking worker,
# and write ranked candidates into the detection files. One run at a time (flock).
#   nohup sh /srv/brandfit/repo-tools/detect3/d3_loop.sh 04:30 >> /srv/brandfit/tmp/detect3/loop.log 2>&1 &
UNTIL=${1:-04:30}
D=/srv/brandfit/repo-tools/detect3
cd /srv/brandfit || exit 1
echo "$$" > tmp/detect3/loop.pid
END=$(date -u -d "$UNTIL" +%s)
[ "$END" -le "$(date -u +%s)" ] && END=$((END + 86400))
while [ "$(date -u +%s)" -lt "$END" ]; do
  echo "== $(date -u +%FT%TZ)"
  flock -n tmp/detect3/loop.lock sh -c "
    nice -n 10 python3 -u $D/d3_text.py | tail -1
    nice -n 10 python3 -u $D/d3_rank.py prep
    nice -n 10 python3 -u $D/d3_build.py"
  sleep 900
done
echo "== loop finished $(date -u +%FT%TZ)"
