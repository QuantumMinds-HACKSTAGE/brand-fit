#!/usr/bin/env python3
"""Give a rectangle to detections that have none, by sliding a window over the frame.

`add_boxes.py` places a rectangle where OCR read the brand name. Everything else (alcohol, symbols,
logos recognised by shape, ...) was found by a whole-frame classifier and has no position. Here
the frame is cut into overlapping square windows at two sizes; each window is scored with the
same SigLIP model against the prompts of the detection's category, and the best window becomes

    "box": [x1, y1, x2, y2]     fractions of the frame (0..1)
    "box_source": "siglip_window"
    "box_score": probability of the best category prompt inside that window

The rectangle is approximate: it says which part of the frame looks most like the category, it is
not an object outline. Only these fields are added. Safe to run again.

    /srv/brandfit/tools/venv-detect/bin/python add_window_boxes.py [--all] [--limit N] [--threads 3]

Without --all only confirmed detections are processed.
"""
import argparse
import json
import os
from pathlib import Path

import detect as D

ROOT = Path(os.environ.get("DATA_ROOT", "/srv/brandfit"))


def windows(w: int, h: int) -> list[tuple[int, int, int, int]]:
    out, s0 = [], min(w, h)
    for frac in (0.7, 0.5):
        s = max(32, int(s0 * frac))
        step = max(1, s // 2)
        ys = list(range(0, max(1, h - s + 1), step))
        xs = list(range(0, max(1, w - s + 1), step))
        if ys[-1] != h - s:
            ys.append(max(0, h - s))
        if xs[-1] != w - s:
            xs.append(max(0, w - s))
        out += [(x, y, x + s, y + s) for y in ys for x in xs]
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--threads", type=int, default=3)
    a = ap.parse_args()
    from PIL import Image
    D.load_models(a.threads)
    torch, m = D.M["torch"], D.M["zs"]
    done = 0
    for f in sorted((ROOT / "detections").glob("*/*/*.json")):
        doc = json.loads(f.read_text("utf-8"))
        changed = False
        for d in doc.get("detections") or []:
            if d.get("box") or not d.get("frame") or d.get("category") not in D.M["pos_idx"]:
                continue
            if not a.all and d.get("status") != "confirmed":
                continue
            frame = ROOT / d["frame"]
            if not frame.exists():
                continue
            im = Image.open(frame).convert("RGB")
            w, h = im.size
            win = windows(w, h)
            emb = D.embed("zs", [im.crop(b) for b in win])
            logits = (emb @ m["temb"].T) * m["scale"]
            pos = logits[:, D.M["pos_idx"][d["category"]]].max(-1).values
            neg = logits[:, D.M["neg_idx"][d["category"]]].max(-1).values
            best = int(torch.argmax(pos - 0.5 * neg))
            x1, y1, x2, y2 = win[best]
            d["box"] = [round(x1 / w, 4), round(y1 / h, 4), round(x2 / w, 4), round(y2 / h, 4)]
            d["box_source"] = "siglip_window"
            d["box_score"] = round(float(torch.sigmoid(pos[best] + m["bias"])), 3)
            changed = True
            done += 1
            if a.limit and done >= a.limit:
                break
        if changed:
            tmp = f.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(doc, ensure_ascii=False, indent=1), "utf-8")
            tmp.replace(f)
        if a.limit and done >= a.limit:
            break
    print(f"detections given a window rectangle: {done}")


if __name__ == "__main__":
    main()
