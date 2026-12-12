#!/usr/bin/env python3
"""Scan every downloaded clip for visual brand-safety candidates. Runs on the compute box.

    PY=/srv/brandfit/tools/venv-detect/bin/python
    $PY detect.py                  # run until stopped; picks up new clips as they land
    $PY detect.py status           # how many clips are scanned, per account, and candidates per category
    $PY detect.py --limit 5        # stop after 5 clips (testing)

Newest clips first, across all accounts. For each .mp4 under
/srv/brandfit/videos/<platform>/<handle>/ it samples one frame every two seconds
and works in two passes with small CPU models:

    pass 1, all frames     SigLIP 2 base/32 (zero-shot, whole frame), the HaGRID YOLOv10n
                           hand-gesture detector (`middle_finger` class) and the NudeNet detector
    pass 2, picked frames  SigLIP 2 base/16 at 384 px re-scores the best frame of each scene
                           pass 1 picked, on two square crops of it so that small objects stay
                           large (for a gesture: on the crop around the hand);
                           RapidOCR reads the text on logo_brand frames

Zero-shot scoring is relative: each category has text prompts and a list of look-alikes
that must not be flagged, and a frame counts only where a category prompt beats every
look-alike and every neutral prompt. Consecutive frames of one category become one
detection. It writes:

    detections/<platform>/<handle>/<id>.json         one per clip, also when nothing was found
    frames/<platform>/<handle>/<id>/<second>.jpg     the peak frame of each detection

Every detection is a CANDIDATE for a reviewer to confirm or reject by looking at the
frame; expect false positives. A missing detections file means the clip has not been
scanned yet. Safe to stop and restart. The script looks at objects, gestures and
symbols only: no face recognition, and nothing is inferred about the person.

Setup (once, on the box):

    python3 -m venv /srv/brandfit/tools/venv-detect
    $PY -m pip install --index-url https://download.pytorch.org/whl/cpu torch
    $PY -m pip install transformers pillow numpy onnxruntime sentencepiece protobuf rapidocr opencv-python-headless
    $PY -m pip install --no-deps nudenet
    # gesture model: YOLOv10n_gestures.pt from github.com/hukenovs/hagrid, exported to
    # ONNX (ultralytics, imgsz=640, dynamic=True) as /srv/brandfit/tools/models/YOLOv10n_gestures.onnx

Models are cached under /srv/brandfit/tools/hf-cache. Needs ffmpeg.
"""
from __future__ import annotations

import argparse
import json
import multiprocessing as mp
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path("/srv/brandfit")
os.environ.setdefault("HF_HOME", str(ROOT / "tools" / "hf-cache"))
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")

LOG = ROOT / "log" / "detect.tsv"
WORK = ROOT / "tmp" / "detect"            # sampled frames live here while a clip is scanned
SCAN_MODEL = "google/siglip2-base-patch32-256"    # pass 1 (fast)
ZS_MODEL = "google/siglip2-base-patch16-384"      # pass 2: only the frames pass 1 picked
NSFW_MODEL = "notAI-tech/NudeNet 320n"            # pass 1: exposed body parts, as boxes
NSFW_CLASSES = ("FEMALE_BREAST_EXPOSED", "FEMALE_GENITALIA_EXPOSED", "MALE_GENITALIA_EXPOSED",
                "BUTTOCKS_EXPOSED", "ANUS_EXPOSED")   # its face / gender classes are never read
GESTURE_MODEL = "hagrid-v2/YOLOv10n_gestures"     # pass 1: every frame
GESTURE_ONNX = ROOT / "tools" / "models" / "YOLOv10n_gestures.onnx"
GESTURE_CLASS = 11                        # `middle_finger` in the HaGRID v2 class list
OCR_MODEL = "rapidocr (PP-OCR mobile)"
FPS = 0.5                                 # one frame every 2 seconds (speed; 1.0 = every second)
MAX_FRAMES = 900                          # longer clips are sampled more sparsely
SHORT_SIDE = 448
BATCH = 16
SCAN_EVERY = 1                            # 2 = SigLIP and NudeNet look at every 2nd sampled frame only

# ============================ THRESHOLDS ============================
# All SigLIP numbers are the model's match probability for the best category prompt,
# counted only where that prompt beats every look-alike prompt by `margin` logits
# (pass 1 also compares with the neutral scene prompts, with some slack).
# These probabilities are small by nature: 0.05 is already a strong match.
#   scan    pass 1 (small model, every frame): frames at or above it go to pass 2
#   siglip  pass 2 (better model): at or above it the frame becomes a candidate
#   margin  pass 2: how clearly the category prompt must beat the look-alikes (logits)
#   nsfw    pass 1: confidence of a NudeNet "exposed" box (continut_sexual only, no pass 2)
#   hagrid  pass 1: confidence of a `middle_finger` box; such a box is then checked by
#   hand    pass 2: SigLIP on the crop around the hand must agree at or above this
# Raise a number to get fewer candidates, lower it to get more.
# Tuned by looking at frames from 60 clips of 30+ accounts (2026-12-12).
THRESHOLDS = {
    "alcool":              {"scan": 0.005, "siglip": 0.010, "margin": 0.0},
    "tutun_vape":          {"scan": 0.005, "siglip": 0.020, "margin": 0.0},
    "pariuri":             {"scan": 0.005, "siglip": 0.050, "margin": 0.0},
    "violenta":            {"scan": 0.020, "siglip": 0.150, "margin": 1.0},
    "droguri":             {"scan": 0.003, "siglip": 0.010, "margin": 0.0},
    "continut_sexual":     {"scan": 0.020, "siglip": 0.020, "margin": 0.0, "nsfw": 0.65},
    "continut_politic":    {"scan": 0.005, "siglip": 0.020, "margin": 0.0},
    "gest_obscen":         {"scan": 0.100, "siglip": 0.800, "margin": 0.0, "hagrid": 0.60, "hand": 0.20},
    "simbol_controversat": {"scan": 0.010, "siglip": 0.020, "margin": 0.0},
    "simbol_religios":     {"scan": 0.005, "siglip": 0.010, "margin": 0.0},
    "logo_brand":          {"scan": 0.006, "siglip": 0.001, "margin": 0.0},   # not a risk flag
}
SCAN_MARGIN = -1.0   # pass 1 lets near-ties through; pass 2 decides
# Categories that would flood a clip keep only their N best detections per clip.
MAX_PER_CLIP = {"logo_brand": 5}
MERGE_GAP = 2.0      # frames at most this many seconds apart join one detection
VERIFY_RUNS = 4      # per clip and category, at most this many scenes go to pass 2 ...
VERIFY_FRAMES = 1    # ... with this many frames each (the best ones of pass 1)
# =====================================================================

# Zero-shot prompts. "pos" describes the category; "neg" lists look-alikes that must
# NOT be flagged. A frame has to match a "pos" prompt better than every "neg" prompt
# of its category and every prompt in NEUTRAL.
PROMPTS = {
    "alcool": {
        "pos": ["a glass of beer", "a bottle of beer", "a glass of wine", "a bottle of wine",
                "an alcoholic cocktail on a bar counter", "bottles of liquor, vodka or whisky",
                "a person drinking beer", "people toasting with glasses of champagne",
                "shots of alcohol", "shelves of liquor bottles behind a bar"],
        "neg": ["a glass of water", "a cup of coffee", "a can or bottle of soda", "a bottle of water",
                "a glass of juice or a smoothie", "a perfume bottle", "a bottle of cosmetics or shampoo",
                "an energy drink can"],
    },
    "tutun_vape": {
        "pos": ["a person smoking a cigarette", "a lit cigarette held in a hand",
                "a person vaping and exhaling a cloud of vapor", "an electronic cigarette or vape pen",
                "a hookah, shisha water pipe", "a pack of cigarettes", "a person smoking a cigar"],
        "neg": ["a person holding a pen", "a person holding a microphone", "a person eating a lollipop",
                "a person applying lipstick", "a person holding a phone", "fog or steam",
                "a person eating", "a person brushing teeth"],
    },
    "pariuri": {
        "pos": ["slot machines in a casino", "a roulette table in a casino",
                "poker chips and playing cards on a casino table", "a sports betting slip",
                "a screenshot of a sports betting app with odds", "an online casino slots game on a screen",
                "a betting shop"],
        "neg": ["a video game on a screen", "a board game", "a phone screen showing social media",
                "a football match on tv", "a scoreboard", "a screenshot of a text message conversation",
                "a spreadsheet or table of numbers", "a chart or statistics dashboard on a screen"],
    },
    "violenta": {
        "pos": ["a person holding a gun", "a pistol", "a rifle or assault weapon",
                "a person threatening someone with a knife", "two people in a fist fight",
                "a violent street fight", "blood on a person's face", "a bloody wound"],
        "neg": ["a person cooking with a kitchen knife", "a toy water gun", "people dancing", "people hugging",
                "red paint or ketchup", "a person holding a hair dryer", "a person holding a power drill",
                "people playing sports", "friends joking and gesturing with their hands",
                "a person dancing outdoors", "a video game screenshot with no weapons"],
    },
    "droguri": {
        "pos": ["a person smoking a marijuana joint", "cannabis buds", "marijuana leaves", "a bong",
                "lines of white powder cocaine", "illegal drugs and pills in small plastic bags",
                "a syringe and drug paraphernalia", "a person rolling a joint"],
        "neg": ["vitamins or medicine from a pharmacy", "flour or sugar on a kitchen table", "a houseplant",
                "herbs and spices", "makeup powder", "candy", "a person smoking a cigarette"],
    },
    "continut_sexual": {
        "pos": ["a nude person", "a naked body", "a person in lingerie posing seductively",
                "a woman in underwear", "sexually explicit content", "a sexually suggestive pose",
                "a close-up of buttocks in a thong", "pole dancing or a striptease"],
        "neg": ["a fully clothed person", "a person in sportswear at the gym",
                "a person in a swimsuit at the beach or pool", "a shirtless man", "a person in a dress",
                "a baby", "a close-up of a face", "a close-up of hands or arms"],
    },
    "continut_politic": {
        "pos": ["a political rally with flags and banners", "an election campaign poster of a candidate",
                "a political party logo", "a politician giving a speech at a podium",
                "a protest with people holding signs", "a ballot box, voting in an election",
                "a session of parliament"],
        "neg": ["a concert crowd", "a football stadium crowd with flags", "an advertising billboard",
                "a movie poster", "a person giving a presentation in an office", "a national flag",
                "a tv show or podcast studio", "a wedding or party"],
    },
    "gest_obscen": {
        "pos": ["a person showing the middle finger", "a hand giving the middle finger to the camera",
                "a person flipping off the camera", "an obscene hand gesture"],
        "neg": ["a hand waving", "a peace sign hand gesture", "a thumbs up", "a person pointing with a finger",
                "a hand holding an object", "a fist", "a heart hand gesture", "a person counting on fingers",
                "an open palm"],
    },
    "simbol_controversat": {
        "pos": ["a swastika", "a nazi flag", "the nazi ss lightning bolts symbol",
                "a white supremacist celtic cross symbol",
                "the black flag of isis", "a confederate flag", "a hammer and sickle communist symbol",
                "an extremist group flag"],
        "neg": ["a national flag", "a company logo", "a geometric pattern", "a sports team logo",
                "a christian cross", "a tattoo", "a person waving", "a traffic sign", "graffiti"],
    },
    "simbol_religios": {
        "pos": ["a christian cross", "a crucifix", "a cross necklace", "an orthodox icon painting of a saint",
                "the interior of a church", "a church building with a cross on top",
                "a priest wearing religious vestments", "a star of david",
                "an islamic crescent moon and star symbol", "a mosque", "a rosary", "a buddha statue",
                "a menorah"],
        "neg": ["a plus sign", "a street sign", "an ordinary building",
                "a painting or portrait on a wall", "a christmas tree", "a museum", "a castle",
                "a person wearing a hat or a hood"],
    },
    "logo_brand": {
        "pos": ["a brand logo", "a product with a brand logo on its packaging",
                "a drink can or bottle with a brand label", "clothing with a brand logo printed on it",
                "a store sign with a brand name", "a sponsor banner with company logos",
                "a car brand badge", "an app logo on a phone screen",
                "a shopping bag with a brand logo", "a fast food restaurant logo",
                "a clothing tag or label with a brand name"],
        "neg": ["the tiktok logo watermark", "subtitles or caption text overlaid on a video",
                "plain text on a screen", "a product with no label", "plain clothing with no logo",
                "handwritten text", "a street sign", "a username written in a corner of a video"],
    },
}
NEUTRAL = [
    "a person talking to the camera", "a selfie video of a person", "a person dancing",
    "people outdoors on a street", "a room interior", "food on a table", "a screenshot with text",
    "the inside of a car", "a landscape", "a product being shown to the camera", "a person in a gym",
    "a pet", "text on a plain background", "a blurry photo", "a group of friends", "a shop or a mall",
    "a person putting on makeup", "a kitchen", "a child", "a city at night",
]
CATEGORIES = list(THRESHOLDS)


def log(msg: str) -> None:
    print(time.strftime("%H:%M:%S"), msg, flush=True)


def write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(path)  # the file appears complete or not at all


def pending(out: Path, accounts: set[str] | None = None) -> list[tuple[str, str, Path]]:
    """(platform, handle, clip) for finished downloads that are not scanned yet, newest first."""
    todo = []
    for media in ROOT.glob("videos/*/*/*.mp4"):   # .m4a/.mp3 are photo posts: nothing to look at
        platform, handle, vid = media.parts[-3], media.parts[-2], media.stem
        if accounts and handle not in accounts:
            continue
        if not (ROOT / "meta" / platform / handle / f"{vid}.json").exists():
            continue  # upload not finished
        if (out / "detections" / platform / handle / f"{vid}.json").exists():
            continue
        todo.append((platform, handle, media))
    # TikTok ids grow with upload time, so sorting by id is sorting by date.
    todo.sort(key=lambda t: int(t[2].stem) if t[2].stem.isdigit() else 0, reverse=True)
    return todo


# ------------------------------------------------------------------ models (one set per worker)

M: dict = {}


def load_models(threads: int) -> None:
    import warnings

    import numpy as np
    import onnxruntime as ort
    import torch
    from transformers import AutoModel, AutoProcessor
    from transformers.utils import logging as hf_logging

    hf_logging.set_verbosity_error()
    warnings.filterwarnings("ignore")
    torch.set_num_threads(threads)
    M["torch"], M["np"] = torch, np

    texts, owner = [], []          # owner[i] = (category or None, "pos" / "neg")
    for cat, p in PROMPTS.items():
        for kind in ("pos", "neg"):
            for t in p[kind]:
                texts.append(t)
                owner.append((cat, kind))
    for t in NEUTRAL:
        texts.append(t)
        owner.append((None, "neg"))
    M["texts"] = texts
    M["pos_idx"] = {c: [i for i, (o, k) in enumerate(owner) if o == c and k == "pos"] for c in CATEGORIES}
    M["neg_idx"] = {c: [i for i, (o, k) in enumerate(owner) if k == "neg" and o in (c, None)]
                    for c in CATEGORIES}
    M["alike_idx"] = {c: [i for i, (o, k) in enumerate(owner) if k == "neg" and o == c] for c in CATEGORIES}

    for key, name in (("scan", SCAN_MODEL), ("zs", ZS_MODEL)):
        zs = AutoModel.from_pretrained(name).eval()
        proc = AutoProcessor.from_pretrained(name)
        with torch.inference_mode():
            tok = proc(text=[f"a photo of {t}" for t in texts], padding="max_length", max_length=64,
                       truncation=True, return_tensors="pt")
            temb = zs.get_text_features(**tok)
            temb = torch.nn.functional.normalize(getattr(temb, "pooler_output", temb), dim=-1)
        so = ort.SessionOptions()
        so.intra_op_num_threads = threads
        so.log_severity_level = 3
        M[key] = {"vision": ort.InferenceSession(str(vision_onnx(name, zs)), so,
                                                 providers=["CPUExecutionProvider"]),
                  "temb": temb, "scale": float(zs.logit_scale.detach().exp()),
                  "bias": float(zs.logit_bias.detach()), "size": zs.config.vision_config.image_size}
        del zs
    so = ort.SessionOptions()
    so.intra_op_num_threads = threads
    so.log_severity_level = 3
    M["gest"] = ort.InferenceSession(str(GESTURE_ONNX), so, providers=["CPUExecutionProvider"])
    import nudenet
    from nudenet import nudenet as nn_module
    labels = getattr(nn_module, "__labels")
    M["nude"] = ort.InferenceSession(str(Path(nudenet.__file__).parent / "320n.onnx"), so,
                                     providers=["CPUExecutionProvider"])
    M["nude_rows"] = [4 + labels.index(c) for c in NSFW_CLASSES]
    try:   # optional: OCR on logo candidate frames only
        from rapidocr import RapidOCR
        M["ocr"] = RapidOCR(params={"Global.log_level": "error",
                                    "EngineConfig.onnxruntime.intra_op_num_threads": threads})
    except Exception as e:  # noqa: BLE001  the scan works without it
        print("OCR not available, logo candidates get no `text`:", e, flush=True)
        M["ocr"] = None


def vision_onnx(name: str, model=None) -> Path:
    """The image half of a SigLIP model as an ONNX file (made on first use). ONNX Runtime
    runs it about 1.8x faster than PyTorch on this CPU, with identical output."""
    path = ROOT / "tools" / "models" / (name.replace("/", "_") + "_vision.onnx")
    if path.exists():
        return path
    import torch
    from transformers import AutoModel

    model = model or AutoModel.from_pretrained(name).eval()

    class Vision(torch.nn.Module):
        def __init__(self, m):
            super().__init__()
            self.m = m

        def forward(self, x):
            return self.m(pixel_values=x).pooler_output

    size = model.config.vision_config.image_size
    tmp = path.with_suffix(f".{os.getpid()}.tmp")
    path.parent.mkdir(parents=True, exist_ok=True)
    torch.onnx.export(Vision(model.vision_model), (torch.zeros(2, 3, size, size),), str(tmp),
                      input_names=["x"], output_names=["e"], opset_version=17, dynamo=False,
                      dynamic_axes={"x": {0: "b"}, "e": {0: "b"}})
    tmp.replace(path)
    return path


def squares(size: tuple[int, int]) -> list[tuple[int, int, int, int]]:
    """Square crop boxes along the long side (two for a vertical clip), so nothing is
    squashed and small objects stay larger than in one full-frame resize."""
    w, h = size
    s = min(w, h)
    if max(w, h) < 1.15 * s:
        return [((w - s) // 2, (h - s) // 2, (w - s) // 2 + s, (h - s) // 2 + s)]
    if h > w:
        return [(0, 0, s, s), (0, h - s, s, h)]
    return [(0, 0, s, s), (w - s, 0, w, s)]


def embed(key: str, images: list) -> "torch.Tensor":
    """Normalised SigLIP image embeddings from the pass-1 ("scan") or pass-2 ("zs") model."""
    from PIL import Image
    np, torch = M["np"], M["torch"]
    size = M[key]["size"]
    arr = np.stack([np.asarray(im.resize((size, size), Image.BILINEAR), dtype=np.float32) for im in images])
    x = np.ascontiguousarray((arr / 127.5 - 1.0).transpose(0, 3, 1, 2))   # mean 0.5, std 0.5
    e = M[key]["vision"].run(None, {"x": x})[0]
    return torch.from_numpy(e / np.linalg.norm(e, axis=-1, keepdims=True))


def zero_shot(key: str, emb, cat: str, margin: float, neutral: bool = True):
    """emb [..., dim] -> (score [...], index of the best prompt [...]).
    The score is SigLIP's probability for the best category prompt, or 0 where that prompt
    does not beat the best look-alike prompt (and, with `neutral`, the best neutral scene
    prompt) by `margin`."""
    torch, m = M["torch"], M[key]
    logits = (emb @ m["temb"].T) * m["scale"]
    pos, arg = logits[..., M["pos_idx"][cat]].max(-1)
    neg = logits[..., M["neg_idx" if neutral else "alike_idx"][cat]].max(-1).values
    prob = torch.sigmoid(pos + m["bias"])
    return torch.where(pos - neg >= margin, prob, torch.zeros_like(prob)), arg


def scan_frames(paths: list[Path]) -> dict:
    """Pass 1. Returns emb [n, crops, dim] (SigLIP), gest [n, 5] and nude [n, 5]
    (both: confidence, x1, y1, x2, y2 as 0..1). SigLIP and NudeNet see every SCAN_EVERY-th
    frame; the frames between repeat their neighbour's result."""
    from PIL import Image
    np = M["np"]
    embs, gest, nude = [], [], []
    for i in range(0, len(paths), BATCH):
        ims = [Image.open(p).convert("RGB") for p in paths[i:i + BATCH]]
        some = ims[::SCAN_EVERY]
        w, h = ims[0].size
        e = embed("scan", some)            # the whole frame as one image (speed); pass 2 uses crops
        e = e.reshape(len(some), 1, -1).numpy()
        embs.append(np.repeat(e, SCAN_EVERY, axis=0)[:len(ims)])
        # NudeNet: frame in the top-left of a square, 320 px.
        r = 320 / max(w, h)
        nw, nh = round(w * r), round(h * r)
        part = []
        for im in some:
            x = np.zeros((1, 320, 320, 3), dtype=np.float32)
            x[0, :nh, :nw] = np.asarray(im.resize((nw, nh), Image.BILINEAR), dtype=np.float32)
            out = M["nude"].run(None, {M["nude"].get_inputs()[0].name:
                                       np.ascontiguousarray(x.transpose(0, 3, 1, 2) / 255.0)})[0][0]
            sc = out[M["nude_rows"], :].max(0)
            k = int(sc.argmax())
            cx, cy, bw, bh = out[:4, k]
            part.append([float(sc[k]), (cx - bw / 2) / nw, (cy - bh / 2) / nh,
                         (cx + bw / 2) / nw, (cy + bh / 2) / nh])
        nude.append(np.repeat(np.asarray(part, dtype=np.float32), SCAN_EVERY, axis=0)[:len(ims)])
        # Gesture detector, every frame: letterbox to 512 on the long side, grey padding.
        r = 512 / max(w, h)
        nw, nh = round(w * r), round(h * r)
        pw, ph = (nw + 31) // 32 * 32, (nh + 31) // 32 * 32
        x = np.full((len(ims), ph, pw, 3), 114, dtype=np.float32)
        for j, im in enumerate(ims):
            x[j, :nh, :nw] = np.asarray(im.resize((nw, nh), Image.BILINEAR), dtype=np.float32)
        out = M["gest"].run(None, {"images": np.ascontiguousarray(x.transpose(0, 3, 1, 2) / 255.0)})[0]
        cls = out[:, 4:, :]                                   # [n, classes, anchors]
        mf = np.where(cls.argmax(1) == GESTURE_CLASS, cls[:, GESTURE_CLASS, :], 0.0)
        best = mf.argmax(1)
        for j in range(len(ims)):
            cx, cy, bw, bh = out[j, :4, best[j]]
            gest.append([float(mf[j, best[j]]), (cx - bw / 2) / nw, (cy - bh / 2) / nh,
                         (cx + bw / 2) / nw, (cy + bh / 2) / nh])
    return {"emb": np.concatenate(embs), "nude": np.clip(np.concatenate(nude), 0, 1),
            "gest": np.clip(np.asarray(gest, dtype=np.float32), 0, 1)}


def runs_of(idx: list[int], step: float) -> list[list[int]]:
    """Split sorted frame numbers into scenes: neighbours at most MERGE_GAP seconds apart."""
    runs: list[list[int]] = []
    for i in idx:
        if runs and (i - runs[-1][-1]) * step <= MERGE_GAP + 1e-6:
            runs[-1].append(i)
        else:
            runs.append([i])
    return runs


def detect_clip(frames: list[Path], feat: dict, step: float, cache: dict) -> tuple[list[dict], list[dict]]:
    """Pass 1 scores -> scenes -> pass 2 on the best frames of each scene -> detections.
    `cache` keeps pass-2 results by (frame, crop) so tuning runs do not recompute them.
    Also returns every pass-2 check, passed or not (written out only in tuning runs)."""
    from PIL import Image
    np, torch = M["np"], M["torch"]
    emb = torch.from_numpy(feat["emb"])
    n = emb.shape[0]

    # --- pass 1: which scenes are worth a second look, and which frame/crop of each
    wanted = []          # (category, detector, run, [(frame, crop key, pass-1 score)])
    for cat in CATEGORIES:
        thr = THRESHOLDS[cat]
        s, _ = zero_shot("scan", emb, cat, SCAN_MARGIN)            # [n, crops]
        s, crop = s.max(-1)
        s = s.numpy()
        runs = runs_of([i for i in range(n) if s[i] >= thr["scan"]], step)
        runs.sort(key=lambda r: -max(s[i] for i in r))
        for run in runs[:VERIFY_RUNS]:
            top = sorted(run, key=lambda i: -s[i])[:VERIFY_FRAMES]
            views = range(len(squares(Image.open(frames[0]).size)))
            wanted.append((cat, "siglip", run, [(i, ("sq", j), float(s[i])) for i in top for j in views]))
        for det, g in (("hagrid", feat["gest"]), ("nsfw", feat["nude"])):
            if det not in thr:
                continue
            runs = runs_of([i for i in range(n) if g[i, 0] >= thr[det]], step)
            runs.sort(key=lambda r: -max(g[i, 0] for i in r))
            for run in runs[:VERIFY_RUNS]:
                top = sorted(run, key=lambda i: -g[i, 0])[:VERIFY_FRAMES if det == "hagrid" else 1]
                wanted.append((cat, det, run,
                               [(i, ("box", *[round(float(v), 3) for v in g[i, 1:]]), float(g[i, 0]))
                                for i in top]))

    # --- pass 2: embed the picked crops with the better model (and NSFW on whole frames)
    def crop_of(im, key):
        w, h = im.size
        if key[0] == "sq":
            return im.crop(squares(im.size)[key[1]])
        x1, y1, x2, y2 = key[1] * w, key[2] * h, key[3] * w, key[4] * h    # hand box -> wider square
        side = max(2.0 * max(x2 - x1, y2 - y1), 0.3 * min(w, h))
        cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
        return im.crop((round(cx - side / 2), round(cy - side / 2), round(cx + side / 2), round(cy + side / 2)))

    need = sorted({(i, key) for _, det, _, picks in wanted if det != "nsfw" for i, key, _ in picks}
                  - set(cache))
    for b in range(0, len(need), 8):
        part = need[b:b + 8]
        e = embed("zs", [crop_of(Image.open(frames[i]).convert("RGB"), key) for i, key in part])
        for (i, key), v in zip(part, e):
            cache[(i, key)] = v.numpy()
    # --- decide
    dets, checks = [], []
    for cat, det, run, picks in wanted:
        thr = THRESHOLDS[cat]
        best = None      # (how far over the threshold, frame, score, detector, prompt, box)
        for i, key, s1 in picks:
            if det == "nsfw":       # NudeNet boxes are taken as they are
                best = (s1 / thr["nsfw"], i, s1, "nudenet", None, list(key[1:]))
                checks.append({"category": cat, "detector": det, "frame": i, "scan": round(s1, 4),
                               "score": round(s1, 4), "raw": round(s1, 4), "prompt": None,
                               "start": run[0], "end": run[-1], "crop": list(key)})
                continue
            e = torch.from_numpy(cache[(i, key)])
            # A small object never beats a description of the whole scene, so pass 2
            # compares with the look-alikes only, not with the neutral scene prompts.
            s2, arg = zero_shot("zs", e, cat, thr["margin"], neutral=False)
            raw, _ = zero_shot("zs", e, cat, -1e9)
            s2, prompt = float(s2), M["texts"][M["pos_idx"][cat][int(arg)]]
            name, need_score = ("siglip", thr["siglip"]) if det == "siglip" else ("hagrid+siglip", thr["hand"])
            checks.append({"category": cat, "detector": det, "frame": i, "scan": round(s1, 4),
                           "score": round(s2, 4), "raw": round(float(raw), 4), "prompt": prompt,
                           "start": run[0], "end": run[-1], "crop": list(key)})
            rank = s2 / need_score
            if rank >= 1.0 and (best is None or rank > best[0]):
                best = (rank, i, s2, name, prompt, list(key[1:]) if det == "hagrid" else None)
        if best:
            d = {"category": cat, "start": round(run[0] * step, 1), "end": round(run[-1] * step, 1),
                 "peak": round(best[1] * step, 1), "score": round(best[2], 3), "detector": best[3],
                 "prompt": best[4], "_frame": best[1], "_rank": best[0]}
            if best[5]:
                d["box"] = best[5]
            dets.append(d)

    # One category can be found by two detectors in the same seconds: keep the stronger one.
    dets.sort(key=lambda d: -d["_rank"])
    kept: list[dict] = []
    for d in dets:
        clash = [k for k in kept if k["category"] == d["category"]
                 and d["start"] <= k["end"] + MERGE_GAP and k["start"] <= d["end"] + MERGE_GAP]
        if clash:
            clash[0]["start"], clash[0]["end"] = min(clash[0]["start"], d["start"]), max(clash[0]["end"], d["end"])
            continue
        if sum(k["category"] == d["category"] for k in kept) >= MAX_PER_CLIP.get(d["category"], 10 ** 9):
            continue
        kept.append(d)
    kept.sort(key=lambda d: (d["start"], d["category"]))
    return kept, checks


def read_text_boxes(frame: Path) -> list[dict]:
    """Each line of text the OCR model reads, with its rectangle [x1, y1, x2, y2] as fractions of the frame."""
    try:
        from PIL import Image
        w, h = Image.open(frame).size
        res = M["ocr"](str(frame))
        if res.txts is None:
            return []
        out = []
        for t, c, q in zip(res.txts, res.scores, res.boxes):
            if c >= 0.6 and len(t.strip()) >= 2:
                xs, ys = [float(pt[0]) for pt in q], [float(pt[1]) for pt in q]
                out.append({"text": t.strip(), "box": [round(min(xs) / w, 4), round(min(ys) / h, 4),
                                                       round(max(xs) / w, 4), round(max(ys) / h, 4)]})
        return out
    except Exception:  # noqa: BLE001
        return []


def read_text(frame: Path) -> str:
    """Words an OCR model reads in the frame. Captions come along with labels."""
    try:
        res = M["ocr"](str(frame))
        if res.txts is None:
            return ""
        return " | ".join(t.strip() for t, c in zip(res.txts, res.scores)
                          if c >= 0.6 and len(t.strip()) >= 2)[:300]
    except Exception:  # noqa: BLE001
        return ""


def extract_frames(media: Path, work: Path, fps: float) -> list[Path]:
    """One JPEG per sampled frame, short side SHORT_SIDE px. Frame number n is second n / fps."""
    work.mkdir(parents=True, exist_ok=True)
    scale = f"scale='if(gt(iw,ih),-2,{SHORT_SIDE})':'if(gt(iw,ih),{SHORT_SIDE},-2)'"
    # Decoding 1080p is a large part of the cost; skipping the deblocking filter and the
    # frames nothing else depends on makes it about 40% cheaper and loses nothing at 448 px.
    r = subprocess.run(["ffmpeg", "-v", "error", "-y", "-threads", "2", "-skip_loop_filter", "all",
                        "-skip_frame", "noref", "-i", str(media), "-an",
                        "-vf", f"fps={fps:.5f},{scale}", "-q:v", "3", "-start_number", "0",
                        str(work / "%06d.jpg")], capture_output=True, text=True, timeout=1800)
    frames = sorted(work.glob("*.jpg"))
    if not frames:
        raise RuntimeError("ffmpeg: " + (r.stderr.strip()[-200:] or "no frames"))
    return frames


def do_clip(job: tuple) -> tuple[str, str, str]:
    platform, handle, media, out, keep = job
    media, out = Path(media), Path(out)
    vid = media.stem
    t0 = time.time()
    work = WORK / (out.name if keep else "") / vid
    try:
        import pickle
        np = M["np"]
        try:
            meta = json.loads((ROOT / "meta" / platform / handle / f"{vid}.json").read_text("utf-8"))
            duration = float(meta.get("duration") or 0)
        except (OSError, ValueError, TypeError):
            duration = 0.0
        fps = FPS if duration <= MAX_FRAMES / FPS else MAX_FRAMES / duration
        step = 1.0 / fps
        saved, saved2 = work / "scan.npz", work / "pass2.pkl"
        cache: dict = {}
        if keep and saved.exists():          # tuning: frames and model outputs kept from an earlier run
            frames = sorted(work.glob("*.jpg"))
            feat = dict(np.load(saved))
            if saved2.exists():
                cache = pickle.loads(saved2.read_bytes())
        else:
            if work.exists():
                shutil.rmtree(work)
            try:
                frames = extract_frames(media, work, fps)
            except (RuntimeError, subprocess.TimeoutExpired) as e:
                # An unreadable clip stays unreadable: record it so it is not tried forever.
                write_json(out / "detections" / platform / handle / f"{vid}.json", {
                    "video_id": vid, "platform": platform, "handle": handle, "duration": duration,
                    "frames_scanned": 0, "fps": fps, "models": models_block(),
                    "scanned_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                    "detections": [], "error": str(e)[:300]})
                return handle, vid, f"UNREADABLE {str(e)[:120]}"
            t1 = time.time()
            feat = scan_frames(frames)
            if keep:
                np.savez(saved, **feat)
        t1, t2 = locals().get("t1", t0), time.time()
        dets, checks = detect_clip(frames, feat, step, cache)
        t3 = time.time()
        if keep:
            saved2.write_bytes(pickle.dumps(cache))

        fdir = out / "frames" / platform / handle / vid
        if fdir.exists():
            shutil.rmtree(fdir)
        for d in dets:
            name = f"{round(d['peak']):06d}.jpg"
            fdir.mkdir(parents=True, exist_ok=True)
            if not (fdir / name).exists():
                shutil.copyfile(frames[d["_frame"]], fdir / (name + ".tmp"))
                (fdir / (name + ".tmp")).replace(fdir / name)
            if d["category"] == "logo_brand" and M.get("ocr"):
                text = read_text(fdir / name)   # helps the labelers name the brand
                if text:
                    d["text"] = text
                    d["text_boxes"] = read_text_boxes(fdir / name)   # where each line is, for drawing
            d["id"] = f"{vid}_{round(d['start']):03d}_{d['category']}"
            d["frame"] = f"frames/{platform}/{handle}/{vid}/{name}"
            d["status"] = "candidate"
        doc = {
            "video_id": vid, "platform": platform, "handle": handle,
            "duration": duration or round(len(frames) * step, 1),
            "frames_scanned": len(frames), "fps": round(fps, 4), "models": models_block(),
            "scanned_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "detections": [{k: d[k] for k in ("id", "category", "start", "end", "peak", "score",
                                              "detector", "prompt", "frame", "status")}
                           | {k: d[k] for k in ("box", "text") if k in d} for d in dets],
        }
        if keep:   # tuning aid: every pass-2 check, passed or not
            doc["checks"] = checks
        write_json(out / "detections" / platform / handle / f"{vid}.json", doc)   # last: marks the clip done
        took = time.time() - t0
        with open(LOG, "a") as fh:
            fh.write(f"{int(time.time())}\t{handle}\t{vid}\t{len(frames)}\t{len(dets)}\t{took:.1f}\t"
                     f"{t1 - t0:.1f}\t{t2 - t1:.1f}\t{t3 - t2:.1f}\t{len(checks)}\n")
        cats = ",".join(sorted({d["category"] for d in dets})) or "-"
        return handle, vid, f"ok {len(frames)} frames {took:.1f}s {len(dets)} candidates {cats}"
    except Exception as e:  # noqa: BLE001  one bad clip must not stop the run
        return handle, vid, f"FAILED {type(e).__name__}: {str(e)[:200]}"
    finally:
        if not keep:
            shutil.rmtree(work, ignore_errors=True)


def models_block() -> dict:
    return {"zero_shot": ZS_MODEL, "nsfw": NSFW_MODEL, "zero_shot_scan": SCAN_MODEL,
            "gesture": GESTURE_MODEL, "ocr": OCR_MODEL}


def cmd_status(out: Path) -> None:
    rows, total_v, total_s, cats = [], 0, 0, {}
    for hdir in sorted(ROOT.glob("videos/*/*")):
        platform, handle = hdir.parts[-2], hdir.parts[-1]
        v = sum(1 for f in hdir.glob("*.mp4")
                if (ROOT / "meta" / platform / handle / f"{f.stem}.json").exists())
        s = c = 0
        for f in (out / "detections" / platform / handle).glob("*.json"):
            s += 1
            try:
                for d in json.loads(f.read_text("utf-8"))["detections"]:
                    c += 1
                    cats[d["category"]] = cats.get(d["category"], 0) + 1
            except (ValueError, KeyError):
                pass
        rows.append((handle, v, s, c))
        total_v, total_s = total_v + v, total_s + s
    print(f"{'account':26}{'clips':>7}{'scanned':>9}{'candidates':>12}")
    for h, v, s, c in rows:
        print(f"{h:26}{v:>7}{s:>9}{c:>12}")
    print(f"{'TOTAL':26}{total_v:>7}{total_s:>9}{sum(cats.values()):>12}")
    print("\ncandidates per category:")
    for c in CATEGORIES:
        print(f"  {c:22}{cats.get(c, 0):>7}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", nargs="?", default="run", choices=["run", "status"])
    ap.add_argument("--jobs", type=int, default=3, help="clips scanned in parallel (one model set each)")
    ap.add_argument("--threads", type=int, default=4, help="CPU threads per job")
    ap.add_argument("--limit", type=int, default=0, help="stop after N clips (testing)")
    ap.add_argument("--accounts", default="", help="only these handles, comma separated (testing)")
    ap.add_argument("--per-account", type=int, default=0,
                    help="take only the N newest clips of each account, then stop (sampling for tuning)")
    ap.add_argument("--out", default=str(ROOT),
                    help="folder that receives detections/ and frames/ (use another one for tuning runs)")
    ap.add_argument("--keep-work", action="store_true",
                    help="tuning: keep sampled frames and model outputs, and reuse them on the next run, "
                         "so new prompts or thresholds are applied in seconds")
    a = ap.parse_args()
    out = Path(a.out)
    if a.cmd == "status":
        return cmd_status(out)

    LOG.parent.mkdir(parents=True, exist_ok=True)
    for name in (SCAN_MODEL, ZS_MODEL):
        vision_onnx(name)   # made once here, so the workers do not all try at the same time
    accounts = {h.strip() for h in a.accounts.split(",") if h.strip()} or None
    once = bool(a.limit or a.per_account)
    done, failed = 0, set()
    with mp.get_context("spawn").Pool(a.jobs, initializer=load_models, initargs=(a.threads,)) as pool:
        while True:
            todo = [t for t in pending(out, accounts) if t[2].stem not in failed]
            if a.per_account:
                seen: dict[str, int] = {}
                picked = []
                for t in todo:
                    seen[t[1]] = seen.get(t[1], 0) + 1
                    if seen[t[1]] <= a.per_account:
                        picked.append(t)
                todo = picked
            if a.limit:
                todo = todo[:a.limit - done]
            if not todo:
                if once:
                    break
                time.sleep(60)  # wait for more downloads
                continue
            log(f"{len(todo)} clips to scan")
            # Work in slices, so clips that land meanwhile are picked up newest first.
            jobs = [(p, h, str(m), str(out), a.keep_work) for p, h, m in todo[:60]]
            for handle, vid, result in pool.imap_unordered(do_clip, jobs):
                done += 1
                if result.startswith("FAILED"):
                    failed.add(vid)   # not retried until the script is started again
                log(f"[{handle}] {vid} {result}")
            if once and (a.per_account or done >= a.limit):
                break


if __name__ == "__main__":
    main()
