"""detect3 build (compute box): turns ranked proposals into review candidates in the detection files.

For every clip and category, the proposal with the highest "yes" probability of the vision model
(d3_vlm.py rank) is kept, if it passes the category's threshold. At most one detect3 candidate per
clip and category, and none where the clip already has a confirmed item of that category. Each
candidate gets `review_priority` (the likeliest first in the review queue) and `confidence`.

    d3_build.py            write new candidates (only into files the v1 detector has written)
    d3_build.py --dry-run  print what would be written
    d3_build.py calib      the probe items' verdicts against the model's probability

Thresholds and the expected yield per source come from the probe (README).
"""
import json
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from d3_write import ROOT, append_items, cut_frame  # noqa: E402

WORK = ROOT / "tmp" / "detect3"
RANK = WORK / "rank"
CATS = ["tutun_vape", "alcool", "droguri", "violenta", "continut_sexual", "gest_obscen"]

# ============================ THRESHOLDS ============================
# min_p: lowest "yes" probability of the vision model for a candidate; cap: most candidates
# per category (highest probability first). Raise min_p for fewer, lower for more.
THRESHOLDS = {
    "alcool":          {"min_p": 0.30, "cap": 2000},
    "tutun_vape":      {"min_p": 0.30, "cap": 1000},
    "droguri":         {"min_p": 0.50, "cap": 200},
    "violenta":        {"min_p": 0.50, "cap": 200},
    "continut_sexual": {"min_p": 0.50, "cap": 200},
    "gest_obscen":     {"min_p": 0.50, "cap": 100},
}
# Expected share confirmed, by the model's "yes" probability p, from the reviewers' verdicts on
# detect3 candidates (13 Dec, 222 judged): tutun_vape 8 of 12 at p >= 0.97, 5 of 28 at 0.9-0.97;
# alcool 8 of 49 at p >= 0.9; violenta 1 of 5 at p >= 0.97, 0 of 11 below; droguri 0 of 16;
# continut_sexual 0 of 2. Cells with no measurement are guesses that keep the order sensible.
TIERS = (0.97, 0.9, 0.5)
YIELD = {"tutun_vape": (0.65, 0.18, 0.08, 0.03), "alcool": (0.15, 0.12, 0.05, 0.02),
         "violenta": (0.20, 0.05, 0.01, 0.005), "droguri": (0.01, 0.01, 0.005, 0.003),
         "continut_sexual": (0.01, 0.01, 0.005, 0.003), "gest_obscen": (0.01, 0.01, 0.005, 0.003)}


def expected_yield(cat: str, p: float) -> float:
    for tier, y in zip(TIERS, YIELD[cat]):
        if p >= tier:
            return y
    return YIELD[cat][-1]


def confidence(cat: str, p: float) -> str:
    """medie = at least one in four of these was confirmed in the measured head of the queue."""
    return "medie" if expected_yield(cat, p) >= 0.25 else "scazuta"


DETECTOR = {"v2": "d3-yoloe", "text": "d3-text", "textc": "d3-text"}


def jl(p: Path) -> list[dict]:
    return [json.loads(x) for x in p.read_text("utf-8").splitlines() if x.strip()] if p.exists() else []


def ranked() -> list[dict]:
    p = {}
    for f in (RANK / "results").glob("*.jsonl"):
        for r in jl(f):
            p[r["rid"]] = r["p"]
    out = []
    for m in RANK.glob("c*/manifest.json"):
        for it in json.loads(m.read_text("utf-8")):
            if it["rid"] in p:
                it["p"] = p[it["rid"]]
                out.append(it)
    return out


REFRESH: dict = defaultdict(dict)      # (handle, clip) -> {id: (review_priority, confidence)}


def priority(cat: str, p: float, n_sources: int) -> float:
    return round(100 * expected_yield(cat, p) * p * (1.5 if n_sources > 1 else 1.0), 3)


def existing() -> tuple[set, set, dict]:
    """(clip, category) pairs with a detect3 item; with a confirmed item; v1 files present."""
    d3, conf = set(), set()
    files = {}
    for f in (ROOT / "detections" / "tiktok").glob("*/*.json"):
        files[f.stem] = f.parent.name
        try:
            doc = json.loads(f.read_text("utf-8"))
        except (OSError, ValueError):
            continue
        for d in doc.get("detections") or []:
            k = (f.stem, d.get("category"))
            if str(d.get("detector") or "").startswith("d3"):
                d3.add(k)
                x = d.get("d3") or {}
                if d.get("status") == "candidate" and d.get("category") in YIELD and "vlm_yes" in x:
                    p = float(x["vlm_yes"])
                    want = (priority(d["category"], p, len(x.get("sources") or [])), confidence(d["category"], p))
                    if (d.get("review_priority"), d.get("confidence")) != want:
                        REFRESH[(f.parent.name, f.stem)][d["id"]] = want
            if d.get("status") == "confirmed":
                conf.add(k)
    return d3, conf, files


def build(dry: bool) -> None:
    items = ranked()
    d3, conf, files = existing()
    # sources that agree on a clip and category
    srcs = defaultdict(set)
    for it in items:
        srcs[(it["video_id"], it["category"])].add(it["source"])
    best = {}
    for it in items:
        k = (it["video_id"], it["category"])
        if it["category"] not in THRESHOLDS:
            continue
        key = (it["p"], it.get("score") or 0)
        if k not in best or key > best[k][0]:
            best[k] = (key, it)
    per_cat = defaultdict(list)
    for k, (_, it) in best.items():
        if it["p"] < THRESHOLDS[it["category"]]["min_p"]:
            continue
        per_cat[it["category"]].append(it)
    stats = {}
    for cat, lst in per_cat.items():
        lst.sort(key=lambda it: (-it["p"], -(len(srcs[(it["video_id"], cat)]))))
        lst = lst[:THRESHOLDS[cat]["cap"]]
        n_new = n_wait = n_skip = 0
        by_clip = defaultdict(list)
        for it in lst:
            k = (it["video_id"], cat)
            if k in d3 or k in conf:
                n_skip += 1
                continue
            if it["video_id"] not in files:
                n_wait += 1                     # v1 has not written this clip yet: next run
                continue
            agree = sorted(srcs[k])
            pri = priority(cat, it["p"], len(agree))
            conf_s = confidence(cat, it["p"])
            t = float(it["t"])
            # the moment as frames/<clip>/d3_<ms>.jpg (a v2 keyframe is copied; a text frame is cut
            # again if v1 wiped the folder when it scanned the clip)
            frame = it["frame"] if dry else cut_frame(it["handle"], it["video_id"], t)
            if not frame:
                continue
            d = {"id": f"{it['video_id']}_d3_{round(t * 1000):07d}_{cat}", "category": cat,
                 "start": round(t, 2), "end": round(t, 2), "peak": round(t, 2), "peak_exact": True,
                 "score": it["p"], "detector": DETECTOR[it["source"]], "prompt": it.get("prompt"),
                 "frame": frame, "status": "candidate", "label": None, "description": None, "labeled_by": None,
                 "review_priority": pri, "confidence": conf_s,
                 "d3": {"vlm_yes": it["p"], "sources": agree, "object_score": it.get("score"),
                        "text": it.get("text"), "version": "detect3-1.0"}}
            if it.get("box"):
                d["box"] = it["box"]
            by_clip[(it["handle"], it["video_id"])].append(d)
            n_new += 1
        written = 0
        if not dry:
            for (h, v), ds in by_clip.items():
                written += append_items(h, v, ds)
        stats[cat] = {"passing": len(per_cat[cat]), "new": n_new, "written": written,
                      "waiting_for_v1": n_wait, "already": n_skip}
    refreshed = 0
    if not dry:
        for (h, v), r in REFRESH.items():
            append_items(h, v, [], refresh=r)
            refreshed += len(r)
    print(json.dumps({"ranked_proposals": len(items), "per_category": stats, "priorities_updated": refreshed},
                     ensure_ascii=False, indent=1))


def calib() -> None:
    """Probe verdicts against the vision model's probability for the same clip, category and moment."""
    items = ranked()
    near = defaultdict(list)
    for it in items:
        near[(it["video_id"], it["category"])].append(it)
    rows = []
    for f in (ROOT / "detections" / "tiktok").glob("*/*.json"):
        try:
            doc = json.loads(f.read_text("utf-8"))
        except (OSError, ValueError):
            continue
        for d in doc.get("detections") or []:
            if not d.get("probe") or d.get("status") not in ("confirmed", "rejected"):
                continue
            c = [it for it in near[(f.stem, d["category"])] if abs(float(it["t"]) - d["peak"]) <= 1.6]
            if c:
                rows.append((d["probe"], d["category"], d["status"], max(it["p"] for it in c), d["id"]))
    for r in sorted(rows, key=lambda r: (r[1], -r[3])):
        print(f"{r[0]:9} {r[1]:16} {r[2]:9} p={r[3]:.3f} {r[4]}")
    for thr in (0.3, 0.5, 0.8, 0.9):
        y = sum(1 for r in rows if r[2] == "confirmed" and r[3] >= thr)
        n = sum(1 for r in rows if r[2] == "rejected" and r[3] >= thr)
        print(f"p>={thr}: confirmed kept {y} of {sum(r[2] == 'confirmed' for r in rows)}, "
              f"rejected kept {n} of {sum(r[2] == 'rejected' for r in rows)}")


if __name__ == "__main__":
    if sys.argv[1:2] == ["calib"]:
        calib()
    else:
        build("--dry-run" in sys.argv)
