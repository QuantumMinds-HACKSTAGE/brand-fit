#!/usr/bin/env python3
"""Put back to `candidate` the detections a reviewer rejected without seeing any image.

The label client used to tell reviewers to reject an item whose small detector frame was
missing, even when the full-size cut was there. Those verdicts say nothing about the clip.
Their lines are moved from log/labels.jsonl to log/labels_unseen.jsonl so `replay` does not
bring them back. Run with --apply to write; without it, only counts.
"""
import json, os, re, sys, collections, shutil, tempfile
ROOT = "/srv/brandfit"
LOG = ROOT + "/log/labels.jsonl"
RX = re.compile(r"(cadrul? .{0,40}(nu a putut|nu s-a putut|lips|indisponibil|nu a fost|nu s-a înc|nu este disponibil|nu e disponibil)"
                r"|frame .{0,30}(missing|could not|not available|unavailable)|fără cadru|imagin\w* .{0,30}(lips|indisponibil|nu a putut))", re.I)
apply = "--apply" in sys.argv
keep, drop = [], []
for line in open(LOG, encoding="utf-8"):
    d = json.loads(line)
    if d.get("status") == "rejected" and re.match(r"g\d+$", d.get("labeler", "")) and RX.search(d.get("description") or ""):
        drop.append((line, d))
    else:
        keep.append(line)
print(len(drop), "unseen rejections", dict(collections.Counter(d["labeler"] for _, d in drop)),
      dict(collections.Counter(d["category"] for _, d in drop)))
for _, d in drop[:60]:
    print("  ", d["id"], "|", (d.get("description") or "")[:90])
if not apply:
    sys.exit(0)
shutil.copy2(LOG, LOG + ".bak-before-unseen-reset")
done = 0
for _, d in drop:
    p = os.path.join(ROOT, d["file"])
    doc = json.load(open(p, encoding="utf-8"))
    for x in doc["detections"]:
        if x.get("id") == d["id"] and x.get("status") == "rejected" and x.get("labeled_by") == d["labeled_by"]:
            x["status"] = "candidate"
            for k in ("labeled_by",):
                x.pop(k, None)
            x["description"] = None
            done += 1
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(p))
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)
    os.replace(tmp, p)
with open(ROOT + "/log/labels_unseen.jsonl", "a", encoding="utf-8") as f:
    f.writelines(l for l, _ in drop)
fd, tmp = tempfile.mkstemp(dir=ROOT + "/log")
with os.fdopen(fd, "w", encoding="utf-8") as f:
    f.writelines(keep)
os.replace(tmp, LOG)
print("reset", done, "detections to candidate")
