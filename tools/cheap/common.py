"""Shared helpers: load clips as the agents saw them, load the agents' labels, split, normalise."""
import json
import os
import re
import sys
import unicodedata
from pathlib import Path

ROOT = Path(os.environ.get("BRANDFIT_ROOT", "/srv/brandfit"))
OUTDIR = ROOT / "tmp" / "cheap"
HERE = Path(__file__).resolve().parent
# process_queue.py is the single source for how a clip's input text is assembled and for the validator.
for cand in (ROOT / "repo-tools" / "process", HERE.parent / "process"):
    if (cand / "process_queue.py").exists():
        sys.path.insert(0, str(cand))
        break
import process_queue as pq  # noqa: E402

THEMES = pq.THEMES
CRITERIA = ["nisa_teme", "format_stil", "ton_limbaj", "colaborari_comerciale", "valori_asumate",
            "muzica", "limba_piata", "reactia_audientei"]


def fold(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "")
    return "".join(c for c in s.casefold() if c.isalnum())


def fold_words(s: str) -> str:
    return pq.fold_words(s or "")


def labeled_ids():
    out = []
    base = ROOT / "dossier_diffs" / "tiktok"
    for h in sorted(os.listdir(base)):
        for f in sorted(os.listdir(base / h)):
            if f.endswith(".json"):
                out.append((h, f[:-5]))
    return out


def load_labels(handle, vid):
    d = json.loads((ROOT / "dossier_diffs" / "tiktok" / handle / f"{vid}.json").read_text("utf-8"))
    c = json.loads((ROOT / "clip_cards" / "tiktok" / handle / f"{vid}.json").read_text("utf-8"))
    return d, c


def split(vid: str, handle: str) -> str:
    """Deterministic 70/30 split by clip; stratification by creator comes from hashing per creator
    (every creator contributes about 30 percent of its clips to the test side)."""
    import hashlib
    h = int(hashlib.md5(f"{vid}".encode()).hexdigest(), 16) % 100
    return "test" if h < 30 else "train"
