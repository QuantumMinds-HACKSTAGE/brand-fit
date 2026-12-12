"""Step 0: one pickle with every labelled clip (as the agents saw it) and its labels, for the experiments.
    python build_table.py   -> /srv/brandfit/tmp/cheap/table.pkl
"""
import pickle
from common import *

rows = []
for h, v in labeled_ids():
    clip = pq.build_clip(h, v)
    if clip is None:
        continue
    d, c = load_labels(h, v)
    rows.append({"handle": h, "vid": v, "clip": clip, "diff": d, "card": c, "split": split(v, h)})
OUTDIR.mkdir(parents=True, exist_ok=True)
pickle.dump(rows, open(OUTDIR / "table.pkl", "wb"))
print(len(rows), "clips;", sum(r["split"] == "test" for r in rows), "test")
