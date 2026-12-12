"""Label clips with the cheap path. Input: a list of clip ids (one per line, `id` or `handle/id`).
Output (never in dossier_diffs/ or clip_cards/): <out>/dossier_diffs/tiktok/<handle>/<id>.json and
<out>/clip_cards/tiktok/<handle>/<id>.json, in the same shapes the agents' submit step writes, so `finalize` can read them
after the folder is copied over; plus <out>/routing.jsonl: the clips that still need a model, and why.

    python run.py ids.txt --out /srv/brandfit/tmp/cheap/out [--model /srv/brandfit/tmp/cheap/model.pkl]

Every update carries `method` (rule:*, dict, clf, clf+template, lexicon); `model` is `cheap-v1`, never an agent name.
Every quote is checked by process_queue.check_clip (verbatim in the clip's own text); what fails is dropped and logged.
"""
import argparse
import json
import os
import pickle
import sys
from pathlib import Path

import numpy as np

from records import build_records
import pipeline as PL  # noqa: F401  (needed to unpickle the model)
from common import OUTDIR, ROOT, THEMES, pq



def find_handle(vid: str) -> str | None:
    base = ROOT / "meta" / "tiktok"
    for d in os.scandir(base):
        if d.is_dir() and os.path.exists(os.path.join(d.path, vid + ".json")):
            return d.name
    return None


def route_reasons(entry, clip, model, flag_entry):
    # entry: the kept records; flag_entry: high-recall theme candidates
    """Why a clip should still go to a model (empty list: the cheap labels stand)."""
    why = []
    if flag_entry["themes"]:
        why.append("tema de risc posibilă: " + ",".join(t["theme"] for t in flag_entry["themes"]))
    brands = [u for u in entry["updates"] if u["criterion_id"] == "colaborari_comerciale"]
    marks = __import__("rules").ad_markers(clip)
    if (marks["label"] or marks["hashtag"] or marks["code"] or marks["paid_by"] or marks["partner"]) and not brands:
        why.append("marcaj de reclamă fără brand cunoscut")
    if marks["code"] and brands and not any(u.get("promoted") for u in brands):
        why.append("cod promoțional dar brandul nu e socotit promovat")
    for u in brands:
        if u.get("promoted_uncertain"):
            why.append("promovat nesigur: " + u["item"])
    unknown_tags = [h for h in clip["mentions"] if h in (clip["caption"] or "")]
    if unknown_tags and not brands and (marks["label"] or marks["hashtag"]):
        why.append("conturi taguite într-un clip marcat ca reclamă")
    return why


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("ids")
    ap.add_argument("--out", default=str(OUTDIR / "out"))
    ap.add_argument("--model", default=str(OUTDIR / "model.pkl"))
    ap.add_argument("--keep-all", action="store_true",
                    help="no precision thresholds: keep every candidate at the F1 operating point (all marked ambiguu)")
    a = ap.parse_args()
    model = pickle.load(open(a.model, "rb"))
    criteria = pq.load_criteria()
    out = Path(a.out)
    todo = []
    for ln in Path(a.ids).read_text().split():
        h, _, v = ln.rpartition("/")
        h = h or find_handle(v)
        if h:
            todo.append((h, v))
    clips = []
    orig = pq.read_json

    def read_json(path):
        d = orig(path)
        if d is None and "transcripts" in Path(path).parts:       # not transcribed yet: still give the clip a record
            return {"text": "", "language": None, "segments": [], "_missing": True}
        return d
    pq.read_json = read_json
    missing_tr = set()
    for h, v in todo:
        c = pq.build_clip(h, v)
        if c:
            if orig(ROOT / "transcripts" / "tiktok" / h / f"{v}.json") is None:
                missing_tr.add(v)
            clips.append(c)
    pq.read_json = orig
    th = json.loads((OUTDIR / "thresholds.json").read_text())
    ft = json.loads((OUTDIR / "flag_thresholds.json").read_text())
    allp = model.predict(clips, mode="all")
    if a.keep_all:
        emit = model.predict(clips, mode="emit")
        for e in emit:
            for u in e["updates"]:
                u["evidence_type"] = "ambiguu" if u["evidence_type"] != "reclama_marcata" else u["evidence_type"]
    else:
        emit = [PL.select(p, th) for p in allp]
    flag = []
    for p in allp:
        q = dict(p)
        q["themes"] = [t for t in p["themes"] if t["_hit"] or t["_conf"] >= ft.get(t["_label"], 1.1)]
        flag.append(q)
    ts = pq.now_iso()
    n_up = n_drop = 0
    rout = []
    for clip, e, f in zip(clips, emit, flag):
        evidence, card, nb, ok = build_records(clip, e, criteria, ts, clip["video_id"] in missing_tr,
                                               mode="keep-all" if a.keep_all else "precision-thresholds")
        n_drop += nb
        for sub, doc in (("dossier_diffs", evidence), ("clip_cards", card)):
            p = out / sub / "tiktok" / clip["handle"] / f"{clip['video_id']}.json"
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(json.dumps(doc, ensure_ascii=False, indent=1), "utf-8")
        n_up += len(ok["updates"])
        why = route_reasons(e, clip, model, f)
        if why:
            rout.append({"video_id": clip["video_id"], "handle": clip["handle"], "reasons": why,
                         "chars": pq.clip_chars(clip)})
    with open(out / "routing.jsonl", "w", encoding="utf-8") as fh:
        for r in rout:
            fh.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(f"{len(clips)} clips -> {n_up} updates written, {n_drop} entries dropped by the quote validator; "
          f"{len(rout)} clips routed to a model ({len(rout) / max(1, len(clips)):.0%}). Output in {out}")


if __name__ == "__main__":
    main()
