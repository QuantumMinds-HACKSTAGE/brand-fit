#!/usr/bin/env python3
"""Add rectangles to visual detections already on disk.

For every `logo_brand` detection that has a saved frame, OCR is run again and the detection gets
`text_boxes`: each line of text with its rectangle. If the detection is confirmed and its `label`
(the brand name the reviewer gave) matches one or more lines, it also gets `box`: the rectangle
around those lines, and `box_source: "ocr_label"`. All rectangles are [x1, y1, x2, y2] as fractions
of the frame (0..1), so they can be drawn over the frame or the video at any size.

Other categories were found by a whole-frame classifier and have no rectangle; they are left as is.
Only these three fields are added; nothing else in a file changes. Safe to run again.

    /srv/brandfit/tools/venv-detect/bin/python add_boxes.py [--all] [--limit N]

Without --all only confirmed detections are processed.
"""
import argparse
import json
import os
import re
import unicodedata
from pathlib import Path

ROOT = Path(os.environ.get("DATA_ROOT", "/srv/brandfit"))


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "")
    return re.sub(r"[^a-z0-9]", "", "".join(c for c in s if not unicodedata.combining(c)).lower())


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    a = ap.parse_args()
    from PIL import Image
    from rapidocr import RapidOCR
    ocr = RapidOCR(params={"Global.log_level": "error", "EngineConfig.onnxruntime.intra_op_num_threads": 3})
    seen = boxed = lines = 0
    for f in sorted((ROOT / "detections").glob("*/*/*.json")):
        doc = json.loads(f.read_text("utf-8"))
        changed = False
        for d in doc.get("detections") or []:
            if d.get("category") != "logo_brand" or not d.get("frame"):
                continue
            if not a.all and d.get("status") != "confirmed":
                continue
            if "text_boxes" in d and ("box" in d or d.get("status") != "confirmed"):
                continue
            frame = ROOT / d["frame"]
            if not frame.exists():
                continue
            seen += 1
            w, h = Image.open(frame).size
            res = ocr(str(frame))
            tb = []
            if res.txts is not None:
                for t, c, q in zip(res.txts, res.scores, res.boxes):
                    if c >= 0.5 and len(t.strip()) >= 2:
                        xs, ys = [float(p[0]) for p in q], [float(p[1]) for p in q]
                        tb.append({"text": t.strip(), "box": [round(min(xs) / w, 4), round(min(ys) / h, 4),
                                                              round(max(xs) / w, 4), round(max(ys) / h, 4)]})
            d["text_boxes"] = tb
            lines += len(tb)
            changed = True
            if d.get("status") == "confirmed" and d.get("label"):
                words = [x for x in (norm(p) for p in re.split(r"[\s/&',.\-]+", d["label"])) if len(x) >= 3]
                whole = norm(d["label"])
                hit = [t["box"] for t in tb
                       if (lambda n: n and (n in whole or whole in n or any(x in n for x in words)))(norm(t["text"]))]
                if hit:
                    d["box"] = [min(b[0] for b in hit), min(b[1] for b in hit),
                                max(b[2] for b in hit), max(b[3] for b in hit)]
                    d["box_source"] = "ocr_label"
                    boxed += 1
            if a.limit and seen >= a.limit:
                break
        if changed:
            tmp = f.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(doc, ensure_ascii=False, indent=1), "utf-8")
            tmp.replace(f)
        if a.limit and seen >= a.limit:
            break
    print(f"logo detections processed: {seen}, text lines with a rectangle: {lines}, confirmed with a brand rectangle: {boxed}")


if __name__ == "__main__":
    main()
