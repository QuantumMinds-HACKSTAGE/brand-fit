#!/usr/bin/env python3
"""GPU worker of the v2 visual detector (detect2).

    python detect2_worker.py --worker rxz-pc          # NVIDIA GPU
    python detect2_worker.py --worker david-mac       # Apple silicon (MPS)

Any number of machines can run it. Each asks the compute box for a batch of clips
(round-robin across creators, newest first), downloads their keyframes (the box cuts
them, see det2_queue.py), scans them, uploads one result file per clip, and repeats
until nothing is left. Safe to stop and restart: a clip is never scanned twice.

Three stages per clip:

    1  objects   YOLOE-26 (open-vocabulary detector, text prompts from vocab.CLASSES)
                 on every keyframe: boxes for bottles, glasses, cigarettes, vapes,
                 slot machines, guns, crosses ... and for their look-alikes
    2  text      PP-OCR (RapidOCR) on every keyframe; the lines are matched against
                 the brand lists in vocab.py and the hashtags / mentions of the clip
    3  verifier  a small vision-language model looks at a crop around each proposal of
                 stages 1 and 2 and answers one yes/no question (vocab.QUESTIONS); only
                 "yes" becomes a candidate. Distinctive betting, tobacco and alcohol
                 brand names read by OCR skip this stage. The verifier runs inside the
                 worker (--verifier <model>) or, by default, as its own pass on one
                 machine:  python detect2_worker.py --worker X --verify-only --verifier <model>

Every candidate carries a box, the exact time of its frame and, for text, the line
read. Not searched: gest_obscen and continut_sexual (no method here beat v1's zero
confirmed), continut_politic, fights and blood. Nothing identifies a person.

Setup: see README.md. Needs the ssh key for the compute box.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import queue
import shutil
import subprocess
import sys
import tarfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import vocab  # noqa: E402

VERSION = "detect2-1.0-keyframes"
HOST = "root@195.201.29.65"
KEY = Path.home() / ".ssh" / "brandfit"
QUEUE = "python3 /srv/brandfit/repo-tools/detect2/det2_queue.py"

# ============================ THRESHOLDS ============================
# det     stage 1: lowest YOLOE confidence of a box that is worth a verifier question
# verify  stage 3: lowest "yes" probability of the verifier for a candidate
# Raise a number to get fewer candidates, lower it to get more.
# Set from the evaluation against the reviewers' verdicts (2026-12-12), see README.
THRESHOLDS = {
    "alcool":              {"det": 0.25, "verify": 0.50},
    "tutun_vape":          {"det": 0.20, "verify": 0.50},
    "pariuri":             {"det": 0.25, "verify": 0.50},
    "droguri":             {"det": 0.25, "verify": 0.50},
    "violenta":            {"det": 0.25, "verify": 0.50},
    "simbol_religios":     {"det": 0.25, "verify": 0.50},
    "simbol_controversat": {"det": 0.25, "verify": 0.50},
    "logo_brand":          {"verify": 0.50},
}
DET_FLOOR = 0.10        # boxes below this are not even read (look-alikes included)
ALIKE_IOU = 0.50        # a target box overlapped this much by a stronger look-alike box is dropped
RUN_GAP = 20.0          # sightings of one category at most this many seconds apart are one candidate
MAX_RUNS = 2            # per clip and category, at most this many object candidates go to the verifier
MAX_BRANDS = 6          # per clip, at most this many different names read as text
OCR_DIRECT = 0.85       # OCR confidence for a distinctive risk brand to pass without the verifier
OCR_MIN = 0.60          # OCR lines below this confidence are ignored
CROP = 448              # the verifier sees a square crop of this many pixels
# =====================================================================


def log(msg: str) -> None:
    print(time.strftime("%H:%M:%S"), msg, flush=True)


def ssh_argv() -> list[str]:
    argv = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=20",
            "-o", "StrictHostKeyChecking=accept-new"]
    if KEY.exists():
        argv += ["-i", str(KEY), "-o", "IdentitiesOnly=yes"]
    return argv + [HOST]


def ssh(command: str, stdin: bytes | None = None) -> subprocess.CompletedProcess:
    if stdin is None:   # never inherit a console or a parent's pipe: Windows ssh can stall on it
        return subprocess.run(ssh_argv() + [command], stdin=subprocess.DEVNULL, capture_output=True)
    return subprocess.run(ssh_argv() + [command], input=stdin, capture_output=True)


def file_id(path: Path) -> str:
    """Name, size and the first 12 hex digits of the SHA-256 of a weights file."""
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return f"{path.name} ({path.stat().st_size} bytes, sha256 {h.hexdigest()[:12]})"


# ------------------------------------------------------------------ stage 1: objects

class Objects:
    def __init__(self, weights: Path, device: str, imgsz: int, batch: int = 8) -> None:
        import ultralytics
        from ultralytics import YOLOE
        self.model = YOLOE(str(weights))
        self.names = [c for c, _ in vocab.CLASSES]
        self.model.set_classes(self.names)       # text prompts -> class embeddings (MobileCLIP)
        self.device, self.imgsz, self.half, self.batch = device, imgsz, device.startswith("cuda"), batch
        self.info = f"YOLOE {file_id(Path(weights))}, ultralytics {ultralytics.__version__}, imgsz {imgsz}"

    def run(self, images: list) -> list[list[tuple[int, float, list[float]]]]:
        """Per image: (class index, confidence, [x1, y1, x2, y2] as 0..1)."""
        out = []
        for i in range(0, len(images), self.batch):
            res = self.model.predict(images[i:i + self.batch], imgsz=self.imgsz, conf=DET_FLOOR, iou=0.5,
                                     half=self.half, device=self.device, verbose=False, max_det=60)
            for r in res:
                b = r.boxes
                out.append([(int(c), float(s), [round(float(v), 4) for v in xy])
                            for c, s, xy in zip(b.cls.tolist(), b.conf.tolist(), b.xyxyn.tolist())])
        return out


# ------------------------------------------------------------------ stage 2: text

class Text:
    """RapidOCR, one engine per thread. Detection runs on the frame scaled to `side` px on
    its long side; each line is then read from the full-size frame."""

    def __init__(self, threads: int, cuda: bool, side: int) -> None:
        from importlib.metadata import version
        self.cuda, self.side = cuda, side
        self.local = threading.local()
        self.pool = ThreadPoolExecutor(1 if cuda else threads)
        self.files: list[str] = []
        self.engine()                             # load once here: downloads the models on first use
        self.info = (f"rapidocr {version('rapidocr')} {', '.join(self.files) or 'default models'}, "
                     f"onnxruntime {'CUDA' if cuda else 'CPU'}, det side {side}")

    def engine(self):
        if not hasattr(self.local, "e"):
            from rapidocr import RapidOCR
            params = {"Global.log_level": "error", "Det.limit_type": "max", "Det.limit_side_len": self.side,
                      "EngineConfig.onnxruntime.intra_op_num_threads": 2}
            if self.cuda:
                params |= {"EngineConfig.onnxruntime.use_cuda": True,
                           "EngineConfig.onnxruntime.cuda_ep_cfg.cudnn_conv_algo_search": "DEFAULT"}
            e = RapidOCR(params=params)
            if not self.files:
                for part in ("text_det", "text_rec"):
                    try:
                        self.files.append(Path(getattr(e, part).session.model_path).name)
                    except Exception:  # noqa: BLE001  only for the log
                        pass
            self.local.e = e
        return self.local.e

    def read(self, path: Path) -> list[tuple[str, float, list[float]]]:
        """Lines of text in one frame: (text, confidence, [x1, y1, x2, y2] as 0..1)."""
        import cv2
        img = cv2.imread(str(path))
        if img is None:
            return []
        h, w = img.shape[:2]
        try:
            res = self.engine()(img, use_cls=False)
        except Exception:  # noqa: BLE001  one bad frame must not stop the run
            return []
        if res is None or res.txts is None or res.boxes is None:
            return []
        out = []
        for txt, score, box in zip(res.txts, res.scores, res.boxes):
            if score is None or score < OCR_MIN or len(txt.strip()) < 3:
                continue
            xs, ys = [p[0] for p in box], [p[1] for p in box]
            out.append((txt.strip(), float(score), [round(float(min(xs)) / w, 4), round(float(min(ys)) / h, 4),
                                                    round(float(max(xs)) / w, 4), round(float(max(ys)) / h, 4)]))
        return out

    def submit(self, path: Path):
        return self.pool.submit(self.read, path)


# ------------------------------------------------------------------ stage 3: verifier

class Verifier:
    """A small vision-language model answers one yes/no question per crop. The score is
    the probability of "yes" against "no" for the first word of its answer."""

    def __init__(self, repo: str, device: str) -> None:
        import torch
        import transformers
        from transformers import AutoModelForMultimodalLM, AutoProcessor
        self.torch, self.device = torch, device
        dtype = torch.bfloat16 if device.startswith("cuda") else torch.float16
        self.proc = AutoProcessor.from_pretrained(repo)
        self.model = AutoModelForMultimodalLM.from_pretrained(repo, dtype=dtype).to(device).eval()
        tok = self.proc.tokenizer
        tok.padding_side = "left"                 # the answer position is the last one of every row

        def ids(words):
            got = []
            for w in words:
                t = tok.encode(w, add_special_tokens=False)
                if len(t) == 1:
                    got.append(t[0])
            return sorted(set(got))
        self.yes, self.no = ids(["yes", "Yes", " yes", " Yes", "YES"]), ids(["no", "No", " no", " No", "NO"])
        rev = getattr(self.model.config, "_commit_hash", None) or "?"
        self.info = f"{repo} (revision {rev[:12]}), transformers {transformers.__version__}, {str(dtype)[6:]}"

    def ask(self, items: list[tuple["Image.Image", str]], batch: int = 8) -> list[float]:
        torch, out = self.torch, []
        for i in range(0, len(items), batch):
            part = items[i:i + batch]
            msgs = [[{"role": "user", "content": [{"type": "image", "image": im}, {"type": "text", "text": q}]}]
                    for im, q in part]
            kw = dict(add_generation_prompt=True, tokenize=True, return_dict=True, return_tensors="pt")
            try:      # newer transformers want processor arguments in their own dict
                inputs = self.proc.apply_chat_template(msgs, processor_kwargs={"padding": True}, **kw)
            except Exception:  # noqa: BLE001
                inputs = self.proc.apply_chat_template(msgs, padding=True, **kw)
            inputs = inputs.to(self.device)
            with torch.inference_mode():
                logits = self.model(**inputs).logits[:, -1, :].float()
            y = torch.logsumexp(logits[:, self.yes], dim=-1)
            n = torch.logsumexp(logits[:, self.no], dim=-1)
            out += torch.sigmoid(y - n).tolist()
        return out

    def say(self, image, question: str, max_new_tokens: int = 12) -> str:
        """Free answer, for tests only."""
        msgs = [{"role": "user", "content": [{"type": "image", "image": image}, {"type": "text", "text": question}]}]
        inputs = self.proc.apply_chat_template(msgs, add_generation_prompt=True, tokenize=True,
                                               return_dict=True, return_tensors="pt").to(self.device)
        with self.torch.inference_mode():
            gen = self.model.generate(**inputs, max_new_tokens=max_new_tokens, do_sample=False)
        return self.proc.decode(gen[0][inputs["input_ids"].shape[-1]:], skip_special_tokens=True).strip()


def crop_around(img, box: list[float]):
    """Square crop around a box (0..1 coordinates) with context, as a CROP x CROP RGB image:
    three times the box, at least 45% of the frame's short side, never more than the short side."""
    import cv2
    from PIL import Image
    h, w = img.shape[:2]
    x1, y1, x2, y2 = box[0] * w, box[1] * h, box[2] * w, box[3] * h
    side = min(max(3.0 * max(x2 - x1, y2 - y1), 0.45 * min(w, h)), min(w, h))
    cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
    left = int(min(max(cx - side / 2, 0), w - side))
    top = int(min(max(cy - side / 2, 0), h - side))
    part = img[top:top + int(side), left:left + int(side)]
    part = cv2.resize(part, (CROP, CROP), interpolation=cv2.INTER_AREA if side > CROP else cv2.INTER_CUBIC)
    return Image.fromarray(cv2.cvtColor(part, cv2.COLOR_BGR2RGB))


# ------------------------------------------------------------------ one clip

def iou(a: list[float], b: list[float]) -> float:
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
    iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / union if union > 0 else 0.0


def propose(clip: dict, boxes: list, lines: list) -> list[dict]:
    """Stage 1 and 2 results of one clip -> proposals for the verifier.
    boxes[i] / lines[i] belong to keyframe i, whose time is clip['frames'][i] ms."""
    times = [ms / 1000 for ms in clip["frames"]]
    props: list[dict] = []

    # objects: per category, sightings close in time form one run; its best frame is the peak
    hits: dict[str, list[tuple[int, float, list[float], str]]] = {}
    for i, frame in enumerate(boxes):
        alike = [(s, b) for c, s, b in frame if vocab.CLASSES[c][1] is None]
        for c, s, b in frame:
            name, cat = vocab.CLASSES[c]
            if cat is None or s < THRESHOLDS[cat]["det"]:
                continue
            if any(s2 > s and iou(b, b2) >= ALIKE_IOU for s2, b2 in alike):
                continue                  # looks more like a water bottle, a pen, a hair dryer ...
            hits.setdefault(cat, []).append((i, s, b, name))
    for cat, hs in hits.items():
        runs: list[list] = []
        for h in sorted(hs, key=lambda h: h[0]):
            if runs and times[h[0]] - times[runs[-1][-1][0]] <= RUN_GAP:
                runs[-1].append(h)
            else:
                runs.append([h])
        runs.sort(key=lambda r: -max(h[1] for h in r))
        for run in runs[:MAX_RUNS]:
            i, s, b, name = max(run, key=lambda h: h[1])
            props.append({"category": cat, "kind": "object", "name": name, "peak": i, "box": b,
                          "det_score": round(s, 3), "frames": sorted({h[0] for h in run}),
                          "question": vocab.QUESTIONS[cat]})

    # text: one proposal per name read anywhere in the clip; the largest sighting is the peak
    extra = vocab.clip_names(clip.get("caption", ""), clip.get("handle", ""))
    names: dict[tuple[str, str], list] = {}
    for i, frame in enumerate(lines):
        for txt, score, b in frame:
            for name, cat, distinctive in vocab.match_text(txt, extra):
                names.setdefault((cat, name), []).append((i, score, b, txt, distinctive))
    ranked = sorted(names.items(), key=lambda kv: (kv[0][0] == "logo_brand", -len({h[0] for h in kv[1]}),
                                                   -max(h[1] for h in kv[1])))
    brands = 0
    for (cat, name), hs in ranked:
        if cat == "logo_brand":
            brands += 1
            if brands > MAX_BRANDS:
                continue
        i, score, b, txt, distinctive = max(hs, key=lambda h: h[1] * (h[2][2] - h[2][0]) * (h[2][3] - h[2][1]))
        p = {"category": cat, "kind": "text", "name": name, "peak": i, "box": b, "text": txt[:300],
             "det_score": round(score, 3), "frames": sorted({h[0] for h in hs})}
        if cat != "logo_brand" and distinctive and score >= OCR_DIRECT:
            p["question"] = None          # a betting / tobacco / alcohol brand name, read clearly
        elif cat == "logo_brand":
            p["question"] = vocab.QUESTIONS["logo_brand"].format(name=name)
        else:
            p["question"] = vocab.QUESTIONS["text_risk"].format(name=name, what=vocab.RISK_WHAT[cat])
        props.append(p)
    return props


def short(info: str) -> str:
    """'Qwen/Qwen3-VL-2B-Instruct (revision ...)' -> 'qwen3-vl-2b-instruct'."""
    return info.split(" ")[0].split("/")[-1].lower()


def items_of(clip: dict, props: list[dict]) -> list[dict]:
    """Every proposal as a detection in the VisualDetections shape, plus helper keys (leading
    underscore) that are removed before the file is written. `label` and `description` are the
    detector's own proposal; a reviewer overwrites them."""
    vid = clip["video_id"]
    times = [ms / 1000 for ms in clip["frames"]]
    items, used = [], set()
    for p in sorted(props, key=lambda p: (times[p["frames"][0]], p["category"])):
        cat = p["category"]
        start, end, peak = times[p["frames"][0]], times[p["frames"][-1]], times[p["peak"]]
        did = f"{vid}_v2_{round(start):03d}_{cat}"
        while did in used:                # two brands in the same second
            did += "b"
        used.add(did)
        if p["kind"] == "text":
            label = p["name"]
            what = f"textul «{p['text'][:80]}» citit în cadru (marca {p['name']})"
        else:
            label = vocab.LABELS_RO.get(p["name"], p["name"])
            what = f"obiect de tip «{label}» găsit în cadru"
        seen = f", văzut în {len(p['frames'])} cadre" if len(p["frames"]) > 1 else ""
        d = {"id": did, "category": cat, "start": round(start, 1), "end": round(end, 1),
             "peak": round(peak, 1), "score": p["det_score"],
             "detector": "ppocr-vocab" if p["kind"] == "text" else "yoloe26", "prompt": p["name"],
             "box": p["box"], "det_score": p["det_score"], "frames_seen": len(p["frames"]),
             "status": "candidate", "label": label,
             "description": f"Detecție automată (detect2): {what} la secunda {peak:.0f}{seen}. "
                            "Neverificată de un om.",
             "labeled_by": None,
             "verification": {"method": "ocr-vocabulary", "by": "detect2", "human": False},
             "_frame_ms": clip["frames"][p["peak"]], "_question": p["question"], "_peak": p["peak"],
             "_qkind": (("logo_brand" if cat == "logo_brand" else "text_risk") if p["kind"] == "text" else cat),
             "_threshold": THRESHOLDS[cat]["verify"]}
        if p.get("text"):
            d["text"] = p["text"]
        items.append(d)
    return items


def question_for(d: dict) -> str:
    """The verifier's question for a waiting item, in today's wording (vocab.QUESTIONS)."""
    kind = d.get("_qkind") or d["category"]
    if kind == "logo_brand":
        return vocab.QUESTIONS["logo_brand"].format(name=d["prompt"])
    if kind == "text_risk":
        return vocab.QUESTIONS["text_risk"].format(name=d["prompt"], what=vocab.RISK_WHAT.get(d["category"], "brand"))
    return vocab.QUESTIONS.get(kind) or d["_question"]


LATE = 0.0   # --until as a timestamp; 0 = no cutoff


def late(margin: float = 0.0) -> bool:
    return bool(LATE) and time.time() >= LATE - margin


def approve(d: dict, score: float, verifier: str) -> dict:
    """The verifier said yes: complete the item. This is a model's verdict, not a reviewer's,
    so the status stays `candidate` and `verification` says who looked."""
    d = {k: v for k, v in d.items() if not k.startswith("_") or k == "_frame_ms"}
    d["score"] = round(score, 3)
    d["detector"] += "+" + short(verifier)
    d["verification"] = {"method": "vlm", "by": verifier, "score": round(score, 3), "human": False}
    d["description"] = d["description"].replace(
        "Neverificată de un om.", f"Verificată automat de modelul {short(verifier)} (scor {score:.2f}), nu de un om.")
    return d


def scan_clip(clip: dict, folder: Path, ocr_jobs: list, M: dict, dump: bool) -> tuple[dict, dict, list]:
    """Returns the result file, the time spent per stage, and (when the verifier runs
    elsewhere) the crops waiting for it as (name, jpeg bytes)."""
    import cv2
    t0 = time.time()
    vid = clip["video_id"]
    paths = [folder / vid / f"{ms:07d}.jpg" for ms in clip["frames"]]
    imgs = [cv2.imread(str(p)) for p in paths]
    keep = [i for i, im in enumerate(imgs) if im is not None]
    boxes_k = M["objects"].run([imgs[i] for i in keep]) if keep else []
    boxes = [[] for _ in imgs]
    for i, b in zip(keep, boxes_k):
        boxes[i] = b
    t1 = time.time()
    lines = [j.result() for j in ocr_jobs]
    t2 = time.time()
    items = [d for d in items_of(clip, propose(clip, boxes, lines)) if imgs[d["_peak"]] is not None]
    dets = [{k: v for k, v in d.items() if not k.startswith("_") or k == "_frame_ms"}
            for d in items if d["_question"] is None]
    ask = [d for d in items if d["_question"] is not None]
    pending, crops, scores = [], [], []
    if ask and M["verifier"]:
        ps = M["verifier"].ask([(crop_around(imgs[d["_peak"]], d["box"]), d["_question"]) for d in ask])
        for d, s in zip(ask, ps):
            scores.append({"id": d["id"], "category": d["category"], "prompt": d["prompt"], "score": round(s, 4),
                           "start": d["start"], "end": d["end"], "peak": d["peak"], "text": d.get("text"),
                           "det_score": d["det_score"]})
            if s >= d["_threshold"]:
                dets.append(approve(d, s, M["verifier"].info))
    elif ask:                             # the verifier runs as its own pass (--verify-only elsewhere)
        for d in ask:
            ok, jpg = cv2.imencode(".jpg", cv2.cvtColor(__import__("numpy").asarray(
                crop_around(imgs[d["_peak"]], d["box"])), cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 90])
            if ok:
                crops.append((f"crops/{vid}/{d['id']}.jpg", jpg.tobytes()))
                pending.append(d)
    t3 = time.time()
    dets.sort(key=lambda d: (d["start"], d["category"]))
    doc = {"video_id": vid, "platform": clip["platform"], "handle": clip["handle"],
           "duration": clip["duration"], "frames_scanned": len(keep),
           "fps": round(len(keep) / clip["duration"], 4) if clip["duration"] else 0,
           "sampling": "keyframes", "peak_offset": 0.0, "detector_version": VERSION, "models": M["models"],
           "worker": M["worker"], "scanned_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
           "detections": dets, "pending": pending, "verifier_scores": scores}
    if dump:   # tuning aid: all text read and all boxes of target classes
        doc["debug"] = {"times": [ms / 1000 for ms in clip["frames"]],
                        "text": [[(t, round(s, 2)) for t, s, _ in fr] for fr in lines],
                        "boxes": [[(vocab.CLASSES[c][0], round(s, 2)) for c, s, _ in fr] for fr in boxes]}
    took = {"objects": t1 - t0, "text_wait": t2 - t1, "verify": t3 - t2, "asked": len(ask)}
    return doc, took, crops


def verify_only(a, q: str, verifier: Verifier) -> None:
    """Second pass: answer the questions the scanning workers left open (their crops are on
    the compute box) and send back the approved items. Runs until nothing has been pending
    for 20 minutes."""
    from PIL import Image
    idle = asked = kept_n = 0
    sheet = []                            # approved crops for a contact sheet (--sheet)
    while not late():
        r = ssh(f"{q} vclaim {a.worker} {a.batch}")
        clips = [json.loads(ln) for ln in r.stdout.decode("utf-8", "replace").splitlines() if ln.startswith("{")]
        if not clips:
            if r.returncode != 0:
                log(f"queue error: {r.stderr.decode(errors='replace')[-200:]}")
            idle += 1
            if idle > 40 or a.once:
                break
            time.sleep(30)
            continue
        idle = 0
        t0 = time.time()
        r = ssh(f"{q} vfetch {a.worker} " + " ".join(c["video_id"] for c in clips))
        if r.returncode != 0:
            log(f"download failed: {r.stderr.decode(errors='replace')[-200:]}")
            time.sleep(20)
            continue
        images = {}
        with tarfile.open(fileobj=io.BytesIO(r.stdout)) as tar:
            for m in tar.getmembers():
                if m.isfile() and m.name.endswith(".jpg"):
                    images[m.name] = Image.open(io.BytesIO(tar.extractfile(m).read())).convert("RGB")
        todo = [(c, d) for c in clips for d in c["pending"] if f"{c['video_id']}/{d['id']}.jpg" in images]
        ps = verifier.ask([(images[f"{c['video_id']}/{d['id']}.jpg"], question_for(d)) for c, d in todo])
        out: dict = {c["video_id"]: {"kept": [], "scores": []} for c in clips}
        for (c, d), s in zip(todo, ps):
            o = out[c["video_id"]]
            o["scores"].append({"id": d["id"], "category": d["category"], "prompt": d["prompt"],
                                "score": round(s, 4), "start": d["start"], "end": d["end"], "peak": d["peak"],
                                "text": d.get("text"), "det_score": d["det_score"]})
            if s >= THRESHOLDS[d["category"]]["verify"]:      # today's threshold, not the scan's
                item = approve(d, s, verifier.info)
                item.pop("_frame_ms", None)
                item["frame"] = d.get("frame")
                o["kept"].append(item)
                kept_n += 1
                if a.sheet and len(sheet) < 30:
                    sheet.append((images[f"{c['video_id']}/{d['id']}.jpg"], f"{d['category']}: {d['prompt']} {s:.2f}"))
        asked += len(todo)
        r = ssh(f"{q} vsubmit {a.worker}", stdin=json.dumps({"verifier": verifier.info, "clips": out},
                                                            ensure_ascii=False).encode("utf-8"))
        log(f"verified: {len(clips)} clips, {len(todo)} questions in {time.time() - t0:.1f}s, "
            f"{r.stdout.decode().strip() or r.stderr.decode(errors='replace')[-200:]} "
            f"| total {asked} questions, {kept_n} approved")
    if a.sheet and sheet:                 # one picture of the approved crops, to judge them at a glance
        from PIL import ImageDraw
        cols, cell = 6, 256
        page = Image.new("RGB", (cols * cell, ((len(sheet) + cols - 1) // cols) * (cell + 16)), "white")
        for i, (im, cap) in enumerate(sheet):
            x, y = (i % cols) * cell, (i // cols) * (cell + 16)
            page.paste(im.resize((cell, cell)), (x, y + 16))
            ImageDraw.Draw(page).text((x + 2, y + 2), f"{i + 1} {cap}"[:42], fill="black")
        page.save(a.sheet, quality=80)
    log(f"finished: {asked} questions, {kept_n} approved")


def main() -> None:
    global KEY
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--worker", required=True, help="your name, shown in status")
    ap.add_argument("--batch", type=int, default=16, help="clips taken from the queue at a time")
    ap.add_argument("--limit", type=int, default=0, help="stop after N clips (testing)")
    ap.add_argument("--key", default=str(KEY), help="ssh private key for the compute box")
    ap.add_argument("--workdir", default=str(Path.home() / "brandfit-det2"), help="local temporary folder")
    ap.add_argument("--device", default="", help="cuda, mps or cpu (default: the best one present)")
    ap.add_argument("--weights", default="models/yoloe-26l-seg.pt", help="YOLOE text-prompt weights")
    ap.add_argument("--imgsz", type=int, default=960, help="long side given to the object detector")
    ap.add_argument("--det-batch", type=int, default=8, help="frames per object-detector batch (GPU memory)")
    ap.add_argument("--verifier", default="none",
                    help="Hugging Face id of the verifier to run inside this worker; 'none' (default) "
                         "leaves the questions to a --verify-only worker")
    ap.add_argument("--verify-only", action="store_true",
                    help="do not scan: only answer the questions other workers left open")
    ap.add_argument("--ocr-threads", type=int, default=6, help="CPU threads pool for OCR")
    ap.add_argument("--ocr-cuda", action="store_true", help="run OCR on the GPU instead of the CPU")
    ap.add_argument("--ocr-side", type=int, default=960, help="long side for text detection")
    ap.add_argument("--queue-env", default="", help="environment for the queue, e.g. 'DET2_TAG=eval DET2_ONLY=...'")
    ap.add_argument("--dump", action="store_true", help="tuning: keep all text and boxes in the output")
    ap.add_argument("--until", default="", help="HH:MM local time: take no new work after it (cutoff)")
    ap.add_argument("--once", action="store_true", help="--verify-only: exit when nothing is waiting")
    ap.add_argument("--sheet", default="", help="--verify-only: save a contact sheet of approved crops here")
    a = ap.parse_args()
    KEY = Path(a.key).expanduser()
    q = f"{a.queue_env} {QUEUE}".strip()
    if a.until:
        global LATE
        hh, mm = a.until.split(":")
        LATE = time.mktime(time.localtime()[:3] + (int(hh), int(mm), 0, 0, 0, -1))

    import torch
    device = a.device or ("cuda" if torch.cuda.is_available() else
                          "mps" if torch.backends.mps.is_available() else "cpu")
    log(f"{VERSION} worker={a.worker} device={device} torch {torch.__version__}"
        + (" VERIFY ONLY" if a.verify_only else ""))
    if a.verify_only:
        if a.verifier == "none":
            sys.exit("--verify-only needs --verifier <model id>")
        verifier = Verifier(a.verifier, device)
        log("verifier: " + verifier.info)
        return verify_only(a, q, verifier)

    M: dict = {"worker": a.worker}
    M["objects"] = Objects(Path(a.weights), device, a.imgsz, a.det_batch)
    log("objects:  " + M["objects"].info)
    M["text"] = Text(a.ocr_threads, a.ocr_cuda, a.ocr_side)
    log("text:     " + M["text"].info)
    M["verifier"] = None if a.verifier == "none" else Verifier(a.verifier, device)
    log("verifier: " + (M["verifier"].info if M["verifier"] else "none here (questions go to a --verify-only worker)"))
    M["models"] = {"object_detector": M["objects"].info, "ocr": M["text"].info,
                   "verifier": M["verifier"].info if M["verifier"] else None,
                   "classes": len(vocab.CLASSES), "brand_names": len(vocab.BRAND_TABLE)}

    work = Path(a.workdir).expanduser() / a.worker
    shutil.rmtree(work, ignore_errors=True)
    ssh(f"{q} release {a.worker}")           # claims of an earlier run of this worker go back first

    # Batches are claimed and downloaded in a background thread, so the GPU never waits
    # for the network. At most two batches are held ahead.
    ready: queue.Queue = queue.Queue(maxsize=2)

    def fetcher() -> None:
        idle = fetched = seq = 0
        while (not a.limit or fetched < a.limit) and not late(90):
            n = min(a.batch, a.limit - fetched) if a.limit else a.batch
            r = ssh(f"{q} claim {a.worker} {n}")
            clips = [json.loads(ln) for ln in r.stdout.decode("utf-8", "replace").splitlines() if ln.startswith("{")]
            if not clips:
                if r.returncode != 0:
                    log(f"queue error: {r.stderr.decode(errors='replace')[-200:]}")
                idle += 1
                if a.limit or idle > 10:      # ten minutes with nothing new: finished
                    break
                time.sleep(60)
                continue
            idle = 0
            seq += 1
            folder = work / f"batch{seq}"
            folder.mkdir(parents=True)
            r = ssh(f"{q} fetch {a.worker} " + " ".join(c["video_id"] for c in clips))
            if r.returncode != 0:
                log(f"download failed: {r.stderr.decode(errors='replace')[-200:]}")
                time.sleep(20)
                continue                      # the claims go stale and are handed out again
            with tarfile.open(fileobj=io.BytesIO(r.stdout)) as tar:
                tar.extractall(folder)
            fetched += len(clips)
            ready.put((folder, clips, len(r.stdout)))
        ready.put(None)

    threading.Thread(target=fetcher, daemon=True).start()

    done = frames = 0
    t_start = time.time()
    while (item := ready.get()) is not None:
        folder, clips, nbytes = item
        if late():                            # cutoff: write nothing more, give the claims back
            log("cutoff reached, stopping")
            ssh(f"{q} release {a.worker}")
            break
        tb = time.time()
        jobs = {c["video_id"]: [M["text"].submit(folder / c["video_id"] / f"{ms:07d}.jpg") for ms in c["frames"]]
                for c in clips}
        buf = io.BytesIO()
        spent = {"objects": 0.0, "text_wait": 0.0, "verify": 0.0, "asked": 0}
        cands = 0

        def add(tar, name: str, raw: bytes) -> None:
            info = tarfile.TarInfo(name)
            info.size = len(raw)
            tar.addfile(info, io.BytesIO(raw))

        with tarfile.open(fileobj=buf, mode="w") as tar:
            for c in clips:
                try:
                    doc, took, crops = scan_clip(c, folder, jobs[c["video_id"]], M, a.dump)
                    raw_doc = json.dumps(doc, ensure_ascii=False, default=float).encode("utf-8")
                except Exception as e:  # noqa: BLE001  one bad clip must not stop the run
                    log(f"[{c['handle']}] {c['video_id']} FAILED {type(e).__name__}: {e}")
                    continue
                for k in spent:
                    spent[k] += took[k]
                add(tar, f"{c['video_id']}.json", raw_doc)
                for name, raw in crops:
                    add(tar, name, raw)
                done += 1
                frames += doc["frames_scanned"]
                cands += len(doc["detections"])
        shutil.rmtree(folder, ignore_errors=True)
        r = ssh(f"{q} submit {a.worker}", stdin=buf.getvalue())
        el = time.time() - t_start
        log(f"batch: {len(clips)} clips, {sum(len(c['frames']) for c in clips)} frames, {nbytes / 1e6:.0f} MB, "
            f"{time.time() - tb:.1f}s (objects {spent['objects']:.1f} text-wait {spent['text_wait']:.1f} "
            f"verify {spent['verify']:.1f}), {spent['asked']} questions, {cands} direct candidates, "
            f"{r.stdout.decode().strip() or r.stderr.decode(errors='replace')[-200:]} "
            f"| total {done} clips, {frames} frames, {done / el * 60:.1f} clips/min, {frames / el:.1f} frames/s")

    log(f"finished: {done} clips, {frames} frames")


if __name__ == "__main__":
    main()
