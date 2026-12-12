"""Fit the cheap model on every clip the agents labelled and save it.
    python train.py   -> /srv/brandfit/tmp/cheap/model.pkl
"""
import pickle

import pipeline as PL
from common import OUTDIR

rows = pickle.load(open(OUTDIR / "table.pkl", "rb"))
m = PL.Model().fit(rows)
m.emb.save()
m.emb.session = None
pickle.dump(m, open(OUTDIR / "model.pkl", "wb"))
print("trained on", len(rows), "clips;", len(m.brands.surface), "brand surfaces;", len(m.nisa_items), "nisa items")
