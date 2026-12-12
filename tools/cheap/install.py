"""One command, idempotent: label every clip that has a transcript and no agent-written file, and install the cheap
record as final for the clips that do not need a model. Routed clips are left to the agents' queue.

    cd /srv/brandfit/repo-tools/cheap
    CHEAP_THREADS=4 OMP_NUM_THREADS=4 /srv/brandfit/tools/venv-dataset/bin/python install.py [--dry-run] [--no-retrain]

Steps: (1) rebuild the table from all agent-written labels (files whose model starts with `cheap` are never used for
learning); (2) refit the model (brand dictionary included), thresholds stay those of thresholds.json; (3) predict the clips
with a transcript and no evidence file, not held by an open batch; (4) route: creators in accounts_since.txt always, other
creators when the filter says so (run.route_reasons); (5) under the queue's lock, write card then evidence for the rest,
atomically and never over an existing file, and append one `diff` line per clip to log/dossier_diffs.jsonl.
Routed clips: tmp/cheap/routed_ids.txt (handle/id, reasons). Safe to run again when new transcripts arrive."""
import argparse
import json
import os
import pickle
import sys
import time
from pathlib import Path

import pipeline as PL
import run as RUN
from common import OUTDIR, ROOT, pq
from records import VERSION, build_records

SINCE = ROOT / "repo-tools" / "download" / "accounts_since.txt"


def new_creators():
    out = set()
    if SINCE.exists():
        for ln in SINCE.read_text("utf-8").splitlines():
            ln = ln.strip()
            if ln and not ln.startswith("#"):
                out.add(ln.split()[0])
    return out


def agent_rows():
    rows = []
    base = ROOT / "dossier_diffs" / "tiktok"
    for h in sorted(os.listdir(base)):
        for f in sorted(os.listdir(base / h)):
            if not f.endswith(".json"):
                continue
            v = f[:-5]
            d = pq.read_json(base / h / f)
            c = pq.read_json(ROOT / "clip_cards" / "tiktok" / h / f)
            if not d or not c or str(d.get("model", "")).startswith("cheap"):
                continue
            clip = pq.build_clip(h, v)
            if clip:
                rows.append({"handle": h, "vid": v, "clip": clip, "diff": d, "card": c})
    return rows


def atomic_new(path: Path, text: str) -> bool:
    """Write `path` only if it does not exist yet (hard link of a finished temp file: never overwrites)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + f".cheap{os.getpid()}.tmp")
    tmp.write_text(text, "utf-8")
    try:
        os.link(tmp, path)
        return True
    except FileExistsError:
        return False
    finally:
        tmp.unlink(missing_ok=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--no-retrain", action="store_true", help="reuse tmp/cheap/model.pkl")
    a = ap.parse_args()
    t0 = time.time()
    OUTDIR.mkdir(parents=True, exist_ok=True)
    if a.no_retrain and (OUTDIR / "model.pkl").exists():
        model = pickle.load(open(OUTDIR / "model.pkl", "rb"))
    else:
        rows = agent_rows()
        print(f"learning from {len(rows)} agent-labelled clips of {len({r['handle'] for r in rows})} creators "
              f"({time.time() - t0:.0f}s)", flush=True)
        model = PL.Model().fit(rows)
        model.emb.save()
        model.emb.session = None
        pickle.dump(model, open(OUTDIR / "model.pkl", "wb"))
        print(f"model fitted ({time.time() - t0:.0f}s)", flush=True)
    th = json.loads((OUTDIR / "thresholds.json").read_text())
    ft = json.loads((OUTDIR / "flag_thresholds.json").read_text())
    criteria = pq.load_criteria()
    newc = new_creators()
    plan = {h: {v: p for v, p, _ in lst} for h, lst in pq.clip_plan().items()}
    held = set()
    for b in pq.open_batches().values():
        held.update(b.get("ids", []))
    todo = []
    for h, ids in pq.clip_ids_by_handle().items():
        done = pq.processed_ids(h)
        todo += [(h, v) for v in ids if v not in done and v not in held]
    print(f"{len(todo)} clips with a transcript and no agent file (held by open batches: {len(held)})", flush=True)
    routed, installed = [], []
    stats = {"old": 0, "new": 0, "dropped_entries": 0}
    ts = pq.now_iso()
    pending = []
    for i in range(0, len(todo), 400):
        chunk = [(h, v, pq.build_clip(h, v)) for h, v in todo[i:i + 400]]
        chunk = [c for c in chunk if c[2]]
        clips = [c[2] for c in chunk]
        allp = model.predict(clips, mode="all")
        for (h, v, clip), p in zip(chunk, allp):
            e = PL.select(p, th)
            f = dict(p)
            f["themes"] = [t for t in p["themes"] if t["_hit"] or t["_conf"] >= ft.get(t["_label"], 1.1)]
            if h in newc:
                routed.append((h, v, ["creator nou: citit de agenți"]))
                stats["new"] += 1
                continue
            why = RUN.route_reasons(e, clip, model, f)
            if why:
                routed.append((h, v, why))
                stats["old"] += 1
                continue
            evidence, card, nb, ok = build_records(clip, e, criteria, ts, pass_=plan.get(h, {}).get(v))
            stats["dropped_entries"] += nb
            pending.append((h, v, evidence, card, ok, nb))
        print(f"  predicted {min(i + 400, len(todo))}/{len(todo)}", flush=True)
    (OUTDIR / "routed_ids.txt").write_text(
        "".join(f"{h}/{v}\t{'; '.join(w)}\n" for h, v, w in routed), "utf-8")
    print(f"routed to agents: {len(routed)} (old creators {stats['old']}, new creators {stats['new']}); "
          f"to install as cheap: {len(pending)}", flush=True)
    if a.dry_run:
        return
    written = skipped = 0
    with pq.Lock():
        held = set()
        for b in pq.open_batches().values():
            held.update(b.get("ids", []))
        lines = []
        batch = f"cheap-{time.strftime('%m%d-%H%M%S', time.gmtime())}"
        todo_w = []
        for h, v, ev, card, ok, nb in pending:
            if v in held or (pq.EVID / h / f"{v}.json").exists():
                skipped += 1
                continue
            todo_w.append((h, v, ev, card, ok, nb))
            lines.append({"ts": ts, "batch": batch, "agent": VERSION, "model": VERSION, "prompt_version": VERSION,
                          "claimed_at": ts, "event": "diff", "video_id": v, "handle": h, "updates": len(ok["updates"]),
                          "themes": len(ok["themes"]), "people": 0, "brands": len(ok["brands"]), "rejected": nb,
                          "file": f"dossier_diffs/tiktok/{h}/{v}.json"})
        pq.log_lines(lines)                       # log first, as the queue does
        for h, v, ev, card, ok, nb in todo_w:
            # card first, evidence last: the evidence file is what marks a clip processed
            atomic_new(pq.CARDS / "tiktok" / h / f"{v}.json", pq.dump(card))
            if atomic_new(pq.EVID / h / f"{v}.json", pq.dump(ev)):
                written += 1
            else:
                skipped += 1
    print(f"installed {written} cheap records, skipped {skipped} (appeared or claimed meanwhile); {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
