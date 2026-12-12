#!/bin/sh
# detect3 progress in one screen: ranking queue, detect2 scan of new clips, candidates per category.
cd /srv/brandfit || exit 1
D=/srv/brandfit/repo-tools/detect3
echo "== ranking (GPU workers: pc-d3 on David's PC, rxz-d3 on RXZPC after its scan)"
python3 $D/d3_rank.py status
echo "== detect2 object scan (new clips)"
timeout 120 python3 repo-tools/detect2/det2_queue.py status 2>/dev/null | sed -n 1,2p
echo "== loop"
tail -n 12 tmp/detect3/loop.log 2>/dev/null | grep -v '^ *$' | tail -n 6
echo "== detect3 candidates in detections/ (status per category; probe items included)"
python3 - <<'EOF'
import json, glob, collections
c = collections.Counter()
for f in glob.glob("detections/tiktok/*/*.json"):
    try:
        doc = json.load(open(f))
    except Exception:
        continue
    for d in doc.get("detections") or []:
        if str(d.get("detector") or "").startswith("d3"):
            c[(d["category"], d.get("status"))] += 1
cats = sorted({k[0] for k in c})
print(f"{'category':16} {'candidate':>9} {'confirmed':>9} {'rejected':>9}")
for k in cats:
    print(f"{k:16} {c[(k,'candidate')]:9} {c[(k,'confirmed')]:9} {c[(k,'rejected')]:9}")
EOF
