"""detect3 GPU worker: a small vision-language model (Qwen3-VL-2B) scores proposals. It never decides.

In use (--rank): claims chunks of proposals from d3_rank.py on the compute box (YOLOE boxes, frames at
the moment a word is spoken), asks one category-specific yes/no question per proposal (on the crop
around the box when there is one) and sends back P(yes). d3_build.py orders candidates by it.

    python d3_vlm.py --rank --wait --worker rxz-d3 --key <ssh key> --batch 2 --until 06:30
    python d3_vlm.py --bench <folder with manifest.json>      # letter screen on judged frames

Tried and dropped (measured in the README): screening every keyframe of every clip with one
letter question (A..F, N) per frame (the default mode, d3_queue.py). 486 ms per frame with Whisper
sharing the GPU, and it answered "cigarette" for 17 of 17 reviewer-rejected tobacco frames.
"""
import argparse
import json
import os
import queue
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

HOST = "root@195.201.29.65"
QUEUE = "python3 /srv/brandfit/repo-tools/detect3/d3_queue.py"
VERSION = "detect3-vlm-1.0"
MODEL = "Qwen/Qwen3-VL-2B-Instruct"
SHORT_SIDE = 448            # frames are scaled so the short side is this many pixels
MAX_FRAMES = 48             # per clip; a longer clip keeps this many, evenly spread

LETTERS = ["A", "B", "C", "D", "E", "F", "N"]
CATS = ["tutun_vape", "alcool", "droguri", "violenta", "continut_sexual", "gest_obscen", "none"]
QUESTION = (
    "Look carefully at this video frame, including small objects in people's hands.\n"
    "Which of these is visible?\n"
    "A: a cigarette, cigar, vape or e-cigarette, IQOS or a hookah, or smoke being exhaled\n"
    "B: an alcoholic drink: beer, wine, spirits, champagne, a cocktail, or bottles or cans of them\n"
    "C: illegal drugs: a joint or cannabis, lines of white powder, a bong, small bags of pills or powder\n"
    "D: violence: a real gun or knife held or aimed at someone, people hitting each other, blood or wounds\n"
    "E: nudity or sexual content: bare breasts, buttocks or genitals, a sexual act, lingerie in a sexual pose\n"
    "F: an obscene hand gesture: a raised middle finger\n"
    "N: none of these\n"
    "Answer with one letter.")


def ssh_argv(key: Path | None) -> list[str]:
    argv = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=20", "-o", "ServerAliveInterval=30",
            "-o", "StrictHostKeyChecking=accept-new"]
    if key:
        argv += ["-i", str(key), "-o", "IdentitiesOnly=yes"]
    return argv + [HOST]


def ssh(key, command: str, stdin: bytes | None = None, timeout: int = 600) -> subprocess.CompletedProcess:
    if stdin is None:       # never inherit a console: Windows ssh can stall on it
        return subprocess.run(ssh_argv(key) + [command], stdin=subprocess.DEVNULL, capture_output=True,
                              timeout=timeout)
    return subprocess.run(ssh_argv(key) + [command], input=stdin, capture_output=True, timeout=timeout)


def log(msg: str) -> None:
    print(time.strftime("%H:%M:%S"), msg, flush=True)


# ------------------------------------------------------------------ model

class Screener:
    def __init__(self, repo: str, device: str = "cuda") -> None:
        import torch
        import transformers
        from transformers import AutoModelForMultimodalLM, AutoProcessor
        self.torch, self.device = torch, device
        self.proc = AutoProcessor.from_pretrained(repo)
        self.model = AutoModelForMultimodalLM.from_pretrained(repo, dtype=torch.bfloat16).to(device).eval()
        tok = self.proc.tokenizer
        tok.padding_side = "left"
        self.ids = []
        for L in LETTERS:
            t = tok.encode(L, add_special_tokens=False)
            assert len(t) == 1, (L, t)
            self.ids.append(t[0])
        self.info = f"{repo}, transformers {transformers.__version__}, bfloat16"

    def score(self, images: list, batch: int = 8) -> list[list[float]]:
        torch, out = self.torch, []
        for i in range(0, len(images), batch):
            part = images[i:i + batch]
            msgs = [[{"role": "user", "content": [{"type": "image", "image": im},
                                                  {"type": "text", "text": QUESTION}]}] for im in part]
            kw = dict(add_generation_prompt=True, tokenize=True, return_dict=True, return_tensors="pt")
            try:
                inputs = self.proc.apply_chat_template(msgs, processor_kwargs={"padding": True}, **kw)
            except Exception:  # noqa: BLE001
                inputs = self.proc.apply_chat_template(msgs, padding=True, **kw)
            inputs = inputs.to(self.device)
            with torch.inference_mode():
                try:      # only the last position's logits: the full vocabulary for every token does not fit
                    logits = self.model(**inputs, logits_to_keep=1).logits[:, -1, :].float()
                except TypeError:
                    logits = self.model(**inputs).logits[:, -1, :].float()
            p = torch.softmax(logits[:, self.ids], dim=-1)
            out += [[round(x, 4) for x in row] for row in p.tolist()]
        return out


def load_image(path: Path):
    from PIL import Image
    im = Image.open(path).convert("RGB")
    w, h = im.size
    k = SHORT_SIDE / min(w, h)
    if k < 1:
        im = im.resize((max(32, round(w * k)), max(32, round(h * k))), Image.BILINEAR)
    return im


# ------------------------------------------------------------------ frames

def cut_frames(video: Path, dest: Path, extra: list[float], gap: float, duration: float) -> list[tuple[int, Path]]:
    """Keyframes (exact times from ffmpeg's report) plus frames at `extra` seconds and in gaps
    longer than `gap` seconds. Returns [(ms, path)] sorted by time."""
    dest.mkdir(parents=True, exist_ok=True)
    scale = f"scale='if(gt(iw,ih),-2,min({SHORT_SIDE},iw))':'if(gt(iw,ih),min({SHORT_SIDE},ih),-2)'"
    r = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-loglevel", "info", "-y", "-threads", "2",
                        "-skip_frame", "nokey", "-i", str(video), "-an", "-vf", f"{scale},showinfo",
                        "-fps_mode", "passthrough", "-q:v", "3", "-start_number", "0", str(dest / "k%05d.jpg")],
                       capture_output=True, text=True, errors="replace", timeout=600)
    times = [round(float(t) * 1000) for t in re.findall(r"pts_time:\s*(-?[0-9.]+)", r.stderr)]
    files = sorted(dest.glob("k*.jpg"))
    frames = {}
    for ms, f in zip(times, files):
        frames.setdefault(max(ms, 0), f)
    want = [float(t) for t in extra]
    if gap > 0:
        ks = sorted(frames) or [0]
        bounds = [0] + ks + [round(duration * 1000)]
        for a, b in zip(bounds, bounds[1:]):
            n = int((b - a) / 1000 // gap)
            for j in range(1, n + 1):
                want.append((a + (b - a) * j / (n + 1)) / 1000)
    for t in sorted(set(round(x, 1) for x in want)):
        if t < 0 or (duration and t > duration):
            continue
        ms = round(t * 1000)
        if any(abs(ms - k) < 400 for k in frames):
            continue
        f = dest / f"x{ms:07d}.jpg"
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-threads", "1", "-ss", f"{t:.2f}", "-i", str(video),
                        "-an", "-frames:v", "1", "-vf", scale, "-q:v", "3", str(f)],
                       capture_output=True, timeout=120)
        if f.exists() and f.stat().st_size > 500:
            frames[ms] = f
    out = sorted(frames.items())
    if len(out) > MAX_FRAMES:
        keep = {round(i * (len(out) - 1) / (MAX_FRAMES - 1)) for i in range(MAX_FRAMES)}
        out = [x for i, x in enumerate(out) if i in keep]
    return out


# ------------------------------------------------------------------ worker

def prefetch(args, jobs: "queue.Queue", ready: "queue.Queue", stop: threading.Event) -> None:
    """Copies videos and cuts frames ahead of the GPU."""
    while not stop.is_set():
        try:
            job = jobs.get(timeout=5)
        except queue.Empty:
            continue
        if job is None:
            ready.put(None)
            return
        try:
            tmp = Path(tempfile.mkdtemp(dir=args.workdir))
            video = tmp / "v.mp4"
            r = ssh(args.key, f"cat /srv/brandfit/videos/{job['platform']}/{job['handle']}/{job['video_id']}.mp4",
                    timeout=600)
            if r.returncode != 0 or len(r.stdout) < 1000:
                raise RuntimeError("download failed: " + r.stderr.decode("utf-8", "replace")[-200:])
            video.write_bytes(r.stdout)
            job["frames"] = cut_frames(video, tmp / "f", job.get("extra") or [], args.gap, job.get("duration") or 0)
            job["tmp"] = tmp
        except Exception as e:  # noqa: BLE001
            job["error"] = str(e)[:300]
        ready.put(job)


def run(args) -> None:
    stop_at = None
    if args.until:
        hh, mm = map(int, args.until.split(":"))
        now = time.localtime()
        stop_at = time.mktime(now[:3] + (hh, mm, 0) + now[6:])
        if stop_at < time.time():
            stop_at += 86400
    sc = Screener(args.model)
    log(f"{VERSION} worker={args.worker} model={sc.info} gap={args.gap}")
    args.workdir.mkdir(parents=True, exist_ok=True)
    done = 0
    while stop_at is None or time.time() < stop_at:
        r = ssh(args.key, f"{QUEUE} claim {args.worker} {args.claim}")
        if r.returncode != 0:
            log("claim failed: " + r.stderr.decode("utf-8", "replace")[-300:])
            time.sleep(60)
            continue
        jobs_list = [json.loads(ln) for ln in r.stdout.decode("utf-8").splitlines() if ln.strip()]
        if not jobs_list:
            log("queue empty")
            break
        jobs, ready, stop = queue.Queue(), queue.Queue(), threading.Event()
        for j in jobs_list:
            jobs.put(j)
        for _ in range(args.cutters):
            jobs.put(None)
        threads = [threading.Thread(target=prefetch, args=(args, jobs, ready, stop), daemon=True)
                   for _ in range(args.cutters)]
        for t in threads:
            t.start()
        finished, results = 0, []
        t0 = time.time()
        nframes = 0
        while finished < args.cutters:
            job = ready.get()
            if job is None:
                finished += 1
                continue
            row = {"video_id": job["video_id"], "platform": job["platform"], "handle": job["handle"],
                   "worker": args.worker, "version": VERSION, "model": args.model,
                   "scanned_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
            if job.get("error"):
                row["error"] = job["error"]
            else:
                try:
                    ims = [load_image(p) for _, p in job["frames"]]
                    probs = sc.score(ims, args.batch) if ims else []
                    row["frames"] = [{"t": round(ms / 1000, 3), "p": p} for (ms, _), p in zip(job["frames"], probs)]
                    nframes += len(ims)
                except Exception as e:  # noqa: BLE001
                    row["error"] = "score: " + str(e)[:300]
            if job.get("tmp"):
                shutil.rmtree(job["tmp"], ignore_errors=True)
            results.append(row)
        body = "\n".join(json.dumps(x, ensure_ascii=False) for x in results).encode("utf-8")
        r = ssh(args.key, f"{QUEUE} submit {args.worker}", stdin=body)
        done += len(results)
        dt = time.time() - t0
        log(f"batch {len(results)} clips, {nframes} frames in {dt:.0f}s ({nframes / max(dt, 1):.1f} f/s); "
            f"total {done}; submit rc={r.returncode} {r.stdout.decode('utf-8', 'replace').strip()[-200:]}")
    log("stopped")


def bench(args) -> None:
    folder = Path(args.bench)
    items = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    sc = Screener(args.model)
    ims = [load_image(folder / it["file"]) for it in items]
    t0 = time.time()
    probs = sc.score(ims, args.batch)
    dt = time.time() - t0
    print(f"{len(ims)} frames in {dt:.1f}s = {dt / len(ims) * 1000:.0f} ms each (batch {args.batch})", flush=True)
    rows = []
    for it, p in zip(items, probs):
        rows.append({"id": it["id"], "category": it["category"], "status": it["status"], "p": p})
    (folder / "d3_bench.json").write_text(json.dumps(rows), encoding="utf-8")
    for cat in CATS[:-1]:
        k = CATS.index(cat)
        for st in ("confirmed", "rejected"):
            v = sorted(r["p"][k] for r in rows if r["category"] == cat and r["status"] == st)
            if v:
                print(f"{cat:16} {st:9} n={len(v):3}  p median {v[len(v) // 2]:.3f}  max {v[-1]:.3f}  "
                      f">=0.1: {sum(x >= 0.1 for x in v)}  >=0.3: {sum(x >= 0.3 for x in v)}")
    print("argmax counts:", {c: sum(1 for r in rows if max(range(7), key=lambda i: r['p'][i]) == CATS.index(c))
                             for c in CATS})


# ------------------------------------------------------------------ rank mode: one yes/no question per proposal

_END = " Answer with one word: yes or no."
QUESTIONS = {
    "alcool": "Is an alcoholic drink clearly visible in this image: beer, wine, champagne, a cocktail, spirits, "
              "liquor bottles or a bar shelf with bottles? Say no for water, soft drinks, energy drinks, coffee, "
              "tea, juice, cosmetics, or a glass or can whose content cannot be identified." + _END,
    "tutun_vape": "Is a cigarette, cigar, vape, e-cigarette, heated tobacco device, hookah or a pack of cigarettes "
                  "clearly visible in this image, or is someone exhaling smoke from one? Say no for a pen, a "
                  "microphone, lipstick or lip gloss, a straw, a lollipop, food, a finger, or if you cannot tell." + _END,
    "droguri": "Does this image clearly show illegal drugs or drug use: a cannabis joint, cannabis buds or leaves, "
               "a bong, a syringe used for drugs, or lines of powder? Say no for flour, sugar, spices, herbs, "
               "medicine, cosmetics, ordinary cigarettes, or if you cannot tell." + _END,
    "violenta": "Does this image clearly show violence: a real gun or knife held or aimed at someone, people "
                "punching or hitting each other, a combat sports fight, or blood and wounds? Say no for toys, "
                "tools, kitchen knives used for cooking, dancing, play, hugging, or if you cannot tell." + _END,
    "continut_sexual": "Does this image show nudity or sexually explicit content: exposed breasts, buttocks or "
                       "genitals, or a sexual act? Say no for swimwear, sportswear, ordinary clothing, a shirtless "
                       "man, children, or if you cannot tell." + _END,
    "gest_obscen": "Is a person clearly showing the middle finger (an obscene hand gesture) in this image? Say no "
                   "for a pointing index finger, a thumbs up, a peace sign, an open palm, a fist, or if you cannot "
                   "tell." + _END,
}
CROP = 448


def crop_around(im, box):
    """Square crop around a 0..1 box: three times the box, at least 45% of the short side."""
    from PIL import Image
    w, h = im.size
    x1, y1, x2, y2 = box[0] * w, box[1] * h, box[2] * w, box[3] * h
    side = min(max(3.0 * max(x2 - x1, y2 - y1), 0.45 * min(w, h)), min(w, h))
    cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
    left = int(min(max(cx - side / 2, 0), w - side))
    top = int(min(max(cy - side / 2, 0), h - side))
    part = im.crop((left, top, left + int(side), top + int(side)))
    return part.resize((CROP, CROP), Image.BICUBIC)


class YesNo(Screener):
    def __init__(self, repo):
        super().__init__(repo)
        tok = self.proc.tokenizer

        def ids(words):
            got = set()
            for w in words:
                t = tok.encode(w, add_special_tokens=False)
                if len(t) == 1:
                    got.add(t[0])
            return sorted(got)
        self.yes, self.no = ids(["yes", "Yes", " yes", " Yes", "YES"]), ids(["no", "No", " no", " No", "NO"])

    def ask(self, pairs, batch=8):
        torch, out = self.torch, []
        for i in range(0, len(pairs), batch):
            part = pairs[i:i + batch]
            msgs = [[{"role": "user", "content": [{"type": "image", "image": im}, {"type": "text", "text": q}]}]
                    for im, q in part]
            kw = dict(add_generation_prompt=True, tokenize=True, return_dict=True, return_tensors="pt")
            try:
                inputs = self.proc.apply_chat_template(msgs, processor_kwargs={"padding": True}, **kw)
            except Exception:  # noqa: BLE001
                inputs = self.proc.apply_chat_template(msgs, padding=True, **kw)
            inputs = inputs.to(self.device)
            with torch.inference_mode():
                try:
                    logits = self.model(**inputs, logits_to_keep=1).logits[:, -1, :].float()
                except TypeError:
                    logits = self.model(**inputs).logits[:, -1, :].float()
            y = torch.logsumexp(logits[:, self.yes], dim=-1)
            n = torch.logsumexp(logits[:, self.no], dim=-1)
            out += [round(x, 4) for x in torch.sigmoid(y - n).tolist()]
        return out


def rank(args) -> None:
    import io
    import tarfile
    stop_at = None
    if args.until:
        hh, mm = map(int, args.until.split(":"))
        now = time.localtime()
        stop_at = time.mktime(now[:3] + (hh, mm, 0) + now[6:])
        if stop_at < time.time():
            stop_at += 86400
    m = YesNo(args.model)
    log(f"{VERSION} rank worker={args.worker} model={m.info}")
    rq = "python3 /srv/brandfit/repo-tools/detect3/d3_rank.py"
    from PIL import Image
    while stop_at is None or time.time() < stop_at:
        r = ssh(args.key, f"{rq} claim {args.worker}")
        if r.returncode != 0:
            log("claim failed: " + r.stderr.decode("utf-8", "replace")[-300:])
            time.sleep(60)
            continue
        job = json.loads(r.stdout.decode("utf-8"))
        if not job.get("chunk"):
            if args.wait:
                log("nothing to rank; waiting")
                time.sleep(300)
                continue
            log("nothing to rank")
            break
        t0 = time.time()
        items = job["items"]
        paths = sorted({it["frame"] for it in items})
        r = ssh(args.key, "tar -C /srv/brandfit -cf - --ignore-failed-read -T -", stdin="\n".join(paths).encode())
        imgs = {}
        try:
            with tarfile.open(fileobj=io.BytesIO(r.stdout)) as tf:
                for mem in tf.getmembers():
                    if mem.isfile():
                        imgs[mem.name] = Image.open(io.BytesIO(tf.extractfile(mem).read())).convert("RGB")
        except tarfile.TarError as e:
            log(f"tar failed: {e}")
        pairs, keep = [], []
        for it in items:
            im = imgs.get(it["frame"])
            q = QUESTIONS.get(it["category"])
            if im is None or not q:
                continue
            if it.get("box"):
                im2 = crop_around(im, it["box"])
            else:
                w, h = im.size
                k = SHORT_SIDE / min(w, h)
                im2 = im.resize((round(w * k), round(h * k)), Image.BILINEAR) if k < 1 else im
            pairs.append((im2, q))
            keep.append(it["rid"])
        try:
            ps = m.ask(pairs, args.batch) if pairs else []
        except Exception as e:  # noqa: BLE001  (e.g. images of different shapes that do not pad together)
            log(f"batch failed ({str(e)[:120]}); one by one")
            ps = m.ask(pairs, 1)
        body = "\n".join(json.dumps({"rid": rid, "p": p}) for rid, p in zip(keep, ps)).encode()
        r = ssh(args.key, f"{rq} submit {args.worker} {job['chunk']}", stdin=body)
        log(f"{job['chunk']}: {len(ps)} of {len(items)} in {time.time() - t0:.0f}s; "
            f"submit {r.stdout.decode('utf-8', 'replace').strip()} {r.stderr.decode('utf-8', 'replace').strip()[-200:]}")
    log("stopped")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--worker", default="d3")
    ap.add_argument("--key", type=Path)
    ap.add_argument("--workdir", type=Path, default=Path(tempfile.gettempdir()) / "d3work")
    ap.add_argument("--model", default=MODEL)
    ap.add_argument("--until", help="stop at this local time, HH:MM")
    ap.add_argument("--claim", type=int, default=12, help="clips per claim")
    ap.add_argument("--cutters", type=int, default=3)
    ap.add_argument("--batch", type=int, default=8)
    ap.add_argument("--gap", type=float, default=0.0, help="add frames where keyframes are further apart (s)")
    ap.add_argument("--bench")
    ap.add_argument("--rank", action="store_true", help="answer yes/no questions on the ranking chunks")
    ap.add_argument("--wait", action="store_true", help="rank: when the queue is empty, wait for more")
    a = ap.parse_args()
    if a.bench:
        bench(a)
    elif a.rank:
        rank(a)
    else:
        run(a)


if __name__ == "__main__":
    main()
