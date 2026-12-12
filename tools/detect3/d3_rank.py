"""detect3 ranking set (compute box). Gathers the proposals of the cheap generators and hands them
in chunks to the GPU worker (d3_vlm.py rank), which asks the vision model one yes/no question per
proposal. The answer orders the proposals; it never confirms anything.

    d3_rank.py prep                cut the frames the text priors need, write the chunks
    d3_rank.py claim <worker>      one chunk: JSON {chunk, items}
    d3_rank.py submit <worker> <chunk>   stdin: JSON lines {rid, p}
    d3_rank.py status

Proposals:
  v2    YOLOE-26 boxes from detect2 (detections_v2 `pending` + `detections`), frame = its keyframe
  text  a word in the transcript / speech flag / clip card with a time: frames at t-1.5, t, t+1.5
  textc a caption, hashtag, sticker or clip card without a time: 4 frames spread over the clip
"""
import json
import os
import shutil
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from d3_write import ROOT, cut_frame  # noqa: E402

WORK = ROOT / "tmp" / "detect3"
RANK = WORK / "rank"
CHUNK = 150
STALE = 20 * 60
CATS = ["tutun_vape", "alcool", "droguri", "violenta", "continut_sexual", "gest_obscen"]


def jl(p: Path) -> list[dict]:
    return [json.loads(x) for x in p.read_text("utf-8").splitlines() if x.strip()] if p.exists() else []


def duration_of(handle: str, vid: str) -> float:
    try:
        return float(json.loads((ROOT / "meta" / "tiktok" / handle / f"{vid}.json").read_text("utf-8")).get("duration") or 0)
    except (OSError, ValueError, TypeError):
        return 0.0


def export_v2() -> None:
    out = []
    for f in ROOT.glob("detections_v2/tiktok/*/*.json"):
        try:
            d = json.loads(f.read_text("utf-8"))
        except (OSError, ValueError):
            continue
        for it in (d.get("pending") or []) + (d.get("detections") or []):
            if it.get("category") in CATS:
                r = {k: it.get(k) for k in ("id", "category", "prompt", "peak", "start", "end", "score", "box",
                                            "frames_seen", "frame")}
                r.update(video_id=d["video_id"], handle=d["handle"])
                out.append(r)
    tmp = WORK / "v2_props.jsonl.tmp"
    tmp.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in out), "utf-8")
    tmp.replace(WORK / "v2_props.jsonl")
    print("v2 proposals:", len(out))


def prep() -> None:
    export_v2()
    done_rids = set()
    for f in (RANK / "results").glob("*.jsonl"):
        done_rids |= {r["rid"] for r in jl(f)}
    queued = set()               # in a chunk that has no result yet; items of finished chunks that got
    for m in RANK.glob("c*/manifest.json"):     # no answer (frame missing) are queued again
        if not (RANK / "results" / f"{m.parent.name}.jsonl").exists():
            queued |= {it["rid"] for it in json.loads(m.read_text("utf-8"))}
    items = []
    for p in jl(WORK / "v2_props.jsonl"):
        if not p.get("frame"):
            continue
        items.append({"rid": f"v2:{p['id']}", "source": "v2", "category": p["category"], "handle": p["handle"],
                      "video_id": p["video_id"], "t": p["peak"], "frame": p["frame"], "box": p.get("box"),
                      "score": p.get("score"), "prompt": p.get("prompt")})
    write_chunks([it for it in items if it["rid"] not in done_rids and it["rid"] not in queued])
    jobs = []
    seen = set()
    for h in jl(WORK / "text_hits.jsonl"):
        if h["category"] not in CATS:
            continue
        # v1 wipes frames/<clip>/ when it scans a clip: cut ours only after its file exists
        if not (ROOT / "detections" / "tiktok" / h["handle"] / f"{h['video_id']}.json").exists():
            continue
        if h.get("t") is not None:
            ts = [max(float(h["t"]) + d, 0.0) for d in (-1.0, 1.0)]
            src = "text"
        else:
            dur = duration_of(h["handle"], h["video_id"])
            if not dur:
                continue
            ts = [dur * q for q in (0.1, 0.35, 0.6, 0.85)]
            src = "textc"
        for t in ts:
            key = (h["video_id"], h["category"], round(t, 1))
            if key in seen:
                continue
            seen.add(key)
            rid = f"{src}:{h['video_id']}:{h['category']}:{round(t, 2)}"
            if rid in done_rids or rid in queued:
                continue
            jobs.append((h, round(t, 2), src))

    def cut(job):
        h, t, src = job
        fr = cut_frame(h["handle"], h["video_id"], t)
        if not fr:
            return None
        return {"rid": f"{src}:{h['video_id']}:{h['category']}:{t}", "source": src, "category": h["category"],
                "handle": h["handle"], "video_id": h["video_id"], "t": t, "frame": fr, "box": None, "score": None,
                "prompt": f"{h['source']}: {', '.join(h['terms'])}"[:120], "text": h["text"][:300]}

    batch = []
    with ThreadPoolExecutor(4) as pool:
        for r in pool.map(cut, jobs):
            if r:
                batch.append(r)
            if len(batch) >= CHUNK:
                write_chunks(batch)
                batch = []
    write_chunks(batch)


def write_chunks(items: list[dict]) -> None:
    """Chunks of CHUNK items, numbered after the existing ones; v2 by detector score."""
    items = sorted(items, key=lambda it: -(it.get("score") or 0))
    RANK.mkdir(parents=True, exist_ok=True)
    n0 = len(list(RANK.glob("c*/manifest.json")))
    for i in range(0, len(items), CHUNK):
        c = RANK / f"c{n0 + i // CHUNK:05d}"
        c.mkdir(parents=True, exist_ok=True)
        tmp = c / "manifest.tmp"
        tmp.write_text(json.dumps(items[i:i + CHUNK], ensure_ascii=False), "utf-8")
        tmp.replace(c / "manifest.json")
    if items:
        print(time.strftime("%H:%M:%S"), "queued", len(items), "items:",
              {s: sum(it["source"] == s for it in items) for s in ("v2", "text", "textc")}, flush=True)


def claim(worker: str) -> None:
    (RANK / "claims").mkdir(parents=True, exist_ok=True)
    for m in sorted(RANK.glob("c*/manifest.json")):
        c = m.parent.name
        if (RANK / "results" / f"{c}.jsonl").exists():
            continue
        cl = RANK / "claims" / c
        try:
            cl.mkdir()
        except FileExistsError:
            if time.time() - cl.stat().st_mtime < STALE:
                continue
            os.utime(cl)
        (cl / "owner").write_text(worker)
        print(json.dumps({"chunk": c, "items": json.loads(m.read_text("utf-8"))}, ensure_ascii=False))
        return
    print(json.dumps({"chunk": None, "items": []}))


def submit(worker: str, chunk: str) -> None:
    if not chunk.startswith("c") or not chunk[1:].isdigit():
        sys.exit("bad chunk")
    rows = [json.loads(x) for x in sys.stdin.read().splitlines() if x.strip()]
    (RANK / "results").mkdir(parents=True, exist_ok=True)
    tmp = RANK / "results" / f"{chunk}.tmp"
    tmp.write_text("".join(json.dumps(r) + "\n" for r in rows), "utf-8")
    tmp.replace(RANK / "results" / f"{chunk}.jsonl")
    shutil.rmtree(RANK / "claims" / chunk, ignore_errors=True)
    print("stored", len(rows))


def status() -> None:
    chunks = sorted(RANK.glob("c*/manifest.json"))
    res = list((RANK / "results").glob("*.jsonl"))
    recent = sum(1 for f in res if time.time() - f.stat().st_mtime < 900)
    left = len(chunks) - len(res)
    print(f"rank chunks: {len(res)} of {len(chunks)} done ({CHUNK} items each); open claims: "
          f"{len(list((RANK / 'claims').glob('*')))}; last 15 min: {recent} chunks"
          + (f"; about {left / recent * 15:.0f} min left" if recent else ""))


if __name__ == "__main__":
    a = sys.argv[1:] or ["status"]
    if a[0] == "prep":
        prep()
    elif a[0] == "claim":
        claim(a[1])
    elif a[0] == "submit":
        submit(a[1], a[2])
    elif a[0] == "export_v2":
        export_v2()
    else:
        status()
