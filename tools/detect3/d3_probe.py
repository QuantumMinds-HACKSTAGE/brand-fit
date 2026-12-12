"""detect3 probe: a small random sample from each generator, written as candidates so reviewers
judge them like any other. Measures the yield (confirmed per candidates shown) of each generator.

    d3_probe.py text  <per category>     text priors with a time (word spoken / clip card quote)
    d3_probe.py v2    <per category>     YOLOE-26 proposals from detect2 before its verifier
    d3_probe.py vlm   <per category>     best frames of the screening model (needs tmp/detect3/vlm/)
    d3_probe.py report                   yield per generator and category, from the verdicts

Every probe item has `probe: "<generator>"` and a `review_priority` of 100, so the probe
labelers (batch.py fetch ... --detector d3) get them first.
"""
import json
import random
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from d3_write import ROOT, append_items, cut_frame  # noqa: E402

WORK = ROOT / "tmp" / "detect3"
CATS = ["tutun_vape", "alcool", "droguri", "violenta", "continut_sexual", "gest_obscen"]
VLM_CATS = ["tutun_vape", "alcool", "droguri", "violenta", "continut_sexual", "gest_obscen", "none"]
rng = random.Random(20261213)


def has_v1_file(handle, vid) -> bool:
    return (ROOT / "detections" / "tiktok" / handle / f"{vid}.json").exists()


def item(vid, cat, t, detector, prompt, frame, score, **extra) -> dict:
    d = {"id": f"{vid}_d3_{round(t * 1000):07d}_{cat}", "category": cat, "start": round(t, 2), "end": round(t, 2),
         "peak": round(t, 2), "peak_exact": True, "score": round(float(score), 4), "detector": detector,
         "prompt": prompt, "frame": frame, "status": "candidate", "label": None, "description": None,
         "labeled_by": None}
    d.update(extra)
    return d


def write(rows: list[tuple[str, str, dict]]) -> None:
    by = defaultdict(list)
    for handle, vid, it in rows:
        by[(handle, vid)].append(it)
    n = 0
    for (handle, vid), items in by.items():
        n += append_items(handle, vid, items)
    print("written", n, "of", len(rows))


def probe_text(k: int) -> None:
    hits = [json.loads(ln) for ln in (WORK / "text_hits.jsonl").read_text("utf-8").splitlines()]
    out = []
    for cat in CATS:
        pool = [h for h in hits if h["category"] == cat and h.get("t") is not None and has_v1_file(h["handle"], h["video_id"])]
        rng.shuffle(pool)
        seen = set()
        for h in pool:
            if len(seen) >= k:
                break
            if h["video_id"] in seen:
                continue
            t = max(float(h["t"]), 0.0)
            fr = cut_frame(h["handle"], h["video_id"], t)
            if not fr:
                continue
            seen.add(h["video_id"])
            out.append((h["handle"], h["video_id"],
                        item(h["video_id"], cat, t, "d3-text", f"{h['source']}: {', '.join(h['terms'])}"[:120], fr, 0.0,
                             probe="d3-text", review_priority=100, evidence_text=h["text"][:300])))
        print(cat, len(seen))
    write(out)


def probe_v2(k: int) -> None:
    props = [json.loads(ln) for ln in (WORK / "v2_props.jsonl").read_text("utf-8").splitlines()]
    out = []
    for cat in CATS:
        pool = [p for p in props if p["category"] == cat and has_v1_file(p["handle"], p["video_id"])]
        if not pool:
            print(cat, 0)
            continue
        pool.sort(key=lambda p: -p["score"])
        top = pool[:max(1, len(pool) // 4)]
        pick = rng.sample(top, min(len(top), k // 2))
        rest = [p for p in pool if p not in pick]
        pick += rng.sample(rest, min(len(rest), k - len(pick)))
        seen = set()
        for p in pick:
            if p["video_id"] in seen:
                continue
            t = float(p["peak"])
            fr = cut_frame(p["handle"], p["video_id"], t)
            if not fr:
                continue
            seen.add(p["video_id"])
            out.append((p["handle"], p["video_id"],
                        item(p["video_id"], cat, t, "d3-yoloe", p.get("prompt"), fr, p["score"], box=p.get("box"),
                             probe="d3-yoloe", review_priority=100, v2_id=p.get("id"))))
        print(cat, len(seen))
    write(out)


def vlm_frames():
    for f in (WORK / "vlm").glob("tiktok/*/*.json"):
        try:
            r = json.loads(f.read_text("utf-8"))
        except (OSError, ValueError):
            continue
        for fr in r.get("frames") or []:
            yield r["handle"], r["video_id"], fr["t"], fr["p"]


def probe_vlm(k: int) -> None:
    rows = [r for r in vlm_frames() if has_v1_file(r[0], r[1])]
    out = []
    for ci, cat in enumerate(CATS):
        # best frame per clip; then half from the top of the ranking, half from the rest above 0.05
        best = {}
        for h, v, t, p in rows:
            if p[ci] > best.get(v, (0,))[0]:
                best[v] = (p[ci], h, t)
        ranked = sorted(((s, h, v, t) for v, (s, h, t) in best.items()), reverse=True)
        top = ranked[:k // 2]
        rest = [r for r in ranked[k // 2:] if r[0] >= 0.05]
        pick = top + rng.sample(rest, min(len(rest), k - len(top)))
        for s, h, v, t in pick:
            fr = cut_frame(h, v, t)
            if fr:
                out.append((h, v, item(v, cat, t, "d3-vlm", "qwen3-vl-2b letter screen", fr, s,
                                       probe="d3-vlm", review_priority=100)))
        print(cat, len(pick), "top score", ranked[0][0] if ranked else None,
              "clips >=0.5:", sum(1 for r in ranked if r[0] >= 0.5), ">=0.2:", sum(1 for r in ranked if r[0] >= 0.2))
    write(out)


def report() -> None:
    res = defaultdict(lambda: [0, 0, 0])
    for f in (ROOT / "detections" / "tiktok").glob("*/*.json"):
        try:
            doc = json.loads(f.read_text("utf-8"))
        except (OSError, ValueError):
            continue
        for d in doc.get("detections") or []:
            g = d.get("probe")
            if not g:
                continue
            k = (g, d["category"])
            res[k][{"confirmed": 0, "rejected": 1}.get(d.get("status"), 2)] += 1
    print(f"{'generator':10} {'category':16} confirmed rejected open  yield")
    for (g, c), (y, n, o) in sorted(res.items()):
        print(f"{g:10} {c:16} {y:9} {n:8} {o:4}  {y / max(y + n, 1):.0%}")


if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd == "text":
        probe_text(int(sys.argv[2]))
    elif cmd == "v2":
        probe_v2(int(sys.argv[2]))
    elif cmd == "vlm":
        probe_vlm(int(sys.argv[2]))
    else:
        report()
