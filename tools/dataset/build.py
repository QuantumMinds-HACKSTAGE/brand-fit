#!/usr/bin/env python3
"""Raw dataset builder and first-layer analysis for brand-fit.

Joins what the download, transcription and detection tools left on the compute
box into one table per clip and one per account, then runs cheap classical
analysis over it (embeddings, topic clusters, account profiles, keyword counts,
engagement outliers). No LLM calls. Re-run it whenever new transcripts or
detections have arrived: everything is rebuilt from the raw files, and the only
expensive step (embeddings) is cached by text.

    build.py                 raw + analysis
    build.py raw             only dataset/raw/
    build.py analyze         only dataset/analysis/ (reads dataset/raw/clips.jsonl)
    build.py status          counts on disk against counts in the dataset
    build.py search "text"   nearest transcript chunks (--handle, --top)

Reads   {DATA_ROOT}/meta, transcripts, detections, videos (file names only), and the
        export of the stats database: profiles, comments, stats (stats_export.py,
        run first by `all` and `raw` when psql is available; --no-export skips it)
Writes  {DATA_ROOT}/dataset/raw/ and {DATA_ROOT}/dataset/analysis/

A missing transcript, detection or comments file means "not processed yet"; an
existing file with nothing in it means "processed, nothing found". The two are
kept apart everywhere (transcript_status, detections_status, comments_status).

The analysis is about content and public numbers. It does not identify people
and does not infer personal attributes.
"""
from __future__ import annotations

import os

THREADS = int(os.environ.get("BRANDFIT_THREADS", "4"))   # the box is shared
for _v in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ.setdefault(_v, str(THREADS))

import argparse
import collections
import datetime as dt
import hashlib
import json
import math
import re
import shutil
import statistics
import subprocess
import sys
import time
import unicodedata
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = Path(os.environ.get("DATA_ROOT", "/srv/brandfit"))
OUT = ROOT / "dataset"
RAW = OUT / "raw"
ANALYSIS = OUT / "analysis"
os.environ.setdefault("HF_HOME", str(ROOT / "tools" / "hf-cache"))

MEDIA_EXT = {".mp4", ".m4a", ".mp3", ".webm", ".mov"}
AUDIO_ONLY_EXT = {".m4a", ".mp3"}               # photo carousels are stored as audio (doc/03)
EMBED_MODEL = "intfloat/multilingual-e5-small"  # 384 dims, about 100 languages, runs on CPU
EMBED_DIM = 384
CHUNK_WORDS = 110                               # stays under the model's 512 tokens for Romanian
MIN_TOPIC_WORDS = 15                            # shorter transcripts are not clustered
OUTLIER_Z = 3.5                                 # robust z-score threshold (Iglewicz and Hoaglin)
MIN_CLIPS_FOR_Z = 10
MIN_GROWTH_HOURS = 1.0                          # no rate from measurements closer than this
LEXICON_NOTE = ("keyword hits from tools/dataset/lexicons.txt; not a judgment: no context, "
                "and speech-to-text mishears slang")


def log(msg: str) -> None:
    print(time.strftime("%H:%M:%S"), msg, flush=True)


# ---------------------------------------------------------------- small helpers

def write_bytes(path: Path, data: bytes) -> bool:
    """Atomic write; leaves the file alone when the content is the same."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists() and path.stat().st_size == len(data) and path.read_bytes() == data:
        return False
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_bytes(data)
    tmp.replace(path)
    return True


def write_json(path: Path, obj) -> bool:
    return write_bytes(path, (json.dumps(obj, ensure_ascii=False, indent=1) + "\n").encode("utf-8"))


def write_jsonl(path: Path, rows) -> bool:
    body = "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows)
    return write_bytes(path, body.encode("utf-8"))


def read_jsonl(path: Path) -> list[dict]:
    with open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def load_json(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def iso(ts: float | int | None) -> str | None:
    if ts is None:
        return None
    return dt.datetime.fromtimestamp(ts, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_iso(s: str) -> dt.datetime:
    return dt.datetime.strptime(s, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)


def norm(text: str) -> str:
    """Lowercase, no diacritics, single spaces: the normalisation of doc/02."""
    text = unicodedata.normalize("NFKD", text)
    text = "".join(c for c in text if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", text.lower()).strip()


def median(xs):
    xs = [x for x in xs if x is not None]
    return statistics.median(xs) if xs else None


def quantile(xs, q: float):
    xs = sorted(x for x in xs if x is not None)
    if not xs:
        return None
    pos = (len(xs) - 1) * q
    lo, hi = math.floor(pos), math.ceil(pos)
    return xs[lo] + (xs[hi] - xs[lo]) * (pos - lo)


def spearman(xs: list, ys: list):
    """Rank correlation; average ranks for ties."""
    def ranks(v):
        order = sorted(range(len(v)), key=lambda i: v[i])
        r, i = [0.0] * len(v), 0
        while i < len(order):
            j = i
            while j + 1 < len(order) and v[order[j + 1]] == v[order[i]]:
                j += 1
            for k in range(i, j + 1):
                r[order[k]] = (i + j) / 2 + 1
            i = j + 1
        return r
    if len(xs) < 3:
        return None
    a, b = ranks(xs), ranks(ys)
    ma, mb = sum(a) / len(a), sum(b) / len(b)
    den = math.sqrt(sum((x - ma) ** 2 for x in a) * sum((y - mb) ** 2 for y in b))
    return sum((x - ma) * (y - mb) for x, y in zip(a, b)) / den if den else None


def rnd(x, n: int = 4):
    return None if x is None else round(float(x), n)


def words(text: str) -> int:
    return len(text.split())


# ------------------------------------------------------------- layer 1: raw

HASHTAG = re.compile(r"#(\w+)")
MENTION = re.compile(r"@([^@#\n\r]{1,60})")
ORIGINAL_SOUND = re.compile(
    r"^(original sound|sunet original|son original|sonido original|suono originale|"
    r"originalton|som original|audio originale|suara asli|orijinal ses|origineel geluid|"
    r"оригинальный звук|オリジナル楽曲|原声)", re.I)


def parse_caption(desc: str) -> tuple[list[str], list[str], list[str]]:
    hashtags = list(dict.fromkeys(h.lower() for h in HASHTAG.findall(desc)))
    raw, tokens = [], []
    for m in MENTION.finditer(desc):
        tail = m.group(1).strip()
        if not tail:
            continue
        # On TikTok the text after @ is a display name that may contain spaces, so
        # where the name ends is unknown. Keep the text up to the next @, # or line
        # break as written, and the first word separately.
        raw.append(tail)
        tokens.append(tail.split()[0])
    return hashtags, raw, tokens


def read_transcript(path: Path, vid: str) -> tuple[dict, str | None]:
    """Transcript fields of a clip row, and a reject reason if the file is unusable."""
    empty = {"has_transcript": False, "transcript_status": "missing", "transcript_model": None,
             "language": None, "language_probability": None, "text": None, "segments": None,
             "transcript_words": None, "speech_seconds": None}
    if not path.exists():
        return empty, None
    doc = load_json(path)
    ok = (isinstance(doc, dict) and str(doc.get("video_id")) == vid
          and isinstance(doc.get("text"), str) and isinstance(doc.get("segments"), list))
    if not ok:
        return {**empty, "transcript_status": "invalid"}, "invalid_transcript"
    text = doc["text"].strip()
    segments = [{"start": s.get("start"), "end": s.get("end"), "text": s.get("text", ""),
                 **({"speaker": s["speaker"]} if s.get("speaker") else {})}
                for s in doc["segments"] if isinstance(s, dict)]
    if text:
        status = "speech"
    elif doc.get("note") == "no audio track":
        status = "no_audio"
    else:
        status = "no_speech"
    speech = sum(max(0.0, (s["end"] or 0) - (s["start"] or 0)) for s in segments)
    return {"has_transcript": True, "transcript_status": status,
            "transcript_model": doc.get("model"), "language": doc.get("language") if text else None,
            "language_probability": doc.get("language_probability") if text else None,
            "text": text, "segments": segments, "transcript_words": words(text),
            "speech_seconds": round(speech, 2)}, None


def read_detections(path: Path, vid: str) -> tuple[dict, str | None]:
    empty = {"has_detections": False, "detections_status": "missing", "detections": None,
             "detections_counts": None, "detections_scanned_at": None, "frames_scanned": None}
    if not path.exists():
        return empty, None
    doc = load_json(path)
    ok = (isinstance(doc, dict) and str(doc.get("video_id")) == vid
          and isinstance(doc.get("detections"), list))
    if not ok:
        return {**empty, "detections_status": "invalid"}, "invalid_detections"
    dets = [d for d in doc["detections"] if isinstance(d, dict)]
    counts = collections.Counter(d.get("status", "candidate") for d in dets)
    return {"has_detections": True, "detections_status": "found" if dets else "empty",
            "detections": dets,
            "detections_counts": {k: counts.get(k, 0) for k in ("candidate", "confirmed", "rejected")},
            "detections_scanned_at": doc.get("scanned_at"),
            "frames_scanned": doc.get("frames_scanned")}, None


def iso_z(s: str | None) -> str | None:
    """Timestamps of the stats export ('2026-12-12T12:50:43.123+00:00') in our ISO form."""
    if not s:
        return None
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def read_comments(path: Path, vid: str) -> tuple[dict, str | None]:
    """First page of comments (up to 20, no usernames) from the stats export."""
    empty = {"has_comments": False, "comments_status": "missing", "comments_fetched_at": None,
             "comments_total": None, "top_comments": None, "comments": None}
    if not path.exists():
        return empty, None
    doc = load_json(path)
    ok = (isinstance(doc, dict) and str(doc.get("video_id")) == vid
          and isinstance(doc.get("comments"), list))
    if not ok:
        return {**empty, "comments_status": "invalid"}, "invalid_comments"
    rich = [{"text": c.get("text") or "", "likes": c.get("likes") or 0, "replies": c.get("replies"),
             "posted_at": iso_z(c.get("posted_at")), "language": c.get("language")}
            for c in doc["comments"] if isinstance(c, dict)]
    return {"has_comments": True, "comments_status": "found" if rich else "empty",
            "comments_fetched_at": iso_z(doc.get("fetched_at")),
            "comments_total": doc.get("total"),          # what TikTok reported when they were read
            # VideoPackage shape; comments with no text (stickers, images) are left out here
            "top_comments": [{"text": c["text"], "likes": c["likes"]} for c in rich if c["text"].strip()],
            "comments": rich}, None


STAT_KEYS = ("views", "likes", "comments", "shares", "saves")


def read_stats(path: Path, vid: str) -> tuple[dict, str | None]:
    """Count history of one post from the stats export; the latest measurement is pulled out."""
    empty = {"has_stats": False, "stats_latest": None, "stats_taken_at": None,
             "stats_snapshots": None, "stats_history": None, "stats_mentions": None}
    if not path.exists():
        return empty, None
    doc = load_json(path)
    ok = (isinstance(doc, dict) and str(doc.get("video_id")) == vid
          and isinstance(doc.get("snapshots"), list))
    if not ok:
        return empty, "invalid_stats"
    hist = sorted(({"taken_at": iso_z(s.get("taken_at")), **{k: s.get(k) for k in STAT_KEYS}}
                   for s in doc["snapshots"] if isinstance(s, dict) and s.get("taken_at")),
                  key=lambda s: s["taken_at"])
    last = hist[-1] if hist else None
    return {"has_stats": True,
            "stats_latest": {k: last[k] for k in STAT_KEYS} if last else None,
            "stats_taken_at": last["taken_at"] if last else None,
            "stats_snapshots": len(hist), "stats_history": hist,
            # as stored by the stats scraper: the text after @ up to the first character that
            # is not a letter, digit, '_', '.' or '-'. Display text cut short, not handles.
            "stats_mentions": doc.get("mentions") or []}, None


def read_profile(platform: str, handle: str) -> dict:
    empty = {"has_profile": False, "followers": None, "following": None, "total_likes": None,
             "video_count": None, "verified": None, "bio": None, "profile_taken_at": None,
             "profile_snapshots": None}
    doc = load_json(ROOT / "profiles" / platform / f"{handle}.json")
    if not isinstance(doc, dict) or doc.get("handle") != handle:
        return empty
    hist = sorted(({"taken_at": iso_z(s.get("taken_at")), "followers": s.get("followers"),
                    "following": s.get("following"), "total_likes": s.get("total_likes"),
                    "video_count": s.get("video_count")}
                   for s in doc.get("snapshots") or [] if s.get("taken_at")), key=lambda s: s["taken_at"])
    last = hist[-1] if hist else {}
    return {"has_profile": True,
            "followers": last.get("followers", doc.get("followers")),
            "following": last.get("following"), "total_likes": last.get("total_likes"),
            "video_count": last.get("video_count"), "verified": doc.get("verified"),
            "bio": doc.get("bio"), "profile_taken_at": last.get("taken_at"),
            "profile_snapshots": hist}


def run_export() -> str:
    """Dump the stats database to files first, so the join below sees its current state."""
    script = HERE / "stats_export.py"
    if not script.exists():
        return "skipped: stats_export.py not found"
    if not shutil.which("psql"):
        return "skipped: psql not available"
    t0 = time.time()
    r = subprocess.run([sys.executable, str(script)], capture_output=True, text=True)
    if r.returncode != 0:
        log(f"stats export failed, joining the files already on disk: {(r.stderr or r.stdout).strip()[:300]}")
        return "failed"
    log(f"stats export: {', '.join(r.stdout.strip().splitlines())} ({time.time() - t0:.1f}s)")
    return "ran"


def build_clip(meta_path: Path, media: Path | None, seen: dict, rejects: list) -> dict | None:
    platform, handle, vid = meta_path.parts[-3], meta_path.parts[-2], meta_path.stem

    def reject(stage: str, reason: str, field: str | None = None) -> None:
        rejects.append({"video_id": vid, "platform": platform, "handle": handle,
                        "stage": stage, "reason": reason, "field": field})

    m = load_json(meta_path)
    if not isinstance(m, dict):
        return reject("meta", "invalid_json")
    for field in ("id", "timestamp", "uploader"):
        if m.get(field) is None:
            return reject("meta", "missing_field", field)
    if str(m["id"]) != vid:
        return reject("meta", "id_mismatch", "id")
    if m["uploader"] != handle:
        return reject("meta", "handle_mismatch", "uploader")
    if vid in seen:
        return reject("meta", "duplicate_video_id", "id")
    seen[vid] = handle

    metrics = {}
    for ours, theirs in (("views", "view_count"), ("likes", "like_count"),
                         ("comments", "comment_count"), ("shares", "repost_count"),
                         ("saves", "save_count")):
        v = m.get(theirs)
        if not isinstance(v, int) or isinstance(v, bool) or v < 0:
            reject("meta", "invalid_metrics", theirs)   # kept in the table, with null
            v = None
        metrics[ours] = v

    desc = m.get("description") or ""
    hashtags, mentions_raw, mention_tokens = parse_caption(desc)
    title = m.get("track")
    artist = m.get("artist") or (", ".join(m["artists"]) if m.get("artists") else None)
    sound_key = f"{norm(title or '')}|{norm(artist or '')}" if (title or artist) else None

    media_ext = media.suffix if media else None
    row = {
        "video_id": vid,
        "platform": platform,
        "handle": handle,
        "display_name": m.get("channel"),
        "url": m.get("webpage_url") or f"https://www.tiktok.com/@{handle}/video/{vid}",
        "posted_at": iso(m["timestamp"]),
        "fetched_at": iso(m.get("epoch")),            # when the metrics were read
        "duration": m.get("duration"),
        "caption": desc,
        "hashtags": hashtags,
        "mentions_raw": mentions_raw,
        "mention_tokens": mention_tokens,
        "sound": {"title": title, "artist": artist, "key": sound_key,
                  "is_original": bool(title and ORIGINAL_SOUND.match(title.strip()))},
        "metrics": metrics,
        "media_ext": media_ext,
        "media_bytes": media.stat().st_size if media else None,
        "is_photo_post": (media_ext in AUDIO_ONLY_EXT) or m.get("vcodec") == "none",
    }
    t, err = read_transcript(ROOT / "transcripts" / platform / handle / f"{vid}.json", vid)
    if err:
        reject("transcript", err)
    d, err = read_detections(ROOT / "detections" / platform / handle / f"{vid}.json", vid)
    if err:
        reject("detections", err)
    cm, err = read_comments(ROOT / "comments" / platform / handle / f"{vid}.json", vid)
    if err:
        reject("comments", err)
    st, err = read_stats(ROOT / "stats" / platform / handle / f"{vid}.json", vid)
    if err:
        reject("stats", err)
    row.update(t)
    row.update(d)
    row.update(cm)
    row.update(st)
    return row


def account_rows(clips: list[dict]) -> list[dict]:
    by = collections.defaultdict(list)
    for c in clips:
        by[(c["platform"], c["handle"])].append(c)
    rows = []
    for (platform, handle), cs in sorted(by.items()):
        man = load_json(ROOT / "meta" / platform / handle / "_manifest.json") or {}
        names = collections.Counter(c["display_name"] for c in cs if c["display_name"])
        done = [c for c in cs if c["has_transcript"]]
        speech = [c for c in done if c["transcript_status"] == "speech"]
        langs = collections.Counter(c["language"] for c in speech if c["language"])
        mk = ("views", "likes", "comments", "shares", "saves")
        rows.append({
            "platform": platform,
            "handle": handle,
            "display_name": names.most_common(1)[0][0] if names else None,
            "display_names_seen": sorted(names),
            "clips": len(cs),
            "posts_listed": len(man.get("posts", [])) or None,   # what the downloader expected
            "listed_since": man.get("since"),
            "listed_at": iso(man.get("listed_at")),
            "first_posted_at": min(c["posted_at"] for c in cs),
            "last_posted_at": max(c["posted_at"] for c in cs),
            "photo_posts": sum(c["is_photo_post"] for c in cs),
            "totals": {k: sum(c["metrics"][k] or 0 for c in cs) for k in mk},
            "medians": {k: median(c["metrics"][k] for c in cs) for k in mk},
            "audio_hours": round(sum(c["duration"] or 0 for c in cs) / 3600, 3),
            "clips_with_transcript": len(done),
            "transcribed_audio_hours": round(sum(c["duration"] or 0 for c in done) / 3600, 3),
            "speech_hours": round(sum(c["speech_seconds"] or 0 for c in done) / 3600, 3),
            "clips_with_speech": len(speech),
            # share among transcribed clips only; null until the account has transcripts
            "speech_share": rnd(len(speech) / len(done)) if done else None,
            "languages": dict(langs.most_common()),
            "clips_with_detections": sum(c["has_detections"] for c in cs),
            "clips_with_comments": sum(c["has_comments"] for c in cs),
            "clips_with_stats": sum(c["has_stats"] for c in cs),
            **read_profile(platform, handle),
        })
    return rows


def write_parquet(clips: list[dict]) -> str:
    """Flat copy of clips.jsonl. Nested fields are JSON strings so any reader can open it."""
    try:
        import pyarrow as pa
        import pyarrow.parquet as pq
    except ImportError as e:
        return f"skipped: {e}"
    cols = collections.defaultdict(list)
    for c in clips:
        for k, v in c.items():
            if k == "metrics":
                for mk, mv in v.items():
                    cols[mk].append(mv)
            elif k == "sound":
                for sk, sv in v.items():
                    cols[f"sound_{sk}"].append(sv)
            elif k == "stats_latest":
                for mk in STAT_KEYS:
                    cols[f"stats_{mk}"].append(v[mk] if v else None)
            elif k in ("segments", "detections", "detections_counts", "comments", "top_comments", "stats_history"):
                cols[f"{k}_json"].append(None if v is None else json.dumps(v, ensure_ascii=False))
            else:
                cols[k].append(v)
    types = {"duration": pa.float64(), "language_probability": pa.float64(),
             "speech_seconds": pa.float64(), "transcript_words": pa.int64(),
             "frames_scanned": pa.int64(), "media_bytes": pa.int64(),
             "hashtags": pa.list_(pa.string()), "mentions_raw": pa.list_(pa.string()),
             "mention_tokens": pa.list_(pa.string()), "stats_mentions": pa.list_(pa.string()),
             "has_comments": pa.bool_(), "has_stats": pa.bool_(), "comments_total": pa.int64(),
             "stats_snapshots": pa.int64(), **{f"stats_{k}": pa.int64() for k in STAT_KEYS},
             "is_photo_post": pa.bool_(), "has_transcript": pa.bool_(),
             "has_detections": pa.bool_(), "sound_is_original": pa.bool_(),
             **{k: pa.int64() for k in ("views", "likes", "comments", "shares", "saves")}}
    arrays = {k: pa.array(v, type=types.get(k, pa.string())) for k, v in cols.items()}
    tmp = RAW / "clips.parquet.tmp"
    pq.write_table(pa.table(arrays), tmp, compression="zstd")
    tmp.replace(RAW / "clips.parquet")
    return "written"


def unmatched_exports(clips: list[dict], accounts: list[dict]) -> dict:
    """Ids present on one side of the join only. Nothing is dropped silently."""
    have = {(c["platform"], c["handle"], c["video_id"]) for c in clips}
    where = {c["video_id"]: c["handle"] for c in clips}

    def orphans(folder: str) -> list[dict]:
        out = []
        for p in sorted(ROOT.glob(f"{folder}/*/*/*.json")):
            key = (p.parts[-3], p.parts[-2], p.stem)
            if key not in have:
                doc = load_json(p) or {}
                out.append({"video_id": p.stem, "handle": p.parts[-2], "posted_at": iso_z(doc.get("posted_at")),
                            # set when the same id was downloaded under another account
                            "downloaded_under": where.get(p.stem)})
        return out

    handles = {(a["platform"], a["handle"]) for a in accounts}
    profiles = {(p.parts[-2], p.stem) for p in ROOT.glob("profiles/*/*.json")}
    return {
        "note": "join keys are video_id and (platform, handle); rows below exist on one side only",
        "clips_without_stats": [{"video_id": c["video_id"], "handle": c["handle"], "posted_at": c["posted_at"]}
                                for c in clips if not c["has_stats"]],
        "stats_without_clip": orphans("stats"),
        "comments_without_clip": orphans("comments"),
        "accounts_without_profile": sorted(h for _, h in handles - profiles),
        "profiles_without_clips": sorted(h for _, h in profiles - handles),
    }


def cmd_raw(export: bool = True) -> None:
    exported = run_export() if export else "skipped: --no-export"
    t0 = time.time()
    media = {}
    for f in ROOT.glob("videos/*/*/*"):
        if f.suffix in MEDIA_EXT:
            media[(f.parts[-3], f.parts[-2], f.stem)] = f
    clips, rejects, seen = [], [], {}
    meta_files = sorted(p for p in ROOT.glob("meta/*/*/*.json") if not p.name.startswith("_"))
    waiting = 0
    for p in meta_files:
        key = (p.parts[-3], p.parts[-2], p.stem)
        if key not in media:          # metadata arrived, the clip itself is still uploading
            waiting += 1
            continue
        row = build_clip(p, media[key], seen, rejects)
        if row:
            clips.append(row)
    clips.sort(key=lambda c: (c["handle"], c["posted_at"], c["video_id"]))
    accounts = account_rows(clips)

    changed = write_jsonl(RAW / "clips.jsonl", clips)
    write_jsonl(RAW / "accounts.jsonl", accounts)
    write_jsonl(RAW / "rejects.jsonl", rejects)
    parquet = write_parquet(clips) if changed or not (RAW / "clips.parquet").exists() else "unchanged"

    n = len(clips)
    st = collections.Counter(c["transcript_status"] for c in clips)
    sd = collections.Counter(c["detections_status"] for c in clips)
    sc = collections.Counter(c["comments_status"] for c in clips)
    n_stats = sum(c["has_stats"] for c in clips)
    taken = [c["stats_taken_at"] for c in clips if c["stats_taken_at"]]
    models = collections.Counter(c["transcript_model"] or "none" for c in clips if c["has_transcript"])
    manifest = {
        "built_at": iso(time.time()),
        "data_root": str(ROOT),
        "clips": n,
        "accounts": len(accounts),
        # listed by the downloader, but with no post in the period: not in accounts.jsonl
        "accounts_without_clips": sorted(p.parent.name for p in ROOT.glob("meta/*/*/_manifest.json")
                                         if p.parent.name not in {a["handle"] for a in accounts}),
        "meta_files": len(meta_files),
        "meta_without_media": waiting,
        "rejects": len(rejects),
        "posted_at_range": [min(c["posted_at"] for c in clips), max(c["posted_at"] for c in clips)] if clips else None,
        "coverage": {
            "transcripts": {"clips": n - st["missing"] - st["invalid"], "share": rnd((n - st["missing"] - st["invalid"]) / n) if n else None,
                            "by_status": dict(sorted(st.items())), "by_model": dict(sorted(models.items()))},
            "detections": {"clips": sd["found"] + sd["empty"], "share": rnd((sd["found"] + sd["empty"]) / n) if n else None,
                           "by_status": dict(sorted(sd.items())),
                           "detections_by_review": dict(sorted(sum(
                               (collections.Counter(c["detections_counts"]) for c in clips if c["detections_counts"]),
                               collections.Counter()).items()))},
            "comments": {"clips": sc["found"] + sc["empty"], "share": rnd((sc["found"] + sc["empty"]) / n) if n else None,
                         "by_status": dict(sorted(sc.items())),
                         "comments_kept": sum(len(c["comments"]) for c in clips if c["comments"])},
            "stats": {"clips": n_stats, "share": rnd(n_stats / n) if n else None,
                      "clips_with_2_or_more_snapshots": sum(1 for c in clips if (c["stats_snapshots"] or 0) >= 2),
                      "latest_snapshot_range": [min(taken), max(taken)] if taken else None},
            "profiles": {"accounts": sum(a["has_profile"] for a in accounts),
                         "accounts_with_2_or_more_snapshots": sum(1 for a in accounts if len(a["profile_snapshots"] or []) >= 2)},
        },
        "stats_export": exported,
        "unmatched": unmatched_exports(clips, accounts),
        "status_values": {
            "transcript_status": {"missing": "not transcribed yet", "speech": "transcribed, has text",
                                  "no_speech": "transcribed, no speech found (music or noise)",
                                  "no_audio": "no audio track", "invalid": "file breaks the contract"},
            "detections_status": {"missing": "not scanned yet", "empty": "scanned, nothing found",
                                  "found": "scanned, has detections (see status per detection)",
                                  "invalid": "file breaks the contract"},
            "comments_status": {"missing": "comments not fetched yet", "empty": "fetched, the post has none",
                                "found": "fetched, first page kept (up to 20, no usernames)",
                                "invalid": "file breaks the expected shape"},
        },
        "metrics_sources": "metrics = yt-dlp at fetched_at (download time); stats_latest = stats database at "
                           "stats_taken_at (usually later, so fresher). Neither overwrites the other.",
        "photo_posts": sum(c["is_photo_post"] for c in clips),
        "audio_hours": round(sum(c["duration"] or 0 for c in clips) / 3600, 2),
        "files": {"clips.jsonl": "one row per downloaded clip", "accounts.jsonl": "one row per account",
                  "rejects.jsonl": "records that failed validation, with a reason code (doc/03)",
                  "clips.parquet": f"flat copy of clips.jsonl ({parquet})"},
    }
    write_json(RAW / "manifest.json", manifest)
    log(f"raw: {n} clips, {len(accounts)} accounts, {manifest['coverage']['transcripts']['clips']} transcripts, "
        f"{manifest['coverage']['detections']['clips']} detection files, {sc['found'] + sc['empty']} comment files, "
        f"{n_stats} stats files, {manifest['coverage']['profiles']['accounts']} profiles, {len(rejects)} rejects, "
        f"parquet {parquet}, {time.time() - t0:.1f}s")


# ----------------------------------------------------- layer 2: embeddings

class Embedder:
    """multilingual-e5-small through ONNX Runtime; vectors are cached by text hash."""

    def __init__(self) -> None:
        self.dir = ANALYSIS / "embeddings"
        self.dir.mkdir(parents=True, exist_ok=True)
        self.keys: dict[str, int] = {}
        self.vecs = None
        self.new: dict[str, "np.ndarray"] = {}
        self.session = self.tok = None
        kp, vp = self.dir / "cache_keys.json", self.dir / "cache.npy"
        if kp.exists() and vp.exists():
            keys = json.loads(kp.read_text())
            vecs = np.load(vp)
            if len(keys) == len(vecs):
                self.keys, self.vecs = {k: i for i, k in enumerate(keys)}, vecs

    @staticmethod
    def key(text: str) -> str:
        return hashlib.sha1(f"{EMBED_MODEL}\n{text}".encode("utf-8")).hexdigest()

    def load_model(self) -> None:
        import onnxruntime as ort
        from huggingface_hub import hf_hub_download
        from tokenizers import Tokenizer
        self.tok = Tokenizer.from_file(hf_hub_download(EMBED_MODEL, "tokenizer.json"))
        self.tok.enable_truncation(max_length=512)
        self.tok.enable_padding()
        so = ort.SessionOptions()
        so.intra_op_num_threads = THREADS
        so.inter_op_num_threads = 1
        self.session = ort.InferenceSession(hf_hub_download(EMBED_MODEL, "onnx/model.onnx"), so,
                                            providers=["CPUExecutionProvider"])
        self.inputs = {i.name for i in self.session.get_inputs()}

    def run(self, texts: list[str]) -> "np.ndarray":
        enc = self.tok.encode_batch(texts)
        ids = np.array([e.ids for e in enc], dtype=np.int64)
        mask = np.array([e.attention_mask for e in enc], dtype=np.int64)
        feed = {"input_ids": ids, "attention_mask": mask}
        if "token_type_ids" in self.inputs:
            feed["token_type_ids"] = np.zeros_like(ids)
        hidden = self.session.run(None, feed)[0]
        m = mask[..., None].astype(np.float32)
        v = (hidden * m).sum(1) / np.clip(m.sum(1), 1e-9, None)      # mean pooling
        return (v / np.linalg.norm(v, axis=1, keepdims=True)).astype(np.float32)

    def embed(self, texts: list[str], kind: str = "passage") -> "np.ndarray":
        """e5 expects 'passage: ' in front of documents and 'query: ' in front of queries."""
        full = [f"{kind}: {t}" for t in texts]
        keys = [self.key(t) for t in full]
        todo = sorted({k: t for k, t in zip(keys, full) if k not in self.keys and k not in self.new}.items(),
                      key=lambda kv: len(kv[1]))
        if todo:
            if self.session is None:
                self.load_model()
            t0 = time.time()
            for i in range(0, len(todo), 32):
                batch = todo[i:i + 32]
                for (k, _), v in zip(batch, self.run([t for _, t in batch])):
                    self.new[k] = v
            log(f"embedded {len(todo)} new texts in {time.time() - t0:.1f}s")
        out = np.empty((len(keys), EMBED_DIM), dtype=np.float32)
        for i, k in enumerate(keys):
            out[i] = self.new[k] if k in self.new else self.vecs[self.keys[k]]
        return out

    def save(self) -> None:
        if not self.new:
            return
        keys = list(self.keys) + list(self.new)
        new = np.stack(list(self.new.values()))
        vecs = new if self.vecs is None else np.concatenate([self.vecs, new])
        np.save(self.dir / "cache.tmp.npy", vecs)
        (self.dir / "cache.tmp.npy").replace(self.dir / "cache.npy")
        write_bytes(self.dir / "cache_keys.json", json.dumps(keys).encode())
        self.keys, self.vecs, self.new = {k: i for i, k in enumerate(keys)}, vecs, {}


def chunk_transcript(clip: dict) -> list[dict]:
    """Consecutive segments grouped into pieces of about CHUNK_WORDS words."""
    pieces = []
    for s in clip["segments"] or [{"start": None, "end": None, "text": clip["text"]}]:
        ws = (s.get("text") or "").split()
        for i in range(0, len(ws), CHUNK_WORDS):           # a single very long segment
            pieces.append((s.get("start"), s.get("end"), ws[i:i + CHUNK_WORDS]))
    chunks, cur, start, end = [], [], None, None
    for s, e, ws in pieces:
        if cur and len(cur) + len(ws) > CHUNK_WORDS:
            chunks.append({"start": start, "end": end, "text": " ".join(cur)})
            cur, start = [], None
        if not cur:
            start = s
        cur, end = cur + ws, e
    if cur:
        chunks.append({"start": start, "end": end, "text": " ".join(cur)})
    return chunks


def save_npy(path: Path, arr) -> None:
    if path.exists():
        old = np.load(path)
        if old.shape == arr.shape and np.array_equal(old, arr):
            return
    tmp = path.with_name(path.stem + ".tmp.npy")
    np.save(tmp, arr)
    tmp.replace(path)


def step_embeddings(clips: list[dict]) -> dict:
    emb = Embedder()
    edir = emb.dir

    chunk_rows, chunk_texts = [], []
    for c in clips:
        if c["transcript_status"] != "speech":
            continue
        for i, ch in enumerate(chunk_transcript(c)):
            chunk_rows.append({"row": len(chunk_rows), "video_id": c["video_id"], "handle": c["handle"],
                               "chunk": i, "start": ch["start"], "end": ch["end"], "text": ch["text"]})
            chunk_texts.append(ch["text"])
    chunk_vecs = emb.embed(chunk_texts) if chunk_texts else np.zeros((0, EMBED_DIM), np.float32)

    # one vector per clip: mean of its chunk vectors weighted by length, normalised again
    clip_ids, clip_vecs, by_clip = [], [], collections.defaultdict(list)
    for r in chunk_rows:
        by_clip[r["video_id"]].append(r["row"])
    for vid, rows in by_clip.items():
        w = np.array([words(chunk_texts[r]) for r in rows], dtype=np.float32)[:, None]
        v = (chunk_vecs[rows] * w).sum(0)
        clip_ids.append(vid)
        clip_vecs.append(v / np.linalg.norm(v))
    clip_vecs = np.stack(clip_vecs) if clip_vecs else np.zeros((0, EMBED_DIM), np.float32)

    cap = [(c["video_id"], c["caption"].strip()) for c in clips if c["caption"].strip()]
    cap_vecs = emb.embed([t for _, t in cap]) if cap else np.zeros((0, EMBED_DIM), np.float32)
    emb.save()

    save_npy(edir / "transcript_chunks.npy", chunk_vecs.astype(np.float32))
    write_jsonl(edir / "transcript_chunks.jsonl", chunk_rows)
    save_npy(edir / "transcript_clips.npy", clip_vecs.astype(np.float32))
    write_json(edir / "transcript_clips_ids.json", clip_ids)
    save_npy(edir / "captions.npy", cap_vecs.astype(np.float32))
    write_json(edir / "captions_ids.json", [v for v, _ in cap])
    info = {"model": EMBED_MODEL, "dim": EMBED_DIM, "dtype": "float32", "normalized": True,
            "similarity": "dot product = cosine",
            "prefix": "documents were embedded as 'passage: <text>'; embed a search as 'query: <text>'",
            "transcript_chunks": len(chunk_rows), "transcript_clips": len(clip_ids), "captions": len(cap),
            "chunk_words": CHUNK_WORDS,
            "files": {"transcript_chunks.npy": "row i = line i of transcript_chunks.jsonl",
                      "transcript_clips.npy": "row i = transcript_clips_ids.json[i]; length-weighted mean of the clip's chunks",
                      "captions.npy": "row i = captions_ids.json[i]; clips with an empty caption are left out",
                      "cache.npy": "internal cache keyed by text hash"}}
    write_json(edir / "info.json", info)
    return {"clip_ids": clip_ids, "clip_vecs": clip_vecs, "info": info}


# ------------------------------------------------- layer 2: topics and terms

TOKEN = r"(?u)\b[^\W\d_]{3,}\b"


def stop_words() -> list[str]:
    from sklearn.feature_extraction.text import ENGLISH_STOP_WORDS
    extra = set()
    for line in (HERE / "stopwords.txt").read_text(encoding="utf-8").splitlines():
        line = line.split("#")[0].strip().lower()
        if line:
            extra.update(re.findall(TOKEN, line))     # "într-un" gives "într", as the tokenizer does
    extra |= {norm(w) for w in extra}                 # also the forms without diacritics
    return sorted(set(ENGLISH_STOP_WORDS) | extra)


def tfidf_text(text: str) -> str:
    return text.lower().replace("ş", "ș").replace("ţ", "ț")


def top_terms(matrix, vocab, rows, global_mean, n: int = 10) -> list[str]:
    """Terms whose mean TF-IDF in these rows is highest above the corpus mean."""
    diff = np.asarray(matrix[rows].mean(axis=0)).ravel() - global_mean
    return [vocab[i] for i in np.argsort(-diff)[:n] if diff[i] > 0]


def step_topics(clips_by_id: dict, emb: dict) -> dict:
    from sklearn.cluster import KMeans
    from sklearn.feature_extraction.text import TfidfVectorizer

    keep = [i for i, vid in enumerate(emb["clip_ids"])
            if clips_by_id[vid]["transcript_words"] >= MIN_TOPIC_WORDS]
    ids = [emb["clip_ids"][i] for i in keep]
    out = {"ids": ids, "labels": {}, "clusters": [], "account_terms": {}}
    if len(ids) < 40:
        return out
    X = emb["clip_vecs"][keep].astype(np.float64)
    k = int(max(8, min(40, round(math.sqrt(len(ids) / 2)))))
    km = KMeans(n_clusters=k, n_init=10, random_state=0).fit(X)
    # number clusters by size so that ids do not depend on the random start
    order = [c for c, _ in collections.Counter(km.labels_.tolist()).most_common()]
    remap = {old: new for new, old in enumerate(order)}
    labels = np.array([remap[l] for l in km.labels_])
    centers = km.cluster_centers_[order]
    centers /= np.linalg.norm(centers, axis=1, keepdims=True)
    sim = (X * centers[labels]).sum(1)

    texts = [tfidf_text(clips_by_id[v]["text"]) for v in ids]
    vec = TfidfVectorizer(token_pattern=TOKEN, stop_words=stop_words(), ngram_range=(1, 2),
                          min_df=3, max_df=0.5, sublinear_tf=True, lowercase=False)
    M = vec.fit_transform(texts)
    vocab = vec.get_feature_names_out()
    gmean = np.asarray(M.mean(axis=0)).ravel()

    for c in range(k):
        rows = np.where(labels == c)[0]
        members = [clips_by_id[ids[r]] for r in rows]
        nearest = rows[np.argsort(-sim[rows])[:5]]
        out["clusters"].append({
            "cluster": c, "clips": len(rows),
            "top_terms": top_terms(M, vocab, rows, gmean),
            "accounts": dict(collections.Counter(m["handle"] for m in members).most_common(5)),
            "accounts_total": len({m["handle"] for m in members}),
            "languages": dict(collections.Counter(m["language"] for m in members).most_common(4)),
            "median_views": median(m["metrics"]["views"] for m in members),
            "examples": [{"video_id": ids[r], "handle": clips_by_id[ids[r]]["handle"],
                          "similarity": rnd(sim[r], 3), "text": clips_by_id[ids[r]]["text"][:240]}
                         for r in nearest],
        })
    out["labels"] = {ids[i]: (int(labels[i]), rnd(sim[i], 4)) for i in range(len(ids))}
    out["k"] = k

    by_handle = collections.defaultdict(list)
    for i, v in enumerate(ids):
        by_handle[clips_by_id[v]["handle"]].append(i)
    for h, rows in by_handle.items():
        if len(rows) >= 5:
            out["account_terms"][h] = top_terms(M, vocab, rows, gmean, 15)
    return out


# ---------------------------------------------------- layer 2: lexicon counts

def load_lexicons() -> dict:
    """category -> (compiled regex, exact terms, prefixes); see lexicons.txt for the format."""
    cats, cur = {}, None
    for line in (HERE / "lexicons.txt").read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("[") and line.endswith("]"):
            cur = cats.setdefault(line[1:-1].strip(), {"exact": set(), "prefix": set()})
        elif cur is not None:
            t = norm(line)
            if t.endswith("*"):
                cur["prefix"].add(t[:-1])
            elif t:
                cur["exact"].add(t)
    out = {}
    for name, d in cats.items():
        alts = ([re.escape(t) for t in sorted(d["exact"], key=len, reverse=True)]
                + [re.escape(t) + r"[a-z0-9]*" for t in sorted(d["prefix"], key=len, reverse=True)])
        if alts:
            rx = re.compile(r"(?<![a-z0-9])(?:" + "|".join(alts) + r")(?![a-z0-9])")
            out[name] = (rx, d["exact"], sorted(d["prefix"], key=len, reverse=True))
    return out


def lexicon_hits(text: str, lex: dict) -> dict:
    """{category: {"count": n, "terms": {matched word: n}}} for categories with a hit."""
    if not text:
        return {}
    t = norm(text)
    res = {}
    for name, (rx, _, _) in lex.items():
        found = collections.Counter(rx.findall(t))
        if found:
            res[name] = {"count": sum(found.values()), "terms": dict(found.most_common())}
    return res


# --------------------------------------------- layer 2: accounts and outliers

def engagement_rate(m: dict):
    if not m["views"] or None in (m["likes"], m["comments"], m["shares"]):
        return None
    return (m["likes"] + m["comments"] + m["shares"]) / m["views"]


def robust_z(xs: list) -> list:
    """0.6745 * (x - median) / MAD; None where it cannot be computed."""
    vals = [x for x in xs if x is not None]
    if len(vals) < MIN_CLIPS_FOR_Z:
        return [None] * len(xs)
    med = statistics.median(vals)
    mad = statistics.median(abs(x - med) for x in vals)
    if mad == 0:
        return [None] * len(xs)
    return [None if x is None else 0.6745 * (x - med) / mad for x in xs]


def growth(history: list[dict] | None, keys: tuple) -> dict:
    """Change between the first and the last measurement. A rate is computed only when they
    are at least MIN_GROWTH_HOURS apart: two measurements a minute apart say nothing."""
    hist = history or []
    out = {"measurements": len(hist), "span_hours": None, "computed": False, "reason": None,
           "from": None, "to": None, "delta": None, "per_day": None}
    if len(hist) < 2:
        out["reason"] = "fewer than 2 measurements"
        return out
    a, b = hist[0], hist[-1]
    hours = (parse_iso(b["taken_at"]) - parse_iso(a["taken_at"])).total_seconds() / 3600
    out.update({"span_hours": rnd(hours, 2), "from": a["taken_at"], "to": b["taken_at"]})
    if hours < MIN_GROWTH_HOURS:
        out["reason"] = f"measurements less than {MIN_GROWTH_HOURS:g} hour apart"
        return out
    delta = {k: (b[k] - a[k]) if a.get(k) is not None and b.get(k) is not None else None for k in keys}
    out.update({"computed": True, "delta": delta,
                "per_day": {k: rnd(v / hours * 24, 2) if v is not None else None for k, v in delta.items()}})
    return out


def local_hour(ts: dt.datetime) -> int:
    try:
        from zoneinfo import ZoneInfo
        return ts.astimezone(ZoneInfo("Europe/Bucharest")).hour
    except Exception:
        return ts.hour


def co_mentions(clips: list[dict], accounts: list[dict]) -> list[dict]:
    """Captions of one listed account that contain '@' + the handle or display name of
    another listed account. Exact match after normalisation, display names of 5+
    characters that belong to one account only (doc/02). Raw: nobody reviewed these."""
    names = collections.defaultdict(set)
    for a in accounts:
        names[norm(a["handle"])].add((a["handle"], "handle"))
        for dn in a["display_names_seen"]:
            if len(norm(dn)) >= 5:
                names[norm(dn)].add((a["handle"], "display_name"))
    pats = []
    for name, owners in names.items():
        if len({h for h, _ in owners}) != 1:
            continue                               # ambiguous name: refuse
        handle, method = sorted(owners)[0]
        pats.append((handle, method, re.compile("@" + re.escape(name) + r"(?![a-z0-9_.])")))
    edges = collections.defaultdict(lambda: {"count": 0, "video_ids": [], "methods": set()})
    for c in clips:
        if "@" not in c["caption"]:
            continue
        cap = norm(c["caption"])
        for handle, method, rx in pats:
            if handle != c["handle"] and rx.search(cap):
                e = edges[(c["handle"], handle)]
                e["count"] += 1
                e["video_ids"].append(c["video_id"])
                e["methods"].add(method)
    return [{"source": s, "target": t, "count": e["count"], "match_methods": sorted(e["methods"]),
             "video_ids": e["video_ids"], "raw": True,
             "note": "exact text match of '@name' in the caption; not reviewed"}
            for (s, t), e in sorted(edges.items(), key=lambda kv: (-kv[1]["count"], kv[0]))]


def account_profiles(clips, accounts, feats, topics, edges) -> list[dict]:
    by = collections.defaultdict(list)
    for c in clips:
        by[c["handle"]].append(c)
    out = []
    for a in accounts:
        h = a["handle"]
        cs = sorted(by[h], key=lambda c: c["posted_at"])
        times = [parse_iso(c["posted_at"]) for c in cs]
        gaps = [(b - a_).total_seconds() / 3600 for a_, b in zip(times, times[1:])]
        # observation window: from the first post kept to the moment the account was listed
        end = parse_iso(a["listed_at"]) if a["listed_at"] else times[-1]
        span_days = max((max(end, times[-1]) - times[0]).total_seconds() / 86400, 1.0)
        days = collections.Counter(t.date() for t in times)
        er = [feats[c["video_id"]]["engagement_rate"] for c in cs]
        views = [c["metrics"]["views"] for c in cs]
        done = [c for c in cs if c["has_transcript"]]
        speech = [c for c in done if c["transcript_status"] == "speech"]
        sounds = collections.Counter()
        titles = {}
        for c in cs:
            s = c["sound"]
            if s["key"] and not s["is_original"]:
                sounds[s["key"]] += 1
                titles[s["key"]] = (s["title"], s["artist"])
        lex = collections.defaultdict(lambda: {"clips": 0, "hits": 0, "terms": collections.Counter()})
        for c in cs:
            f = feats[c["video_id"]]
            for src in ("lexicon_transcript", "lexicon_caption"):
                for cat, hit in (f[src] or {}).items():
                    lex[cat]["hits"] += hit["count"]
                    lex[cat]["terms"].update(hit["terms"])
            for cat in set(f["lexicon_transcript"] or {}) | set(f["lexicon_caption"] or {}):
                lex[cat]["clips"] += 1
        clusters = collections.Counter(topics["labels"][c["video_id"]][0] for c in cs
                                       if c["video_id"] in topics["labels"])
        fol = a.get("followers")
        vpf = [c["metrics"]["views"] / fol for c in cs if fol and c["metrics"]["views"] is not None]
        epf = [(c["metrics"]["likes"] + c["metrics"]["comments"] + c["metrics"]["shares"]) / fol for c in cs
               if fol and None not in (c["metrics"]["likes"], c["metrics"]["comments"], c["metrics"]["shares"])]
        with_c = [c for c in cs if c["has_comments"]]
        grown = [feats[c["video_id"]]["growth"] for c in cs if feats[c["video_id"]]["growth"]["computed"]]
        out.append({
            "handle": h,
            "display_name": a["display_name"],
            "clips": len(cs),
            "cadence": {
                "window_days": rnd(span_days, 1),
                "posts_per_week": rnd(len(cs) / span_days * 7, 2),
                "active_days": len(days),
                "max_posts_in_a_day": max(days.values()),
                "median_gap_hours": rnd(median(gaps), 1),
                "longest_gap_days": rnd(max(gaps) / 24, 1) if gaps else None,
                "posting_hour_local": dict(sorted(collections.Counter(local_hour(t) for t in times).items())),
                "posting_weekday": dict(sorted(collections.Counter(t.weekday() for t in times).items())),
                "note": "hours in Europe/Bucharest; weekday 0 = Monday",
            },
            "engagement_rate": {
                "definition": "(likes + comments + shares) / views, per clip",
                "median": rnd(median(er), 5), "p25": rnd(quantile(er, .25), 5),
                "p75": rnd(quantile(er, .75), 5),
                "mad": rnd(median([abs(x - median(er)) for x in er if x is not None]), 5) if median(er) is not None else None,
            },
            "views": {"median": median(views), "p25": rnd(quantile(views, .25), 0),
                      "p75": rnd(quantile(views, .75), 0), "max": max((v for v in views if v is not None), default=None)},
            "outlier_clips": sum(1 for c in cs if feats[c["video_id"]]["is_outlier"]),
            "audience": {
                "followers": fol, "following": a.get("following"), "total_likes": a.get("total_likes"),
                "video_count": a.get("video_count"), "verified": a.get("verified"),
                "measured_at": a.get("profile_taken_at"),
                # per clip, over the clips of the period; null until the profile is known
                "views_per_follower": {"median": rnd(median(vpf), 4), "p25": rnd(quantile(vpf, .25), 4),
                                       "p75": rnd(quantile(vpf, .75), 4)},
                "engagements_per_follower": {"median": rnd(median(epf), 5), "p25": rnd(quantile(epf, .25), 5),
                                             "p75": rnd(quantile(epf, .75), 5)},
                "note": "views (or likes + comments + shares) of a clip from the yt-dlp metrics, divided by the "
                        "followers of the account at measured_at; the follower count at posting time is not known",
            },
            "growth": {
                "profile": growth(a.get("profile_snapshots"), ("followers", "following", "total_likes", "video_count")),
                "clips_with_growth": len(grown),
                "views_gained": sum(g["delta"]["views"] or 0 for g in grown) if grown else None,
                "note": f"computed only between measurements at least {MIN_GROWTH_HOURS:g} hour apart",
            },
            "comments": {
                "clips_fetched": len(with_c),
                "clips_fetched_without_comments": sum(1 for c in with_c if not c["comments"]),
                "comments_kept": sum(len(c["comments"]) for c in with_c),
                "likes_on_kept_comments": sum(x["likes"] for c in with_c for x in c["comments"]),
                "languages": dict(collections.Counter(x["language"] or "unknown" for c in with_c
                                                      for x in c["comments"]).most_common(6)),
                "note": "first page only (up to 20 per clip); languages are TikTok's own tag per comment, "
                        "often wrong on short text; clips not fetched yet are not counted",
            },
            "speech": {
                "clips_transcribed": len(done),
                "clips_with_speech": len(speech),
                "clips_without_speech": len(done) - len(speech),
                "speech_share": rnd(len(speech) / len(done)) if done else None,
                "note": "share among transcribed clips; clips not transcribed yet are not counted",
            },
            "languages": a["languages"],
            "photo_post_share": rnd(a["photo_posts"] / len(cs)),
            "top_hashtags": dict(collections.Counter(t for c in cs for t in c["hashtags"]).most_common(15)),
            "top_terms": topics["account_terms"].get(h, []),
            "topic_clusters": dict(clusters.most_common(5)),
            "original_sound_share": rnd(sum(1 for c in cs if c["sound"]["is_original"]) / len(cs)),
            "top_sounds": [{"title": titles[k][0], "artist": titles[k][1], "key": k, "clips": n}
                           for k, n in sounds.most_common(8)],
            "mentions_raw_top": dict(collections.Counter(t for c in cs for t in c["mention_tokens"]).most_common(10)),
            "co_mentions_out": {e["target"]: e["count"] for e in edges if e["source"] == h},
            "co_mentions_in": {e["source"]: e["count"] for e in edges if e["target"] == h},
            "lexicon": {cat: {"clips": d["clips"], "hits": d["hits"], "top_terms": dict(d["terms"].most_common(8))}
                        for cat, d in sorted(lex.items())},
            "lexicon_note": LEXICON_NOTE,
        })
    return out


# ------------------------------------------------------- layer 2: summary

def fmt(n) -> str:
    if n is None:
        return "n/a"
    if isinstance(n, float) and not n.is_integer() and abs(n) < 100:
        return f"{n:,.2f}".replace(",", " ")
    return f"{int(round(n)):,}".replace(",", " ")


def pct(x) -> str:
    return "n/a" if x is None else f"{100 * x:.1f}%"


def write_summary(clips, accounts, profiles, feats, topics, edges, outliers, raw_manifest) -> None:
    n = len(clips)
    done = [c for c in clips if c["has_transcript"]]
    speech = [c for c in done if c["transcript_status"] == "speech"]
    cov = raw_manifest["coverage"]
    L = ["# Setul de date brut: rezumat", "",
         f"Generat de `tools/dataset/build.py` la {iso(time.time())}, din datele de pe computebox "
         f"(instantaneu `raw/manifest.json` din {raw_manifest['built_at']}). "
         "Se rescrie la fiecare rulare; cifrele se schimbă pe măsură ce sosesc transcrieri și detecții.", "",
         "## Cifre principale", "",
         "| Ce | Valoare |", "| --- | --- |",
         f"| Clipuri descărcate | {fmt(n)} |",
         f"| Conturi | {len(accounts)} |",
         f"| Perioada postărilor | {raw_manifest['posted_at_range'][0][:10]} – {raw_manifest['posted_at_range'][1][:10]} |",
         f"| Ore de material | {fmt(raw_manifest['audio_hours'])} |",
         f"| Clipuri cu transcriere | {fmt(cov['transcripts']['clips'])} ({pct(cov['transcripts']['share'])}) |",
         f"| din care cu vorbire | {fmt(len(speech))} ({pct(len(speech) / len(done)) if done else 'n/a'} din cele transcrise) |",
         f"| Clipuri scanate vizual | {fmt(cov['detections']['clips'])} ({pct(cov['detections']['share'])}) |",
         f"| Clipuri cu comentarii luate | {fmt(cov['comments']['clips'])} ({pct(cov['comments']['share'])}), {fmt(cov['comments']['comments_kept'])} comentarii |",
         f"| Clipuri cu cifre din baza de statistici | {fmt(cov['stats']['clips'])} ({pct(cov['stats']['share'])}) |",
         f"| Conturi cu profil (followeri) | {cov['profiles']['accounts']} din {len(accounts)} |",
         f"| Postări foto (doar audio) | {fmt(raw_manifest['photo_posts'])} ({pct(raw_manifest['photo_posts'] / n)}) |",
         f"| Vizualizări, total | {fmt(sum(c['metrics']['views'] or 0 for c in clips))} |",
         "", "Un clip fără transcriere sau fără scanare înseamnă „neprocesat încă”, nu „nimic găsit”. "
         "Tot ce ține de text mai jos (limbi, teme, cuvinte-cheie) acoperă doar clipurile transcrise până acum, "
         "adică cele mai noi.", "", "## Constatări", ""]
    F = []

    top = max(accounts, key=lambda a: a["clips"])
    med_clips = median(a["clips"] for a in accounts)
    F.append(f"**Volumul e foarte inegal.** `{top['handle']}` are {fmt(top['clips'])} clipuri, adică "
             f"{pct(top['clips'] / n)} din tot setul; mediana pe cont e {fmt(med_clips)} clipuri. "
             "Orice medie pe tot setul e dominată de acest cont: comparați pe cont, nu pe total.")

    langs = collections.Counter(c["language"] for c in speech)
    if speech:
        lt = ", ".join(f"{k} {fmt(v)} ({pct(v / len(speech))})" for k, v in langs.most_common(4))
        ns = len(done) - len(speech)
        F.append(f"**Limbi și vorbire.** Din {fmt(len(done))} clipuri transcrise, {fmt(ns)} ({pct(ns / len(done))}) "
                 f"nu au vorbire (muzică sau zgomot). La cele cu vorbire: {lt}. Limba e cea detectată de model per clip; "
                 f"apar {len(langs)} limbi, iar cele cu 1–2 clipuri sunt de obicei versuri sau detecții greșite.")

    ers = [f["engagement_rate"] for f in feats.values() if f["engagement_rate"] is not None]
    big = [p for p in profiles if p["clips"] >= 20 and p["engagement_rate"]["median"] is not None]
    if big:
        hi = max(big, key=lambda p: p["engagement_rate"]["median"])
        lo = min(big, key=lambda p: p["engagement_rate"]["median"])
        F.append(f"**Rata de engagement** ((like-uri + comentarii + distribuiri) / vizualizări) are mediana {pct(median(ers))} "
                 f"pe toate clipurile (interval intercuartilic {pct(quantile(ers, .25))} – {pct(quantile(ers, .75))}). "
                 f"Între conturile cu cel puțin 20 de clipuri, mediana merge de la {pct(lo['engagement_rate']['median'])} "
                 f"(`{lo['handle']}`) la {pct(hi['engagement_rate']['median'])} (`{hi['handle']}`).")
        hv = max(big, key=lambda p: p["views"]["median"] or 0)
        lv = min(big, key=lambda p: p["views"]["median"] or 0)
        F.append(f"**Vizualizări pe clip.** Mediana pe cont merge de la {fmt(lv['views']['median'])} (`{lv['handle']}`) la "
                 f"{fmt(hv['views']['median'])} (`{hv['handle']}`), tot între conturile cu cel puțin 20 de clipuri.")
        fast = max(big, key=lambda p: p["cadence"]["posts_per_week"])
        slow = min(big, key=lambda p: p["cadence"]["posts_per_week"])
        F.append(f"**Ritm de postare.** De la {fmt(slow['cadence']['posts_per_week'])} postări pe săptămână (`{slow['handle']}`) "
                 f"la {fmt(fast['cadence']['posts_per_week'])} (`{fast['handle']}`); mediana conturilor este "
                 f"{fmt(median(p['cadence']['posts_per_week'] for p in profiles))}.")

    orig = sum(1 for c in clips if c["sound"]["is_original"])
    shared = collections.defaultdict(set)
    cnt = collections.Counter()
    title = {}
    for c in clips:
        s = c["sound"]
        if s["key"] and not s["is_original"]:
            shared[s["key"]].add(c["handle"])
            cnt[s["key"]] += 1
            title[s["key"]] = f"{s['title']} – {s['artist']}"
    multi = sorted((k for k in shared if len(shared[k]) >= 2), key=lambda k: (-len(shared[k]), -cnt[k], k))
    s_txt = (f" Sunetul folosit de cele mai multe conturi: „{title[multi[0]]}” ({len(shared[multi[0]])} conturi, "
             f"{cnt[multi[0]]} clipuri)." if multi else "")
    F.append(f"**Sunete.** {fmt(orig)} clipuri ({pct(orig / n)}) folosesc sunetul original al creatorului. "
             f"Doar {len(multi)} sunete neoriginale apar la cel puțin 2 conturi din listă, deci legătura prin sunet comun e rară."
             + s_txt)

    if topics["clusters"]:
        cl = topics["clusters"][:3]
        F.append(f"**Teme.** {len(topics['ids'])} transcrieri cu cel puțin {MIN_TOPIC_WORDS} cuvinte, grupate în "
                 f"{len(topics['clusters'])} clustere (KMeans pe embeddings). Cele mai mari: "
                 + "; ".join(f"#{c['cluster']} ({c['clips']} clipuri, {c['accounts_total']} conturi): "
                             + ", ".join(c["top_terms"][:6]) for c in cl)
                 + ". Etichetele sunt termenii TF-IDF, nu o interpretare; lista completă e în `topics.json`.")

    if speech:
        per = collections.Counter()
        for c in speech:
            for cat in feats[c["video_id"]]["lexicon_transcript"] or {}:
                per[cat] += 1
        if per:
            F.append("**Cuvinte-cheie în transcrieri** (potriviri de cuvinte, nu verdicte; Whisper greșește la argou): "
                     + ", ".join(f"{cat} în {fmt(v)} clipuri ({pct(v / len(speech))})" for cat, v in per.most_common())
                     + f", din {fmt(len(speech))} clipuri cu vorbire. Sunt un semnal pentru verificare, nimic mai mult.")

    if outliers:
        o = outliers[0]
        accs = len({x["handle"] for x in outliers})
        F.append(f"**Clipuri mult peste nivelul contului.** {len(outliers)} clipuri din {accs} conturi au scor z robust "
                 f"de cel puțin {OUTLIER_Z} la vizualizări (pe log10) față de mediana propriului cont. Cel mai mare: "
                 f"`{o['handle']}`, clipul {o['video_id']}, {fmt(o['views'])} vizualizări față de mediana contului "
                 f"{fmt(o['account_median_views'])} (z = {o['views_z']}).")
        low = [x for x in outliers if x["engagement_z"] is not None and x["engagement_z"] <= -2]
        if low:
            F.append(f"**Vizualizări mari, engagement mic.** {len(low)} din cele {len(outliers)} clipuri de mai sus au rata de "
                     f"engagement mult sub mediana contului (z ≤ -2). Exemplu: `{low[0]['handle']}`, clipul {low[0]['video_id']}, "
                     f"{pct(low[0]['engagement_rate'])} față de {pct(low[0]['account_median_engagement_rate'])}. "
                     "Tiparul apare de obicei la clipuri promovate plătit sau distribuite în afara audienței contului, dar datele "
                     "nu spun care e cauza: sunt clipuri de verificat, nu o concluzie.")

    tagged = sum(1 for c in clips if c["mentions_raw"])
    pairs = len({tuple(sorted((e["source"], e["target"]))) for e in edges})
    e_txt = (f" Cea mai frecventă: `{edges[0]['source']}` → `{edges[0]['target']}` ({edges[0]['count']} clipuri)." if edges else "")
    F.append(f"**Mențiuni.** {fmt(tagged)} clipuri ({pct(tagged / n)}) au cel puțin un `@` în descriere, dar doar "
             f"{sum(e['count'] for e in edges)} mențiuni ({pairs} perechi de conturi) se potrivesc exact cu un cont din listă. "
             "Graful din metadate rămâne rar; potrivirile sunt brute, neverificate." + e_txt)

    known = [p for p in profiles if p["audience"]["followers"]]
    if known:
        fols = [p["audience"]["followers"] for p in known]
        big_k = [p for p in known if p["clips"] >= 20 and p["audience"]["views_per_follower"]["median"] is not None]
        txt = (f"**Followeri.** {len(known)} conturi au profilul măsurat: de la {fmt(min(fols))} la {fmt(max(fols))} followeri, "
               f"mediana {fmt(median(fols))}; {sum(1 for p in known if p['audience']['verified'])} sunt verificate.")
        if big_k:
            hi = max(big_k, key=lambda p: p["audience"]["views_per_follower"]["median"])
            lo = min(big_k, key=lambda p: p["audience"]["views_per_follower"]["median"])
            txt += (f" Un clip tipic strânge între {pct(lo['audience']['views_per_follower']['median'])} din numărul de followeri "
                    f"(`{lo['handle']}`) și {pct(hi['audience']['views_per_follower']['median'])} (`{hi['handle']}`); mediana conturilor "
                    f"este {pct(median(p['audience']['views_per_follower']['median'] for p in big_k))}. "
                    f"Corelația de rang (Spearman) între followeri și mediana vizualizărilor pe clip, pe aceste {len(big_k)} conturi, "
                    f"este {fmt(spearman([p['audience']['followers'] for p in big_k], [p['views']['median'] for p in big_k]))}.")
        F.append(txt)
    with_c = [c for c in clips if c["has_comments"]]
    if with_c:
        kept = sum(len(c["comments"]) for c in with_c)
        none = sum(1 for c in with_c if not c["comments"])
        F.append(f"**Comentarii.** Luate pentru {fmt(len(with_c))} clipuri ({pct(len(with_c) / n)}); restul sunt „neluate încă”, nu „fără comentarii”. "
                 f"S-au păstrat {fmt(kept)} comentarii (prima pagină, cel mult 20 pe clip, fără nume de utilizator), "
                 f"cu mediana {fmt(median(len(c['comments']) for c in with_c))} pe clip; {none} clipuri luate nu au niciun comentariu.")
    g_prof = sum(1 for p in profiles if p["growth"]["profile"]["computed"])
    g_clip = sum(1 for f in feats.values() if f["growth"]["computed"])
    multi = sum(1 for f in feats.values() if f["growth"]["measurements"] >= 2)
    F.append(f"**Creștere.** {g_prof} conturi și {g_clip} clipuri au două măsurări la cel puțin {MIN_GROWTH_HOURS:g} oră distanță, "
             f"deci doar pentru ele se calculează un ritm ({multi} clipuri au două măsurări în total; cele prea apropiate sunt ignorate). "
             "Cifrele apar pe măsură ce actualizarea orară a statisticilor adaugă măsurări.")

    L += [f"{i}. {t}" for i, t in enumerate(F, 1)]
    L += ["", "## Fișiere", "",
          "| Fișier | Conținut |", "| --- | --- |",
          "| `clip_features.jsonl` | per clip: rata de engagement, scoruri z, cluster, potriviri de cuvinte-cheie, comentarii, creștere |",
          "| `account_profiles.jsonl` | per cont: ritm, engagement, audiență (followeri), creștere, vorbire, hashtag-uri, termeni, sunete, mențiuni, comentarii |",
          "| `topics.json` | clusterele, cu termeni, conturi și exemple |",
          "| `outliers.jsonl` | clipurile mult peste mediana contului |",
          "| `co_mentions.jsonl` | mențiuni între conturile din listă (brute) |",
          "| `embeddings/` | vectori `multilingual-e5-small` pentru transcrieri (pe bucăți și pe clip) și descrieri; vezi `info.json` |",
          ""]
    write_bytes(ANALYSIS / "summary.md", "\n".join(L).encode("utf-8"))


def cmd_analyze() -> None:
    global np
    import numpy as np
    t0 = time.time()
    clips = read_jsonl(RAW / "clips.jsonl")
    accounts = read_jsonl(RAW / "accounts.jsonl")
    raw_manifest = json.loads((RAW / "manifest.json").read_text(encoding="utf-8"))
    by_id = {c["video_id"]: c for c in clips}
    timings = {}

    t = time.time()
    emb = step_embeddings(clips)
    timings["embeddings"] = round(time.time() - t, 1)

    t = time.time()
    topics = step_topics(by_id, emb)
    timings["topics"] = round(time.time() - t, 1)

    t = time.time()
    lex = load_lexicons()
    feats = {}
    by_handle = collections.defaultdict(list)
    for c in clips:
        by_handle[c["handle"]].append(c)
        label = topics["labels"].get(c["video_id"])
        feats[c["video_id"]] = {
            "video_id": c["video_id"], "handle": c["handle"], "posted_at": c["posted_at"],
            "engagement_rate": rnd(engagement_rate(c["metrics"]), 6),
            "views_z": None, "engagement_z": None, "is_outlier": False,
            "transcript_status": c["transcript_status"],
            "topic_cluster": label[0] if label else None,
            "topic_similarity": label[1] if label else None,
            # null = no transcript to search yet; {} = searched, no keyword found
            "lexicon_transcript": lexicon_hits(c["text"], lex) if c["has_transcript"] and c["text"] is not None else None,
            "lexicon_caption": lexicon_hits(c["caption"], lex),
            # null = comments not fetched yet; 0 = fetched, none
            "comments_fetched": len(c["comments"]) if c["has_comments"] else None,
            "comments_total_reported": c["comments_total"],
            "comments_likes": sum(x["likes"] for x in c["comments"]) if c["has_comments"] else None,
            "comments_replies": sum(x["replies"] or 0 for x in c["comments"]) if c["has_comments"] else None,
            "growth": growth(c["stats_history"], STAT_KEYS),
        }
    outliers = []
    for h, cs in by_handle.items():
        vz = robust_z([math.log10(c["metrics"]["views"] + 1) if c["metrics"]["views"] is not None else None for c in cs])
        ez = robust_z([feats[c["video_id"]]["engagement_rate"] for c in cs])
        med_v = median(c["metrics"]["views"] for c in cs)
        med_e = median(feats[c["video_id"]]["engagement_rate"] for c in cs)
        for c, a, b in zip(cs, vz, ez):
            f = feats[c["video_id"]]
            f["views_z"], f["engagement_z"] = rnd(a, 2), rnd(b, 2)
            f["is_outlier"] = a is not None and a >= OUTLIER_Z
            f["is_engagement_outlier"] = b is not None and b >= OUTLIER_Z
            if f["is_outlier"] or f["is_engagement_outlier"]:
                outliers.append({"video_id": c["video_id"], "handle": h, "url": c["url"], "posted_at": c["posted_at"],
                                 "views": c["metrics"]["views"], "account_median_views": med_v, "views_z": rnd(a, 2),
                                 "engagement_rate": f["engagement_rate"], "account_median_engagement_rate": rnd(med_e, 6),
                                 "engagement_z": rnd(b, 2),
                                 "kind": [k for k, on in (("views", f["is_outlier"]), ("engagement_rate", f["is_engagement_outlier"])) if on],
                                 "caption": c["caption"][:200]})
    outliers.sort(key=lambda o: (-(o["views_z"] or -99), o["video_id"]))
    view_outliers = [o for o in outliers if "views" in o["kind"]]
    edges = co_mentions(clips, accounts)
    profiles = account_profiles(clips, accounts, feats, topics, edges)
    timings["features_profiles"] = round(time.time() - t, 1)

    write_jsonl(ANALYSIS / "clip_features.jsonl", [feats[c["video_id"]] for c in clips])
    write_jsonl(ANALYSIS / "account_profiles.jsonl", profiles)
    write_jsonl(ANALYSIS / "outliers.jsonl", outliers)
    write_jsonl(ANALYSIS / "co_mentions.jsonl", edges)
    write_json(ANALYSIS / "topics.json", {
        "method": f"KMeans (k={topics.get('k')}, random_state=0) on {EMBED_MODEL} transcript vectors; "
                  f"transcripts with at least {MIN_TOPIC_WORDS} words; labels are top TF-IDF terms "
                  "(Romanian, English and French stop words removed). Cluster ids are ordered by size "
                  "and change when the data changes.",
        "clips_clustered": len(topics["ids"]), "clusters": topics["clusters"]})
    write_summary(clips, accounts, profiles, feats, topics, edges, view_outliers, raw_manifest)
    timings["total"] = round(time.time() - t0, 1)
    write_json(ANALYSIS / "manifest.json", {
        "built_at": iso(time.time()), "raw_built_at": raw_manifest["built_at"], "clips": len(clips),
        "clips_with_speech": sum(1 for c in clips if c["transcript_status"] == "speech"),
        "clips_clustered": len(topics["ids"]), "clusters": len(topics["clusters"]),
        "outliers": {"views": len(view_outliers), "any": len(outliers), "threshold_z": OUTLIER_Z,
                     "min_clips_per_account": MIN_CLIPS_FOR_Z},
        "co_mention_edges": len(edges),
        "accounts_with_followers": sum(1 for p in profiles if p["audience"]["followers"]),
        "growth": {"min_hours_between_measurements": MIN_GROWTH_HOURS,
                   "accounts_computed": sum(1 for p in profiles if p["growth"]["profile"]["computed"]),
                   "clips_computed": sum(1 for f in feats.values() if f["growth"]["computed"]),
                   "clips_with_2_or_more_measurements": sum(1 for f in feats.values() if f["growth"]["measurements"] >= 2)},
        "clips_with_comments": sum(1 for c in clips if c["has_comments"]),
        "embeddings": emb["info"],
        "lexicon_categories": sorted(lex), "lexicon_note": LEXICON_NOTE, "seconds": timings})
    log(f"analysis: {len(topics['ids'])} clips in {len(topics['clusters'])} clusters, {len(outliers)} outliers, "
        f"{len(edges)} co-mention edges, {timings}")


# ------------------------------------------------------------ status, search

def cmd_status() -> None:
    def count(pattern: str) -> int:
        return sum(1 for p in ROOT.glob(pattern) if not p.name.startswith("_"))
    disk = {"meta": count("meta/*/*/*.json"),
            "media": sum(1 for p in ROOT.glob("videos/*/*/*") if p.suffix in MEDIA_EXT),
            "transcripts": count("transcripts/*/*/*.json"), "detections": count("detections/*/*/*.json"),
            "comments": count("comments/*/*/*.json"), "stats": count("stats/*/*/*.json"),
            "profiles": count("profiles/*/*.json")}
    print("on disk now:  " + "  ".join(f"{k} {v}" for k, v in disk.items()))
    man = load_json(RAW / "manifest.json")
    if not man:
        print("dataset:      not built yet")
        return
    cov = man["coverage"]
    print(f"dataset raw:  built {man['built_at']}  clips {man['clips']}  accounts {man['accounts']}  "
          f"transcripts {cov['transcripts']['clips']} ({pct(cov['transcripts']['share'])})  "
          f"detections {cov['detections']['clips']} ({pct(cov['detections']['share'])})  rejects {man['rejects']}")
    print(f"              transcript status {cov['transcripts']['by_status']}")
    print(f"              detections status {cov['detections']['by_status']}")
    um = man["unmatched"]
    print(f"              comments {cov['comments']['clips']} ({pct(cov['comments']['share'])}) {cov['comments']['by_status']}  "
          f"stats {cov['stats']['clips']} ({pct(cov['stats']['share'])})  profiles {cov['profiles']['accounts']}  "
          f"export: {man['stats_export']}")
    print(f"              unmatched: {len(um['clips_without_stats'])} clips without stats, "
          f"{len(um['stats_without_clip'])} stats posts without a clip, "
          f"{len(um['comments_without_clip'])} comment files without a clip")
    behind = {k: disk[k] - v for k, v in (("meta", man["meta_files"]), ("transcripts", cov["transcripts"]["clips"]),
                                          ("detections", cov["detections"]["clips"]),
                                          ("comments", cov["comments"]["clips"] + len(um["comments_without_clip"])),
                                          ("stats", cov["stats"]["clips"] + len(um["stats_without_clip"]))) if disk[k] != v}
    print(f"              {'behind the disk by ' + str(behind) + ': run build.py' if behind else 'up to date with the disk'}"
          "  (comments and stats on disk are as of the last export)")
    am = load_json(ANALYSIS / "manifest.json")
    if not am:
        print("analysis:     not built yet")
        return
    stale = "" if am["raw_built_at"] == man["built_at"] else "  (older than raw: run build.py analyze)"
    print(f"analysis:     built {am['built_at']}{stale}  speech clips {am['clips_with_speech']}  "
          f"clustered {am['clips_clustered']} in {am['clusters']} clusters  "
          f"chunks {am['embeddings']['transcript_chunks']}  captions {am['embeddings']['captions']}  "
          f"outliers {am['outliers']['any']}  co-mentions {am['co_mention_edges']}")


def cmd_search(query: str, handle: str | None, top: int) -> None:
    global np
    import numpy as np
    edir = ANALYSIS / "embeddings"
    rows = read_jsonl(edir / "transcript_chunks.jsonl")
    vecs = np.load(edir / "transcript_chunks.npy")
    emb = Embedder()
    q = emb.embed([query], kind="query")[0]
    scores = vecs @ q
    order = [i for i in np.argsort(-scores) if not handle or rows[i]["handle"] == handle][:top]
    for i in order:
        r = rows[i]
        at = f"{r['start']:.0f}s" if r["start"] is not None else "-"
        print(f"{scores[i]:.3f}  {r['handle']}  {r['video_id']}  @{at}  {r['text'][:160]}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("command", nargs="?", default="all", choices=["all", "raw", "analyze", "status", "search"])
    ap.add_argument("query", nargs="?", help="text to search for (search)")
    ap.add_argument("--handle", help="search within one account")
    ap.add_argument("--top", type=int, default=10)
    ap.add_argument("--no-export", action="store_true", help="do not run stats_export.py before the join")
    args = ap.parse_args()
    if args.command == "status":
        return cmd_status()
    if args.command == "search":
        if not args.query:
            sys.exit('usage: build.py search "text" [--handle h] [--top n]')
        return cmd_search(args.query, args.handle, args.top)
    if args.command in ("all", "raw"):
        cmd_raw(export=not args.no_export)
    if args.command in ("all", "analyze"):
        cmd_analyze()


if __name__ == "__main__":
    main()
