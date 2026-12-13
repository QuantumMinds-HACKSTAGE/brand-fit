#!/usr/bin/env python3
"""Application datasets for brand-fit: the app database, VideoPackage files, JSONL per table.

Builds, from the raw files on the compute box and the stats database (a source, not the
application database), everything the application schema can hold without an LLM or a user
action, in the shapes of doc/02-contracte-api-si-date.md:

    build.py            everything: packages, database brandfit_app, JSONL, dump, validation, demo
    build.py status     what is on disk and in the database, no writes
    build.py check      invariants of the last build (counts, keys, shapes); exit code 1 on failure

Reads   {DATA_ROOT}/meta, details, transcripts, detections (and detections_v2 when present),
        frames, comments, dossier_diffs (when present), clip_cards (counted only),
        and the stats database (BRANDFIT_STATS_DB, default "brandfit"), read-only.
Writes  {DATA_ROOT}/packages/<platform>/<handle>/<video_id>.json   VideoPackage (doc/02)
        {DATA_ROOT}/dataset/app/                                    JSONL per table, manifest, dump
        the database BRANDFIT_APP_DB (default "brandfit_app"), created from the API migration.

Joins only by video id and (platform, handle); serial ids of the stats database are never used.
Every timestamp written is the data time (`as_of`, the newest stats measurement), never the
wall clock, so two runs over the same inputs give byte-identical outputs.

It does not call an LLM, does not identify people and does not infer personal attributes.
Keyword and detector hits it reports are signals to review, never verdicts.
"""
from __future__ import annotations

import argparse
import collections
import csv
import datetime as dt
import gzip
import hashlib
import io
import json
import math
import os
import re
import shutil
import statistics
import subprocess
import sys
import time
import unicodedata
from multiprocessing import Pool
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = Path(os.environ.get("DATA_ROOT", "/srv/brandfit"))
OUT = ROOT / "dataset" / "app"
PKG = ROOT / "packages"
APP_DB = os.environ.get("BRANDFIT_APP_DB", "brandfit_app")
STATS_DB = os.environ.get("BRANDFIT_STATS_DB", "brandfit")
THREADS = int(os.environ.get("BRANDFIT_THREADS", "3"))      # the box is shared

HALF_LIFE_EDGE_DAYS = 60.0        # plan-graf, "Ponderea muchiilor"; decizii.md 2026-12-12
HALF_LIFE_EVIDENCE_DAYS = 90.0    # doc/05, "Încrederea"
LAST_N = 20                       # doc/05, "Metricile calculate"
FREQ_WEEKS = 8
MIN_CLIPS = 3                     # doc/05: below 3 clips the computed entry stays fara_informatii
MIN_GROWTH_HOURS = 1.0            # doc/03, "Reîmprospătarea cifrelor", rule 6
OUTLIER_Z = 3.5                   # robust z threshold, same as tools/dataset
MIN_CLIPS_FOR_Z = 10
MAX_FRAMES = 8                    # doc/02, VideoPackage rule 5
CERTAINTY = {"reclama_marcata": 1.0, "mentiune_explicita": 0.8, "frame": 0.6, "ambiguu": 0.3}
PROXIMITY = ("co_appearance", "duet_stitch", "mention")
STRENGTH = {"co_appearance": 3, "duet_stitch": 2, "mention": 1}
METRIC_KEYS = ("views", "likes", "comments", "shares", "saves")

# doc/04-criterii.md, "Config". apps/api/src/config/criteria.yaml does not exist yet; when it
# does, it becomes the source and this list should be replaced by a read of that file.
CRITERIA = [
    ("nisa_teme", "Nișă și teme", "Despre ce teme face conținut? Listează temele principale.", "list", "llm", 1.0, False),
    ("format_stil", "Format și stil", "Ce formate folosește (skit, vlog, dans, educațional, review) și cum e calitatea producției?", "text", "llm", 0.6, False),
    ("ton_limbaj", "Ton și limbaj", "Cum vorbește? Ce registru și ton are, folosește limbaj vulgar sau umor agresiv, e potrivit pentru familie?", "text", "llm", 0.8, False),
    ("colaborari_comerciale", "Colaborări comerciale", "Ce branduri menționează, afișează sau promovează? Care colaborări sunt marcate ca reclamă? Pentru ce tipuri de branduri face campanii?", "list", "llm", 0.8, False),
    ("valori_asumate", "Valori asumate public", "Ce cauze sau mesaje susține explicit (sport, educație, sustenabilitate, sănătate mintală)?", "list", "llm", 0.5, False),
    ("muzica", "Muzică folosită", "Ce piese și artiști folosește în clipuri?", "list", "llm", 0.4, False),
    ("limba_piata", "Limbă și piață", "În ce limbi vorbește și pentru ce piață pare făcut conținutul?", "list", "llm", 0.7, False),
    ("reactia_audientei", "Reacția audienței", "Cum reacționează audiența în comentarii (sentiment, teme recurente, limba comentariilor)?", "text", "llm", 0.6, False),
    ("performanta", "Performanță", "Views medii și engagement rate pe ultimele clipuri.", "scale", "computed", 0.8, False),
    ("crestere", "Ritm de creștere", "Viteza și accelerația views și followeri.", "scale", "computed", 0.5, False),
    ("frecventa_postari", "Frecvența postărilor", "Clipuri pe săptămână și regularitate.", "scale", "computed", 0.3, False),
    ("autenticitate", "Autenticitate engagement", "Există anomalii între views, like-uri și comentarii care sugerează engagement cumpărat?", "scale", "computed", 0.7, True),
]
CRIT = {c[0]: {"id": c[0], "name": c[1], "question": c[2], "type": c[3], "source": c[4],
               "default_weight": c[5], "is_risk": c[6]} for c in CRITERIA}

# doc/04-criterii.md, "Verificarea de fond". No table in the schema; exported as a reference file.
BACKGROUND_FLAGS = [
    ("alcool", "Alcool", "Apare alcool în clipuri?"),
    ("tutun_vape", "Tutun sau vape", "Apar tutun sau vape în clipuri?"),
    ("pariuri", "Pariuri", "Apar pariuri sau case de pariuri în clipuri?"),
    ("droguri", "Droguri", "Apar droguri în clipuri?"),
    ("violenta", "Violență", "Apare violență în clipuri?"),
    ("continut_sexual", "Conținut sexual explicit", "Apare conținut sexual explicit în clipuri?"),
    ("continut_politic", "Subiecte politice", "Apar subiecte politice în clipuri?"),
    ("controversa", "Controverse", "Apar controverse sau scandaluri în jurul clipurilor?"),
    ("gest_obscen", "Gesturi obscene", "Apar gesturi obscene în clipuri?"),
    ("simbol_controversat", "Simboluri controversate", "Apar simboluri controversate sau ofensatoare în clipuri?"),
]

# Tables of the application schema (0000_initial.sql) and the key their JSONL is ordered by.
TABLES = {
    "influencers": "id", "videos": "id", "criteria": "id",
    "dossier_entries": "influencer_id, criterion_id", "influencer_profiles": "influencer_id",
    "interactions": "id", "edges": "src_id, dst_id", "campaigns": "id",
    "campaign_scores": "campaign_id, influencer_id", "monitoring_runs": "id",
    "influencer_snapshots": "influencer_id, taken_at", "alerts": "id", "custom_criteria": "id",
    "clip_searches": "id", "condition_checks": "condition_key, video_id",
    "ingest_rejects": "video_id, stage",
}


def log(msg: str) -> None:
    print(time.strftime("%H:%M:%S"), msg, flush=True)


# ---------------------------------------------------------------- small helpers

def write_bytes(path: Path, data: bytes) -> bool:
    """Atomic write; leaves the file alone when the content is the same."""
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        if path.stat().st_size == len(data) and path.read_bytes() == data:
            return False
    except OSError:
        pass
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_bytes(data)
    tmp.replace(path)
    return True


def dumps(obj) -> str:
    return json.dumps(obj, ensure_ascii=False)


def write_json(path: Path, obj) -> bool:
    return write_bytes(path, (json.dumps(obj, ensure_ascii=False, indent=1) + "\n").encode("utf-8"))


def write_jsonl(path: Path, rows) -> bool:
    return write_bytes(path, "".join(dumps(r) + "\n" for r in rows).encode("utf-8"))


def load_json(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def iso(ts) -> str | None:
    if ts is None:
        return None
    return dt.datetime.fromtimestamp(ts, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def iso_z(s: str | None) -> str | None:
    """Any ISO timestamp (Postgres JSON, exports) in our form: UTC, 'Z', fraction only if present."""
    if not s:
        return None
    d = dt.datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(dt.timezone.utc)
    return d.strftime("%Y-%m-%dT%H:%M:%S.%fZ" if d.microsecond else "%Y-%m-%dT%H:%M:%SZ")


def parse_ts(s: str) -> dt.datetime:
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00"))


def norm(text: str) -> str:
    """Lowercase, no diacritics, single spaces: the normalisation of doc/02."""
    text = unicodedata.normalize("NFKD", text)
    text = "".join(c for c in text if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", text.lower()).strip()


def median(xs):
    xs = [x for x in xs if x is not None]
    return statistics.median(xs) if xs else None


def rnd(x, n: int = 4):
    return None if x is None else round(float(x), n)


def fmt_int(n) -> str:
    return f"{int(n):,}".replace(",", ".")          # Romanian thousands separator


def ro(x, n: int = 2, sign: bool = False) -> str:
    return f"{x:{'+' if sign else ''}.{n}f}".replace(".", ",")


def fmt_pct(x) -> str:
    return f"{x * 100:.2f}".replace(".", ",") + "%"


def stable_rank(key: str) -> str:
    """Order that looks random but never changes: used to spread picks over accounts."""
    return hashlib.sha256(key.encode()).hexdigest()


# ---------------------------------------------------------------------- Postgres

def psql(db: str, sql: str | None = None, *, file: Path | None = None) -> str:
    cmd = ["psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-At", "-d", db]
    cmd += ["-f", str(file)] if file else ["-c", sql]
    env = {**os.environ, "PGCLIENTENCODING": "UTF8", "PGTZ": "UTC", "PGOPTIONS": "-c client_min_messages=warning"}
    r = subprocess.run(cmd, capture_output=True, env=env)
    if r.returncode != 0:
        raise RuntimeError(f"psql failed on {db}: {r.stderr.decode('utf-8', 'replace').strip()[:2000]}")
    return r.stdout.decode("utf-8")


def q(db: str, sql: str) -> list[dict]:
    out = psql(db, f"SELECT coalesce(json_agg(t), '[]') FROM ({sql}) t")
    return json.loads(out)


def scalar(db: str, sql: str) -> str:
    return psql(db, sql).strip()


def db_exists(db: str) -> bool:
    r = subprocess.run(["psql", "-X", "-Atq", "-d", db, "-c", "select 1"], capture_output=True)
    return r.returncode == 0


def migration_files() -> list[Path]:
    """The API migrations, unchanged: from the repo when run there, else the copy next to this file."""
    for d in (HERE.parent.parent / "apps" / "api" / "src" / "db" / "migrations", HERE / "migrations"):
        files = sorted(d.glob("*.sql")) if d.is_dir() else []
        if files:
            return files
    raise RuntimeError("no migration found (apps/api/src/db/migrations or tools/appdata/migrations)")


def ensure_db() -> list[str]:
    """Create the application database from the API migrations if it is not there. Never drops."""
    done = []
    if not db_exists(APP_DB):
        r = subprocess.run(["createdb", APP_DB], capture_output=True)
        if r.returncode != 0:      # the root role has no CREATEDB; the postgres OS user does
            user = scalar(STATS_DB, "select current_user")
            r = subprocess.run(["runuser", "-u", "postgres", "--", "createdb", "-O", user, APP_DB],
                               capture_output=True)
        if r.returncode != 0:
            raise RuntimeError(f"cannot create database {APP_DB}: {r.stderr.decode().strip()}")
        done.append(f"created database {APP_DB}")
    psql(APP_DB, """
      CREATE SCHEMA IF NOT EXISTS appdata;
      COMMENT ON SCHEMA appdata IS 'tools/appdata: provenance and data the application schema has no column for. Not part of the API schema; safe to drop.';
      CREATE TABLE IF NOT EXISTS appdata.migrations (name text PRIMARY KEY, sha256 text NOT NULL);
      CREATE TABLE IF NOT EXISTS appdata.influencer_extras (platform text, handle text, doc jsonb NOT NULL, PRIMARY KEY (platform, handle));
      CREATE TABLE IF NOT EXISTS appdata.video_extras (video_id text PRIMARY KEY, doc jsonb NOT NULL);
      CREATE TABLE IF NOT EXISTS appdata.video_snapshots (video_id text, taken_at timestamptz, views bigint, likes bigint, comments bigint, shares bigint, saves bigint, PRIMARY KEY (video_id, taken_at));
      CREATE TABLE IF NOT EXISTS appdata.loaded_interactions (video_id text, src_id int, dst_id int, type text, PRIMARY KEY (video_id, src_id, dst_id, type));
      CREATE TABLE IF NOT EXISTS appdata.loaded_dossier (influencer_id int, criterion_id text, PRIMARY KEY (influencer_id, criterion_id));
    """)
    applied = {r["name"] for r in q(APP_DB, "select name from appdata.migrations")}
    journal = {}
    files = migration_files()
    j = load_json(files[0].parent / "meta" / "_journal.json") or {}
    for e in j.get("entries", []):
        journal[e["tag"]] = e["when"]
    for f in files:
        if f.name in applied:
            continue
        body = f.read_bytes()
        sha = hashlib.sha256(body).hexdigest()
        script = OUT / "tmp" / f"migrate_{f.name}"
        script.parent.mkdir(parents=True, exist_ok=True)
        # Recorded the way drizzle-orm's migrator records it, so that the API's migrate step at
        # start-up sees this migration as applied instead of failing on existing tables.
        when = journal.get(f.stem)
        drizzle = (f"CREATE SCHEMA IF NOT EXISTS drizzle;\n"
                   f"CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint);\n"
                   f"INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('{sha}', {when});\n") if when else ""
        script.write_bytes(b"BEGIN;\n" + body + b"\n" + drizzle.encode()
                           + f"INSERT INTO appdata.migrations VALUES ('{f.name}', '{sha}');\nCOMMIT;\n".encode())
        psql(APP_DB, file=script)
        script.unlink()
        done.append(f"applied {f.name}")
    return done


# ------------------------------------------------------------------ reading raw files

HASHTAG = re.compile(r"#(\w+)")
MENTION = re.compile(r"@([^@#\n\r]{1,60})")


CUTOFF: float | None = None     # with --as-of: files changed after this moment count as not there yet


def set_cutoff(ts: float | None) -> None:
    global CUTOFF
    CUTOFF = ts


def there(p: Path) -> bool:
    """The file exists and, with --as-of, arrived on this machine by then (ctime: workers ship
    files with their own, older, modification times)."""
    try:
        st = p.stat()
    except OSError:
        return False
    return CUTOFF is None or st.st_ctime <= CUTOFF


def read_clip(key: tuple[str, str, str]) -> dict:
    """Everything the raw files say about one clip. Runs in a worker process."""
    platform, handle, vid = key
    rejects = []

    def reject(stage: str, reason: str, field: str | None = None, expected: str | None = None) -> None:
        detail = {k: v for k, v in (("field", field), ("expected", expected)) if v}
        rejects.append({"video_id": vid, "stage": stage, "reason": reason, "detail": detail})

    out = {"video_id": vid, "platform": platform, "handle": handle, "rejects": rejects, "ok": False}
    rel = Path(platform) / handle / f"{vid}.json"
    m = load_json(ROOT / "meta" / rel)
    if not isinstance(m, dict):
        reject("meta", "invalid_json")
        return out
    for field in ("id", "timestamp", "uploader"):
        if m.get(field) is None:
            reject("meta", "missing_field", field)
            return out
    if str(m["id"]) != vid:
        reject("meta", "id_mismatch", "id", "file name")
        return out
    if m["uploader"] != handle:
        reject("meta", "handle_mismatch", "uploader", "account folder")
        return out

    meta_metrics = {}
    for ours, theirs in (("views", "view_count"), ("likes", "like_count"), ("comments", "comment_count"),
                         ("shares", "repost_count"), ("saves", "save_count")):
        v = m.get(theirs)
        if not isinstance(v, int) or isinstance(v, bool) or v < 0:
            reject("meta", "invalid_metrics", theirs, "non-negative integer")
            v = None
        meta_metrics[ours] = v

    desc = m.get("description") or ""
    url = m.get("webpage_url") or f"https://www.tiktok.com/@{handle}/video/{vid}"
    # A photo post has sound only (yt-dlp gives mp3/m4a, vcodec "none") but its webpage_url still says /video/.
    # The site offers a player only when the url is not /photo/, so the real kind is written into the url.
    if m.get("vcodec") == "none" and m.get("ext") in ("mp3", "m4a") and "/video/" in url:
        url = url.replace("/video/", "/photo/", 1)
    out.update({
        "ok": True,
        "display_name": m.get("channel"),
        "url": url,
        "posted_at": iso(m["timestamp"]),
        "caption": desc,
        "hashtags": list(dict.fromkeys(h.lower() for h in HASHTAG.findall(desc))),
        "caption_mentions": [t.strip() for t in MENTION.findall(desc) if t.strip()],
        "track": m.get("track"),
        "artist": m.get("artist") or (", ".join(m["artists"]) if m.get("artists") else None),
        "duration": m.get("duration"),
        "is_photo_post": m.get("vcodec") == "none" or m.get("ext") in ("m4a", "mp3"),
        "meta_metrics": meta_metrics,
        "meta_fetched_at": iso(m.get("epoch")),
    })

    # tools/details: real mention handles, duet, ad labels, sound id, text written on the clip
    d = load_json(ROOT / "details" / rel) if there(ROOT / "details" / rel) else None
    det = None
    if isinstance(d, dict) and str(d.get("video_id")) == vid and "error" not in d:
        det = {"mentions": [{"handle": x.get("handle"), "kind": x.get("kind")}
                            for x in d.get("mentions") or [] if isinstance(x, dict) and x.get("handle")],
               "sound": d.get("sound") or {}, "duet_of": d.get("duet_of"), "ad": d.get("ad"),
               "sticker_texts": d.get("sticker_texts") or [], "location": d.get("location"),
               "fetched_at": d.get("fetched_at")}
    out["details"] = det
    out["details_status"] = "ok" if det else ("error" if isinstance(d, dict) and "error" in d else
                                              "missing" if d is None else "invalid")

    # transcript (doc/02, Transcript): missing file = not transcribed yet, empty text = no speech
    p = ROOT / "transcripts" / rel
    out["transcript"], out["transcript_status"], out["transcript_model"] = None, "missing", None
    if there(p):
        t = load_json(p)
        if (isinstance(t, dict) and str(t.get("video_id")) == vid and isinstance(t.get("text"), str)
                and isinstance(t.get("segments"), list)):
            text = t["text"].strip()
            out["transcript"] = {
                "language": t.get("language") if text else None, "text": text,
                "segments": [{"start": s.get("start"), "end": s.get("end"), "text": s.get("text", "")}
                             for s in t["segments"] if isinstance(s, dict)]}
            out["transcript_status"] = ("speech" if text else
                                        "no_audio" if t.get("note") == "no audio track" else "no_speech")
            out["transcript_model"] = t.get("model")
        else:
            out["transcript_status"] = "invalid"
            reject("transcript", "invalid_transcript")

    # visual detections: v1 and, when the new detector has written it, v2. Only `confirmed` counts.
    confirmed, counts, scanned = [], collections.Counter(), []
    for version, folder in (("v2", "detections_v2"), ("v1", "detections")):
        p = ROOT / folder / rel
        if not there(p):
            continue
        doc = load_json(p)
        if not (isinstance(doc, dict) and str(doc.get("video_id")) == vid
                and isinstance(doc.get("detections"), list)):
            reject("detections", "invalid_detections", folder)
            continue
        scanned.append(version)
        for x in doc["detections"]:
            if not isinstance(x, dict):
                continue
            counts[x.get("status", "candidate")] += 1
            if x.get("status") == "confirmed" and x.get("category"):
                confirmed.append({"category": x["category"], "label": x.get("label"),
                                  "description": x.get("description"), "start": x.get("start"),
                                  "frame": x.get("frame"), "text": x.get("text")})
    seen, uniq = set(), []
    for x in sorted(confirmed, key=lambda x: (x["start"] if x["start"] is not None else 1e12, x["category"])):
        k = (x["category"], round(x["start"]) if isinstance(x["start"], (int, float)) else None)
        if k not in seen:          # the same finding reported by both detector versions
            seen.add(k)
            uniq.append(x)
    out["detections"] = uniq
    out["detections_scanned"] = scanned
    out["detections_counts"] = {k: counts.get(k, 0) for k in ("candidate", "confirmed", "rejected")}

    # frames on disk for this clip (file names only)
    frames = []
    for folder in ("frames", "frames_v2"):
        fd = ROOT / folder / platform / handle / vid
        if fd.is_dir():
            frames += [f"{folder}/{platform}/{handle}/{vid}/{n}" for n in sorted(os.listdir(fd))
                       if n.lower().endswith((".jpg", ".jpeg", ".png", ".webp")) and (CUTOFF is None or there(fd / n))]
    out["frame_files"] = frames

    # comments: first page kept by tools/stats, no usernames
    p = ROOT / "comments" / rel
    out["top_comments"], out["comments_status"], out["comments_total"] = [], "missing", None
    if there(p):
        c = load_json(p)
        if isinstance(c, dict) and str(c.get("video_id")) == vid and isinstance(c.get("comments"), list):
            rows = [{"text": x.get("text") or "", "likes": x.get("likes") or 0}
                    for x in c["comments"] if isinstance(x, dict)]
            out["top_comments"] = [x for x in rows if x["text"].strip()]
            out["comments_status"] = "found" if rows else "empty"
            out["comments_total"] = c.get("total")
        else:
            out["comments_status"] = "invalid"
            reject("comments", "invalid_comments")

    # the per-clip dossier extraction (tools/process), when it has run for this clip
    p = ROOT / "dossier_diffs" / rel
    out["diff"], out["diff_mtime"] = None, None
    if there(p):
        try:
            out["diff_mtime"] = iso(int(p.stat().st_mtime))
            out["diff"] = load_json(p) or {"_invalid_json": True}
        except OSError:
            pass                       # replaced while we were reading; the next run picks it up
    # clip cards (tools/process): no contract in doc/02, so they are not loaded into any table;
    # their themes and brands are used only as signals when choosing clips for a person to review
    out["card"] = None
    p = ROOT / "clip_cards" / rel
    if there(p):
        card = load_json(p)
        if isinstance(card, dict) and str(card.get("video_id")) == vid:
            out["card"] = {"themes": [{k: t.get(k) for k in ("theme", "quote", "evidence_type")}
                                      for t in card.get("themes") or [] if isinstance(t, dict) and t.get("theme")],
                           "brands": [{k: x.get(k) for k in ("name", "marked_ad", "quote", "evidence_type")}
                                      for x in card.get("brands") or [] if isinstance(x, dict) and x.get("name")]}
    out["has_clip_card"] = out["card"] is not None
    return out


def list_meta() -> list[tuple[str, str, str]]:
    keys = []
    base = ROOT / "meta"
    for platform in sorted(os.listdir(base)) if base.is_dir() else []:
        for handle in sorted(os.listdir(base / platform)):
            d = base / platform / handle
            if not d.is_dir():
                continue
            for name in sorted(os.listdir(d)):
                if name.endswith(".json") and not name.startswith("_"):
                    keys.append((platform, handle, name[:-5]))
    return keys


def read_seeds() -> list[dict]:
    """doc/seeds-draft.csv: the account list in a stable order, with aliases confirmed by a person."""
    for p in (HERE.parent.parent / "doc" / "seeds-draft.csv", HERE / "seeds-draft.csv"):
        if p.exists():
            with open(p, encoding="utf-8", newline="") as f:
                return [{"platform": r["platform"].strip(), "handle": r["handle"].strip().lower(),
                         "aliases": [a.strip() for a in (r.get("aliases") or "").split(";") if a.strip()]}
                        for r in csv.DictReader(f) if r.get("handle")]
    return []


def read_stats() -> dict:
    """The stats database, keyed by video id and (platform, handle). Read-only."""
    s = {}
    s["influencers"] = q(STATS_DB, "select platform, handle, display_name, bio, verified, followers from influencers order by handle")
    s["videos"] = q(STATS_DB, """
        select v.id, i.platform, i.handle, v.posted_at, v.duration_s, v.caption, v.metrics, v.comments_total,
               v.comments_fetched_at, v.last_seen_at, v.missing_since, v.deleted_at
        from videos v join influencers i on i.id = v.influencer_id order by v.id""")
    s["video_snapshots"] = q(STATS_DB, "select video_id, taken_at, views, likes, comments, shares, saves from video_snapshots order by video_id, taken_at")
    s["influencer_snapshots"] = q(STATS_DB, """
        select i.platform, i.handle, s.taken_at, s.followers, s.following, s.total_likes, s.video_count
        from influencer_snapshots s join influencers i on i.id = s.influencer_id order by i.handle, s.taken_at""")
    s["interactions"] = q(STATS_DB, """
        select x.video_id, a.platform, a.handle as src, b.handle as dst, x.type, x.source, x.match_method, x.ts, x.evidence_text
        from interactions x join influencers a on a.id = x.src_id join influencers b on b.id = x.dst_id
        order by x.ts, x.video_id, a.handle, b.handle, x.type""")
    s["candidates"] = q(STATS_DB, """
        select c.video_id, a.handle as src, b.handle as dst, c.found_in, c.match_method, c.relation, c.evidence, c.classified_by
        from interaction_candidates c join influencers a on a.id = c.src_id join influencers b on b.id = c.dst_id
        order by c.video_id, a.handle, b.handle""")
    s["snowball"] = q(STATS_DB, "select handle, tagged_by_accounts, posts, tagged_by from snowball_report order by tagged_by_accounts desc, posts desc, handle")
    for rows, cols in ((s["videos"], ("posted_at", "comments_fetched_at", "last_seen_at", "missing_since", "deleted_at")),
                       (s["video_snapshots"], ("taken_at",)), (s["influencer_snapshots"], ("taken_at",)),
                       (s["interactions"], ("ts",))):
        for r in rows:
            for c in cols:
                r[c] = iso_z(r[c])
    return s


# ------------------------------------------------------------- packages and video rows

def pick_frames(clip: dict) -> list[str]:
    """doc/02, VideoPackage rule 5: frames of confirmed detections first, then evenly spaced."""
    frames = list(dict.fromkeys(d["frame"] for d in clip["detections"] if d.get("frame")))[:MAX_FRAMES]
    rest = [f for f in clip["frame_files"] if f not in frames]
    free = MAX_FRAMES - len(frames)
    if free > 0 and rest:
        if len(rest) <= free:
            frames += rest
        else:
            frames += [rest[round(i * (len(rest) - 1) / (free - 1))] if free > 1 else rest[len(rest) // 2]
                       for i in range(free)]
    return list(dict.fromkeys(frames))


def build_package(clip: dict, latest: dict | None, handle_of_video: dict) -> tuple[dict, dict]:
    """The VideoPackage of doc/02 and the fields the contract has no place for."""
    det = clip["details"]
    if det:      # real handles from the video page; replies to private commenters are left out
        mentions = list(dict.fromkeys(x["handle"] for x in det["mentions"] if x["kind"] == "mention"))
    else:        # rule 1 fallback: the text after @ in the description (a display name)
        mentions = list(dict.fromkeys(clip["caption_mentions"]))
    sound = (det or {}).get("sound") or {}
    title = clip["track"] or sound.get("title")
    author = clip["artist"] or sound.get("author")
    duet = (det or {}).get("duet_of") or None
    duet_handle = None
    if duet:
        duet_handle = duet.get("handle") or handle_of_video.get(str(duet.get("video_id")))
    if latest and all(isinstance(latest.get(k), int) for k in METRIC_KEYS):
        metrics, source, taken = {k: latest[k] for k in METRIC_KEYS}, "stats", latest["taken_at"]
    else:
        metrics, source, taken = dict(clip["meta_metrics"]), "meta", clip["meta_fetched_at"]
    pkg = {
        "video_id": clip["video_id"],
        "platform": clip["platform"],
        "influencer_handle": clip["handle"],
        "url": clip["url"],
        "posted_at": clip["posted_at"],
        "caption": clip["caption"],
        "hashtags": clip["hashtags"],
        "mentions": mentions,
        "collab_handles": [],
        "duet_of": duet_handle,
        "stitch_of": None,
        "sound": {"id": sound.get("id") or None, "title": title, "author": author,
                  "key": f"{norm(title or '')}|{norm(author or '')}" if (title or author) else None},
        "metrics": metrics,
        "transcript": clip["transcript"],
        "detections": [{"category": d["category"], "label": d["label"], "description": d["description"],
                        "start": d["start"], "frame": d["frame"]} for d in clip["detections"]],
        "frames": pick_frames(clip),
        "top_comments": clip["top_comments"],
    }
    extra = {
        "video_id": clip["video_id"], "platform": clip["platform"], "handle": clip["handle"],
        "duration_s": clip["duration"], "is_photo_post": clip["is_photo_post"],
        "metrics_source": source, "metrics_taken_at": taken,
        "transcript_status": clip["transcript_status"], "transcript_model": clip["transcript_model"],
        "transcript_language": (clip["transcript"] or {}).get("language"),
        "detections_scanned": clip["detections_scanned"], "detections_counts": clip["detections_counts"],
        "comments_status": clip["comments_status"], "comments_total": clip["comments_total"],
        "details_status": clip["details_status"],
        "ad": (det or {}).get("ad"), "sticker_texts": (det or {}).get("sticker_texts") or [],
        "location": (det or {}).get("location"),
        "sound_original": sound.get("original"), "sound_author": author,
        "duet_of_video_id": str(duet["video_id"]) if duet and duet.get("video_id") else None,
        "reply_mentions": sum(1 for x in (det or {}).get("mentions", []) if x["kind"] == "reply"),
        "has_dossier_diff": clip["diff"] is not None, "has_clip_card": clip["has_clip_card"],
        "clip_card_signals": clip["card"],
    }
    return pkg, extra


def package_bytes(pkg: dict) -> bytes:
    return (json.dumps(pkg, ensure_ascii=False, indent=1) + "\n").encode("utf-8")


# ---------------------------------------------------------------- computed criteria

def linear_slope(ys: list[float]) -> float | None:
    n = len(ys)
    if n < MIN_CLIPS:
        return None
    mx, my = (n - 1) / 2, sum(ys) / n
    den = sum((i - mx) ** 2 for i in range(n))
    return sum((i - mx) * (y - my) for i, y in enumerate(ys)) / den


def robust_z(xs: list[float]) -> list[float]:
    """0.6745 (x - median) / MAD; zeros when the spread is zero."""
    med = statistics.median(xs)
    mad = statistics.median(abs(x - med) for x in xs)
    return [0.6745 * (x - med) / mad if mad else 0.0 for x in xs]


def percentile(value, all_values) -> float | None:
    """Share of the other accounts below this one (the formula the site mocks use)."""
    vals = [v for v in all_values if v is not None]
    if value is None or not vals:
        return None
    return round(sum(1 for v in vals if v < value) / max(1, len(vals) - 1), 2)


def evidence_of(v: dict) -> dict:
    m = v["metrics"]
    quote = (f"{fmt_int(m['views'])} vizionări, {fmt_int(m['likes'])} like-uri, "
             f"{fmt_int(m['comments'])} comentarii, {fmt_int(m['shares'])} distribuiri")
    return {"video_id": v["id"], "item": None, "quote": quote, "evidence_type": None, "posted_at": v["posted_at"]}


def growth_from_history(points: list[dict], keys: tuple) -> dict:
    """First against last measurement; a rate only when they are at least an hour apart (doc/03)."""
    pts = [p for p in points if p.get("taken_at")]
    if len(pts) < 2:
        return {"computed": False, "points": len(pts), "reason": "o singură măsurare" if pts else "nicio măsurare"}
    a, b = pts[0], pts[-1]
    hours = (parse_ts(b["taken_at"]) - parse_ts(a["taken_at"])).total_seconds() / 3600
    if hours < MIN_GROWTH_HOURS:
        return {"computed": False, "points": len(pts), "span_hours": rnd(hours, 2),
                "reason": f"măsurări la mai puțin de {MIN_GROWTH_HOURS:g} oră distanță"}
    res = {"computed": True, "points": len(pts), "span_hours": rnd(hours, 2),
           "first_at": a["taken_at"], "last_at": b["taken_at"]}
    for k in keys:
        if a.get(k) is not None and b.get(k) is not None:
            res[k] = {"first": a[k], "last": b[k], "delta": b[k] - a[k],
                      "per_day": rnd((b[k] - a[k]) / (hours / 24), 2)}
    return res


def compute_criteria(accounts: list[dict], videos_by_handle: dict, stats: dict, as_of: str) -> tuple[list[dict], dict]:
    """The four `computed` criteria of doc/04, per influencer, by the formulas of doc/05."""
    now = parse_ts(as_of)
    deleted = {v["id"] for v in stats["videos"] if v["deleted_at"]}
    snaps_by_video = collections.defaultdict(list)
    for s in stats["video_snapshots"]:
        snaps_by_video[s["video_id"]].append(s)
    prof = collections.defaultdict(list)
    for s in stats["influencer_snapshots"]:
        prof[(s["platform"], s["handle"])].append(s)

    raw = {}
    for acc in accounts:
        key = (acc["platform"], acc["handle"])
        vids = sorted((v for v in videos_by_handle.get(key, []) if v["id"] not in deleted),
                      key=lambda v: (v["posted_at"], v["id"]))
        last = vids[-LAST_N:]
        m = {"last": last, "all": vids}
        views = [v["metrics"]["views"] for v in last]
        ers, lpv, cpl, cpv = [], [], [], []
        for v in last:
            x = v["metrics"]
            if x["views"] > 0:
                ers.append((x["likes"] + x["comments"] + x["shares"]) / x["views"])
                lpv.append(x["likes"] / x["views"])
                cpv.append(x["comments"] / x["views"])
            if x["likes"] > 0:
                cpl.append(x["comments"] / x["likes"])
        m["median_views"], m["er"] = median(views), median(ers)
        # how old the clips behind the figures are: counts of a clip posted hours ago still move
        m["age_h"] = median([(now - parse_ts(v["posted_at"])).total_seconds() / 3600 for v in last])
        m["lpv"], m["cpl"], m["cpv"] = median(lpv), median(cpl), median(cpv)
        # doc/05: slope of the linear regression on log(views), last 20 clips in date order
        logs = [math.log(v["metrics"]["views"]) for v in last if v["metrics"]["views"] > 0]
        m["slope"], m["slope_points"] = linear_slope(logs), len(logs)
        # doc/05: clips per week over the last 8 weeks, coefficient of variation of the gaps
        start = now - dt.timedelta(weeks=FREQ_WEEKS)
        window = [v for v in sorted(videos_by_handle.get(key, []), key=lambda v: (v["posted_at"], v["id"]))
                  if start <= parse_ts(v["posted_at"]) <= now]
        m["window"], m["ppw"] = window, len(window) / FREQ_WEEKS
        gaps = [(parse_ts(b["posted_at"]) - parse_ts(a["posted_at"])).total_seconds() / 3600
                for a, b in zip(window, window[1:])]
        m["gap_cv"] = (statistics.pstdev(gaps) / statistics.mean(gaps)
                       if len(gaps) >= 2 and statistics.mean(gaps) > 0 else None)
        m["gap_median_h"] = median(gaps)
        # view spikes with no matching rise in comments, inside the last 20 clips
        spikes = []
        if len(last) >= MIN_CLIPS_FOR_Z and m["cpv"]:
            z = robust_z([math.log10(v["metrics"]["views"] + 1) for v in last])
            for v, zi in zip(last, z):
                x = v["metrics"]
                if zi >= OUTLIER_Z and x["views"] > 0 and x["comments"] / x["views"] < 0.5 * m["cpv"]:
                    spikes.append(v["id"])
        m["spikes"] = spikes
        # growth from the measurement history
        m["followers_growth"] = growth_from_history(prof.get(key, []), ("followers", "total_likes", "video_count"))
        gained, clips_measured, spans = 0, 0, []
        for v in vids:
            g = growth_from_history(snaps_by_video.get(v["id"], []), ("views",))
            if g.get("computed") and "views" in g:
                gained += g["views"]["delta"]
                clips_measured += 1
                spans.append(g["span_hours"])
        m["views_growth"] = ({"computed": True, "clips": clips_measured, "views_gained": gained,
                              "median_span_hours": rnd(median(spans), 2),
                              "max_points_per_clip": max(len(snaps_by_video.get(v["id"], [])) for v in vids)}
                             if clips_measured else
                             {"computed": False, "clips": 0,
                              "reason": f"niciun clip cu măsurări la cel puțin {MIN_GROWTH_HOURS:g} oră distanță"})
        raw[key] = m

    ok = {k: m for k, m in raw.items()
          if len(m["last"]) >= MIN_CLIPS and m["er"] is not None and m["slope"] is not None}
    # the typical likes/views and comments/likes of the set, on a log scale (ratios are skewed)
    typical = {}
    for name in ("lpv", "cpl"):
        logs = [math.log(m[name]) for m in ok.values() if m[name]]
        med = statistics.median(logs) if logs else None
        mad = statistics.median(abs(x - med) for x in logs) if logs else None
        typical[name] = (med, mad)

    def dev(m, name):
        med, mad = typical[name]
        if not m[name] or med is None or not mad:
            return None
        return abs(0.6745 * (math.log(m[name]) - med) / mad)

    for m in ok.values():
        z1, z2 = dev(m, "lpv"), dev(m, "cpl")
        share = len(m["spikes"]) / len(m["last"])
        parts = [min(1.0, z / (2 * OUTLIER_Z)) for z in (z1, z2) if z is not None] + [min(1.0, share * 5)]
        m["z_lpv"], m["z_cpl"], m["anomaly"] = z1, z2, max(parts)

    n_ok = len(ok)
    rows, metrics = [], {}
    for acc in accounts:
        key = (acc["platform"], acc["handle"])
        m = raw[key]
        base = {"platform": key[0], "handle": key[1], "updated_at": as_of}
        if key not in ok:
            for cid in ("performanta", "crestere", "frecventa_postari", "autenticitate"):
                rows.append({**base, "criterion_id": cid, "status": "fara_informatii", "summary": None,
                             "value": None, "confidence": 0, "evidence": []})
            metrics[key] = {"clips_used": len(m["last"]), "median_views": None, "engagement_rate": None,
                            "growth": None, "posts_per_week": None, "anomaly_score": None,
                            "followers_growth": m["followers_growth"], "views_growth": m["views_growth"]}
            continue
        n = len(m["last"])
        ev = [evidence_of(v) for v in reversed(m["last"])]
        conf = round(min(1.0, n / LAST_N), 4)
        fg, vg = m["followers_growth"], m["views_growth"]
        age = rnd(m["age_h"], 1)
        fresh = (f" Atenție: clipurile folosite au vechimea mediană de {ro(m['age_h'], 0)} ore, deci cifrele lor încă se mișcă."
                 if m["age_h"] < 72 else "")

        p_er = percentile(m["er"], [x["er"] for x in ok.values()])
        rows.append({**base, "criterion_id": "performanta", "status": "are_informatii",
                     "summary": (f"Mediana vizionărilor pe ultimele {n} clipuri: {fmt_int(m['median_views'])}. "
                                 f"Rata de engagement mediană: {fmt_pct(m['er'])} "
                                 f"(percentila {ro(p_er)} între {n_ok} conturi)." + fresh),
                     "value": {"value": rnd(m["er"], 5), "unit": "engagement_rate", "percentile": p_er,
                               "median_views": round(m["median_views"]),
                               "median_views_percentile": percentile(m["median_views"], [x["median_views"] for x in ok.values()]),
                               "clips_used": n, "clips_median_age_hours": age},
                     "confidence": conf, "evidence": ev})

        p_sl = percentile(m["slope"], [x["slope"] for x in ok.values()])
        if fg.get("computed") and "followers" in fg:
            f = fg["followers"]
            ftxt = (f" Followeri: {'+' if f['delta'] >= 0 else ''}{fmt_int(f['delta'])} în {ro(fg['span_hours'])} ore "
                    f"({fg['points']} măsurări).")
        else:
            ftxt = f" Creșterea followerilor nu se poate calcula încă: {fg.get('reason')} ({fg.get('points', 0)} măsurări)."
        rows.append({**base, "criterion_id": "crestere", "status": "are_informatii",
                     "summary": (f"Panta regresiei pe log(vizionări) pe ultimele {m['slope_points']} clipuri: "
                                 f"{ro(m['slope'], 4, True)} per clip. Clipurile foarte noi încă strâng vizionări, "
                                 f"deci panta e trasă în jos." + ftxt),
                     "value": {"value": rnd(m["slope"], 5), "unit": "panta_log_views", "percentile": p_sl,
                               "clips_used": m["slope_points"], "clips_median_age_hours": age,
                               "followers": fg, "views": vg},
                     "confidence": conf, "evidence": ev})

        p_f = percentile(m["ppw"], [x["ppw"] for x in ok.values()])
        w = m["window"]
        cvtxt = (f" Coeficientul de variație al intervalelor dintre postări: {ro(m['gap_cv'])}."
                 if m["gap_cv"] is not None else "")
        rows.append({**base, "criterion_id": "frecventa_postari",
                     "status": "are_informatii" if len(w) >= MIN_CLIPS else "fara_informatii",
                     "summary": (f"{fmt_int(len(w))} clipuri în ultimele {FREQ_WEEKS} săptămâni: "
                                 + f"{m['ppw']:.1f}".replace(".", ",") + " pe săptămână." + cvtxt)
                     if len(w) >= MIN_CLIPS else None,
                     "value": {"value": rnd(m["ppw"], 3), "unit": "clipuri_pe_saptamana", "percentile": p_f,
                               "clips_used": len(w), "weeks": FREQ_WEEKS,
                               "interval_cv": rnd(m["gap_cv"], 3), "interval_median_hours": rnd(m["gap_median_h"], 2)}
                     if len(w) >= MIN_CLIPS else None,
                     "confidence": round(min(1.0, len(w) / LAST_N), 4) if len(w) >= MIN_CLIPS else 0,
                     "evidence": [evidence_of(v) for v in reversed(w)] if len(w) >= MIN_CLIPS else []})

        p_a = percentile(m["anomaly"], [x["anomaly"] for x in ok.values()])
        tl, tc = typical["lpv"][0], typical["cpl"][0]
        rows.append({**base, "criterion_id": "autenticitate", "status": "are_informatii",
                     "summary": (f"Scor de anomalie {ro(m['anomaly'])} (0 = tipic pentru set). "
                                 f"Like-uri/vizionări: {fmt_pct(m['lpv']) if m['lpv'] else 'n/a'} "
                                 f"(tipic în set {fmt_pct(math.exp(tl)) if tl is not None else 'n/a'}); "
                                 f"comentarii/like-uri: {fmt_pct(m['cpl']) if m['cpl'] else 'n/a'} "
                                 f"(tipic {fmt_pct(math.exp(tc)) if tc is not None else 'n/a'}); "
                                 f"{len(m['spikes'])} vârfuri izolate de vizionări din {n} clipuri. "
                                 f"Este un semnal de verificat, nu o acuzație." + fresh),
                     "value": {"value": rnd(m["anomaly"], 4), "unit": "scor_anomalie", "percentile": p_a,
                               "clips_used": n, "clips_median_age_hours": age,
                               "components": {
                                   "likes_per_view": {"median": rnd(m["lpv"], 5), "set_median": rnd(math.exp(tl), 5) if tl is not None else None, "robust_z": rnd(m["z_lpv"], 3)},
                                   "comments_per_like": {"median": rnd(m["cpl"], 5), "set_median": rnd(math.exp(tc), 5) if tc is not None else None, "robust_z": rnd(m["z_cpl"], 3)},
                                   "view_spikes": {"clips": len(m["spikes"]), "of": n, "video_ids": m["spikes"]}}},
                     "confidence": conf, "evidence": ev})
        metrics[key] = {"clips_used": n, "median_views": round(m["median_views"]), "engagement_rate": rnd(m["er"], 5),
                        "growth": rnd(m["slope"], 5), "posts_per_week": rnd(m["ppw"], 3),
                        "anomaly_score": rnd(m["anomaly"], 4), "clips_median_age_hours": age,
                        "followers_growth": fg, "views_growth": vg}
    return rows, metrics


# ------------------------------------------------- dossier diffs (when tools/process has run)

def merge_diffs(clips: list[dict], as_of: str) -> tuple[list[dict], dict, list[dict]]:
    """doc/05, "Update per clip": evidence from each valid DossierDiff, value computed from evidence.

    Returns the dossier rows for `llm` criteria, {video_id: processed_at} and the rejects.
    `summary` of a list criterion is written by an LLM call (doc/05, step 7): left null here.
    """
    now = parse_ts(as_of)
    acc = {}                                  # (platform, handle, criterion) -> state
    processed, rejects = {}, []
    for clip in sorted(clips, key=lambda c: (c["platform"], c["handle"], c["posted_at"], c["video_id"])):
        d = clip["diff"]
        if d is None:
            continue
        vid, problems = clip["video_id"], []
        if not isinstance(d, dict) or d.get("_invalid_json") or not isinstance(d.get("updates"), list):
            problems.append({"reason": "invalid_diff", "field": "updates"})
        elif str(d.get("video_id")) != vid:
            problems.append({"reason": "video_id_mismatch", "field": "video_id"})
        else:
            stamp = iso_z(d["processed_at"]) if isinstance(d.get("processed_at"), str) else clip["diff_mtime"]
            processed[vid] = stamp
            for i, u in enumerate(d["updates"]):
                c = CRIT.get(u.get("criterion_id")) if isinstance(u, dict) else None
                quote = u.get("quote") if isinstance(u, dict) else None
                if not c:
                    problems.append({"reason": "unknown_criterion", "field": f"updates[{i}].criterion_id"})
                elif c["source"] == "computed":
                    problems.append({"reason": "computed_criterion", "field": f"updates[{i}].criterion_id"})
                elif not isinstance(quote, str) or not quote.strip():
                    problems.append({"reason": "missing_quote", "field": f"updates[{i}].quote"})
                elif u.get("evidence_type") not in CERTAINTY:
                    problems.append({"reason": "invalid_evidence_type", "field": f"updates[{i}].evidence_type"})
                elif c["type"] == "list" and not (isinstance(u.get("item"), str) and u["item"].strip()):
                    problems.append({"reason": "missing_item", "field": f"updates[{i}].item"})
                else:
                    item = u["item"].strip() if c["type"] == "list" else None
                    st = acc.setdefault((clip["platform"], clip["handle"], c["id"]),
                                        {"evidence": {}, "summaries": [], "stamps": []})
                    if (vid, item) not in st["evidence"]:        # unique on (video_id, item)
                        st["evidence"][(vid, item)] = {"video_id": vid, "item": item, "quote": quote.strip(),
                                                       "evidence_type": u["evidence_type"],
                                                       "posted_at": clip["posted_at"]}
                        if isinstance(u.get("summary"), str) and u["summary"].strip():
                            st["summaries"].append((clip["posted_at"], vid, u["summary"].strip()))
                        st["stamps"].append(stamp)
        if problems:
            rejects.append({"video_id": vid, "stage": "dossier", "reason": problems[0]["reason"],
                            "detail": {"field": problems[0]["field"], "rejected_updates": len(problems),
                                       "reasons": sorted({p["reason"] for p in problems})}})
    rows = []
    for (platform, handle, cid), st in sorted(acc.items()):
        ev = sorted(st["evidence"].values(), key=lambda e: (e["posted_at"], e["video_id"], e["item"] or ""))
        keep = 1.0
        for e in ev:
            age = max(0.0, (now - parse_ts(e["posted_at"])).total_seconds() / 86400)
            keep *= 1 - CERTAINTY[e["evidence_type"]] * 0.5 ** (age / HALF_LIFE_EVIDENCE_DAYS)
        latest = max(st["summaries"])[2] if st["summaries"] else None
        if CRIT[cid]["type"] == "list":
            counts = collections.Counter()
            for e in ev:
                counts[e["item"]] += 1
            value = {"items": [{"name": k, "count": n} for k, n in sorted(counts.items(), key=lambda x: (-x[1], x[0]))]}
            # doc/05 step 7 has an LLM write this sentence from `value`; until that runs, the same
            # facts are listed by code, so the entry is not shown blank
            shown = value["items"][:12]
            summary = ("; ".join(f"{i['name']} ({i['count']} {'clip' if i['count'] == 1 else 'clipuri'})" for i in shown)
                       + (f"; și încă {len(value['items']) - 12}" if len(value["items"]) > 12 else "") + ".")
        else:
            value, summary = {"text": latest}, latest
        rows.append({"platform": platform, "handle": handle, "criterion_id": cid, "status": "are_informatii",
                     "summary": summary, "value": value, "confidence": round(1 - keep, 4), "evidence": ev,
                     "updated_at": max(s for s in st["stamps"] if s) if any(st["stamps"]) else as_of})
    return rows, processed, rejects


# -------------------------------------------------------- interactions from sound ids

def shared_sound_rows(packages: dict, extras: dict) -> list[dict]:
    """plan-graf, "shared_sound: același sound_id folosit de amândoi". Affinity only, never proximity."""
    by_sound = collections.defaultdict(list)
    for vid, p in packages.items():
        if p["sound"]["id"]:
            by_sound[p["sound"]["id"]].append(p)
    rows = []
    for sid, ps in by_sound.items():
        handles = {p["influencer_handle"] for p in ps}
        if len(handles) < 2:
            continue
        for p in ps:
            for other in sorted(handles - {p["influencer_handle"]}):
                theirs = sorted((o for o in ps if o["influencer_handle"] == other), key=lambda o: o["posted_at"])
                rows.append({"video_id": p["video_id"], "platform": p["platform"], "src": p["influencer_handle"],
                             "dst": other, "type": "shared_sound", "source": "metadata", "match_method": "handle",
                             "ts": p["posted_at"],
                             "evidence_text": (f"sunet comun (id {sid}): „{p['sound']['title'] or ''}” – "
                                               f"{p['sound']['author'] or ''}; folosit și de @{other} în "
                                               f"{len(theirs)} clip(uri), ultimul la {theirs[-1]['posted_at'][:10]}")})
    return sorted(rows, key=lambda r: (r["ts"], r["video_id"], r["src"], r["dst"]))


# ------------------------------------------------------------------ loading the database

def copy_block(table: str, rows) -> str:
    """One jsonb document per line, through COPY in csv mode with control characters as quote
    and delimiter, so that no escaping touches the JSON."""
    lines = []
    for r in rows:
        s = dumps(r).replace("\\u0000", "")
        lines.append(s)
    body = "\n".join(lines)
    return (f"CREATE TEMP TABLE {table} (d jsonb) ON COMMIT DROP;\n"
            f"COPY {table} FROM STDIN WITH (FORMAT csv, QUOTE E'\\x01', DELIMITER E'\\x02');\n"
            + (body + "\n" if body else "") + "\\.\n")


def load_sql(data: dict, as_of: str) -> str:
    b = io.StringIO()
    b.write("BEGIN;\nSET LOCAL TIME ZONE 'UTC';\n")
    for name in ("influencers", "videos", "criteria", "snapshots", "interactions", "dossier", "rejects",
                 "inf_extras", "video_extras", "video_snaps"):
        b.write(copy_block(f"stg_{name}", data[name]))
    b.write(f"""
-- influencers: by (platform, handle). in_roster is the users' choice and is never touched here;
-- is_analyzed only ever goes from false to true, when the account has a processed clip.
INSERT INTO influencers (handle, platform, display_name, followers, aliases)
SELECT d->>'handle', d->>'platform', d->>'display_name', (d->>'followers')::bigint,
       ARRAY(SELECT jsonb_array_elements_text(d->'aliases'))
FROM stg_influencers s
WHERE NOT EXISTS (SELECT 1 FROM influencers i WHERE i.platform = s.d->>'platform' AND i.handle = s.d->>'handle')
ORDER BY (d->>'ord')::int;
UPDATE influencers i
   SET display_name = s.d->>'display_name', followers = (s.d->>'followers')::bigint,
       aliases = CASE WHEN jsonb_array_length(s.d->'aliases') > 0
                      THEN ARRAY(SELECT jsonb_array_elements_text(s.d->'aliases')) ELSE i.aliases END
  FROM stg_influencers s
 WHERE i.platform = s.d->>'platform' AND i.handle = s.d->>'handle'
   AND ((i.display_name, i.followers) IS DISTINCT FROM (s.d->>'display_name', (s.d->>'followers')::bigint)
        OR (jsonb_array_length(s.d->'aliases') > 0
            AND i.aliases IS DISTINCT FROM ARRAY(SELECT jsonb_array_elements_text(s.d->'aliases'))));

-- videos: by id. processed_at is set only from a dossier diff and never cleared (doc/03, 4.3).
INSERT INTO videos
SELECT r.* FROM stg_videos s
JOIN influencers i ON i.platform = s.d->>'platform' AND i.handle = s.d->>'handle'
CROSS JOIN LATERAL jsonb_populate_record(NULL::videos, s.d || jsonb_build_object('influencer_id', i.id)) r
ON CONFLICT (id) DO UPDATE SET
  influencer_id = EXCLUDED.influencer_id, platform = EXCLUDED.platform, url = EXCLUDED.url,
  posted_at = EXCLUDED.posted_at, caption = EXCLUDED.caption, hashtags = EXCLUDED.hashtags,
  mentions = EXCLUDED.mentions, sound_id = EXCLUDED.sound_id, sound_title = EXCLUDED.sound_title,
  sound_key = EXCLUDED.sound_key, collab_handles = EXCLUDED.collab_handles, duet_of = EXCLUDED.duet_of,
  stitch_of = EXCLUDED.stitch_of, metrics = EXCLUDED.metrics, transcript = EXCLUDED.transcript,
  top_comments = EXCLUDED.top_comments,
  processed_at = COALESCE(videos.processed_at, EXCLUDED.processed_at)
WHERE (videos.influencer_id, videos.platform, videos.url, videos.posted_at, videos.caption, videos.hashtags,
       videos.mentions, videos.sound_id, videos.sound_title, videos.sound_key, videos.collab_handles,
       videos.duet_of, videos.stitch_of, videos.metrics, videos.transcript, videos.top_comments)
      IS DISTINCT FROM
      (EXCLUDED.influencer_id, EXCLUDED.platform, EXCLUDED.url, EXCLUDED.posted_at, EXCLUDED.caption,
       EXCLUDED.hashtags, EXCLUDED.mentions, EXCLUDED.sound_id, EXCLUDED.sound_title, EXCLUDED.sound_key,
       EXCLUDED.collab_handles, EXCLUDED.duet_of, EXCLUDED.stitch_of, EXCLUDED.metrics, EXCLUDED.transcript,
       EXCLUDED.top_comments)
   OR (videos.processed_at IS NULL AND EXCLUDED.processed_at IS NOT NULL);
UPDATE influencers i SET is_analyzed = true
 WHERE NOT is_analyzed AND EXISTS (SELECT 1 FROM videos v WHERE v.influencer_id = i.id AND v.processed_at IS NOT NULL);

-- criteria: inserted once; later edits from the UI (updateCriterion) are kept.
INSERT INTO criteria SELECT r.* FROM stg_criteria s CROSS JOIN LATERAL jsonb_populate_record(NULL::criteria, s.d) r
ON CONFLICT (id) DO NOTHING;

-- profile history; run_id stays null (the stats scraper has no monitoring_runs).
INSERT INTO influencer_snapshots (influencer_id, taken_at, followers, total_likes, video_count)
SELECT i.id, (d->>'taken_at')::timestamptz, (d->>'followers')::bigint, (d->>'total_likes')::bigint, (d->>'video_count')::int
FROM stg_snapshots s JOIN influencers i ON i.platform = s.d->>'platform' AND i.handle = s.d->>'handle'
ON CONFLICT (influencer_id, taken_at) DO NOTHING;

-- interactions: remapped by handle. Rows this tool loaded earlier and the source no longer has are
-- removed (a mention reclassified as a conflict must not keep its edge); rows written by anything
-- else are left alone.
CREATE TEMP TABLE stg_x ON COMMIT DROP AS
SELECT s.d->>'video_id' AS video_id, a.id AS src_id, b.id AS dst_id, s.d->>'type' AS type, s.d->>'source' AS source,
       s.d->>'match_method' AS match_method, (s.d->>'ts')::timestamptz AS ts, s.d->>'evidence_text' AS evidence_text
FROM stg_interactions s
JOIN influencers a ON a.platform = s.d->>'platform' AND a.handle = s.d->>'src'
JOIN influencers b ON b.platform = s.d->>'platform' AND b.handle = s.d->>'dst'
JOIN videos v ON v.id = s.d->>'video_id';
DELETE FROM interactions x USING appdata.loaded_interactions l
 WHERE (x.video_id, x.src_id, x.dst_id, x.type) = (l.video_id, l.src_id, l.dst_id, l.type)
   AND NOT EXISTS (SELECT 1 FROM stg_x n WHERE (n.video_id, n.src_id, n.dst_id, n.type) = (l.video_id, l.src_id, l.dst_id, l.type));
-- one proximity per (clip, src, dst): the stronger type wins, co_appearance > duet_stitch > mention
UPDATE interactions x SET type = n.type, source = n.source, match_method = n.match_method, ts = n.ts, evidence_text = n.evidence_text
  FROM stg_x n
 WHERE (x.video_id, x.src_id, x.dst_id) = (n.video_id, n.src_id, n.dst_id)
   AND x.type IN ('co_appearance', 'duet_stitch', 'mention') AND n.type IN ('co_appearance', 'duet_stitch', 'mention')
   AND (CASE n.type WHEN 'co_appearance' THEN 3 WHEN 'duet_stitch' THEN 2 ELSE 1 END
        > CASE x.type WHEN 'co_appearance' THEN 3 WHEN 'duet_stitch' THEN 2 ELSE 1 END
        OR (x.type = n.type AND (x.source, x.match_method, x.ts, x.evidence_text)
                                IS DISTINCT FROM (n.source, n.match_method, n.ts, n.evidence_text)));
UPDATE interactions x SET source = n.source, match_method = n.match_method, ts = n.ts, evidence_text = n.evidence_text
  FROM stg_x n
 WHERE (x.video_id, x.src_id, x.dst_id, x.type) = (n.video_id, n.src_id, n.dst_id, n.type)
   AND x.type IN ('shared_sound', 'shared_brand')
   AND (x.source, x.match_method, x.ts, x.evidence_text) IS DISTINCT FROM (n.source, n.match_method, n.ts, n.evidence_text);
INSERT INTO interactions (video_id, src_id, dst_id, type, source, match_method, ts, evidence_text)
SELECT n.video_id, n.src_id, n.dst_id, n.type, n.source, n.match_method, n.ts, n.evidence_text
FROM stg_x n
WHERE NOT EXISTS (SELECT 1 FROM interactions x WHERE (x.video_id, x.src_id, x.dst_id) = (n.video_id, n.src_id, n.dst_id)
                  AND (x.type = n.type OR (x.type IN ('co_appearance', 'duet_stitch', 'mention')
                                           AND n.type IN ('co_appearance', 'duet_stitch', 'mention'))))
ORDER BY n.ts, n.video_id, n.src_id, n.dst_id, n.type;
TRUNCATE appdata.loaded_interactions;
INSERT INTO appdata.loaded_interactions SELECT video_id, src_id, dst_id, type FROM stg_x ORDER BY 1, 2, 3, 4;

-- edges: rebuilt from `interactions` (whoever wrote them). plan-graf, "Ponderea muchiilor":
-- w = 0.5^(days since the last positive interaction / {HALF_LIFE_EDGE_DAYS:g}), either direction; counts are display only.
TRUNCATE edges;
INSERT INTO edges (src_id, dst_id, weight, affinity, breakdown, updated_at)
SELECT a, b,
       CASE WHEN max(ts) FILTER (WHERE prox) IS NULL THEN 0 ELSE
         round(power(0.5, GREATEST(0, extract(epoch FROM ('{as_of}'::timestamptz - max(ts) FILTER (WHERE prox))) / 86400.0) / {HALF_LIFE_EDGE_DAYS})::numeric, 4) END::real,
       CASE WHEN max(ts) FILTER (WHERE NOT prox) IS NULL THEN 0 ELSE
         round(power(0.5, GREATEST(0, extract(epoch FROM ('{as_of}'::timestamptz - max(ts) FILTER (WHERE NOT prox))) / 86400.0) / {HALF_LIFE_EDGE_DAYS})::numeric, 4) END::real,
       jsonb_build_object(
         'co_appearance', count(DISTINCT video_id) FILTER (WHERE type = 'co_appearance'),
         'mention', count(DISTINCT video_id) FILTER (WHERE type = 'mention'),
         'duet_stitch', count(DISTINCT video_id) FILTER (WHERE type = 'duet_stitch'),
         'last_at', to_char(max(ts) FILTER (WHERE prox), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
       || CASE WHEN count(*) FILTER (WHERE NOT prox) > 0 THEN jsonb_build_object(
            'shared_sound', count(DISTINCT video_id) FILTER (WHERE type = 'shared_sound'),
            'shared_brand', count(DISTINCT video_id) FILTER (WHERE type = 'shared_brand'),
            'affinity_last_at', to_char(max(ts) FILTER (WHERE NOT prox), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
          ELSE '{{}}'::jsonb END,
       '{as_of}'::timestamptz
FROM (SELECT LEAST(src_id, dst_id) AS a, GREATEST(src_id, dst_id) AS b, type, ts, video_id,
             type IN ('co_appearance', 'duet_stitch', 'mention') AS prox
      FROM interactions WHERE src_id IS NOT NULL AND dst_id IS NOT NULL AND src_id <> dst_id) x
GROUP BY a, b ORDER BY a, b;

-- dossier entries: the four computed criteria always; `llm` criteria only from dossier diffs.
CREATE TEMP TABLE stg_d ON COMMIT DROP AS
SELECT i.id AS influencer_id, s.d->>'criterion_id' AS criterion_id, s.d->>'status' AS status, s.d->>'summary' AS summary,
       NULLIF(s.d->'value', 'null'::jsonb) AS value, (s.d->>'confidence')::real AS confidence, s.d->'evidence' AS evidence,
       (s.d->>'updated_at')::timestamptz AS updated_at
FROM stg_dossier s JOIN influencers i ON i.platform = s.d->>'platform' AND i.handle = s.d->>'handle';
DELETE FROM dossier_entries e USING appdata.loaded_dossier l
 WHERE (e.influencer_id, e.criterion_id) = (l.influencer_id, l.criterion_id)
   AND NOT EXISTS (SELECT 1 FROM stg_d n WHERE (n.influencer_id, n.criterion_id) = (l.influencer_id, l.criterion_id));
INSERT INTO dossier_entries (influencer_id, criterion_id, status, summary, value, confidence, evidence, updated_at)
SELECT influencer_id, criterion_id, status, summary, value, confidence, evidence, updated_at FROM stg_d
ON CONFLICT (influencer_id, criterion_id) DO UPDATE SET
  status = EXCLUDED.status, summary = EXCLUDED.summary, value = EXCLUDED.value, confidence = EXCLUDED.confidence,
  evidence = EXCLUDED.evidence, updated_at = EXCLUDED.updated_at
WHERE (dossier_entries.status, dossier_entries.summary, dossier_entries.value, dossier_entries.confidence, dossier_entries.evidence)
      IS DISTINCT FROM (EXCLUDED.status, EXCLUDED.summary, EXCLUDED.value, EXCLUDED.confidence, EXCLUDED.evidence);
TRUNCATE appdata.loaded_dossier;
INSERT INTO appdata.loaded_dossier SELECT influencer_id, criterion_id FROM stg_d ORDER BY 1, 2;

-- ingest_rejects (doc/03, 3): one row per (clip, stage); resolved when a later run finds it valid.
INSERT INTO ingest_rejects (video_id, stage, reason, detail, first_seen, last_seen)
SELECT d->>'video_id', d->>'stage', d->>'reason', d->'detail', '{as_of}', '{as_of}' FROM stg_rejects
ON CONFLICT (video_id, stage) DO UPDATE SET reason = EXCLUDED.reason, detail = EXCLUDED.detail,
  last_seen = EXCLUDED.last_seen, resolved_at = NULL
WHERE (ingest_rejects.reason, ingest_rejects.detail, ingest_rejects.last_seen, ingest_rejects.resolved_at)
      IS DISTINCT FROM (EXCLUDED.reason, EXCLUDED.detail, EXCLUDED.last_seen, NULL::timestamptz);
UPDATE ingest_rejects r SET resolved_at = '{as_of}'
 WHERE resolved_at IS NULL AND stage IN ('meta', 'transcript', 'detections', 'comments', 'package', 'load', 'dossier')
   AND NOT EXISTS (SELECT 1 FROM stg_rejects s WHERE s.d->>'video_id' = r.video_id AND s.d->>'stage' = r.stage);

-- what the application schema has no column for
-- (TRUNCATE, not DELETE: the same content then gives the same dump, row for row)
TRUNCATE appdata.influencer_extras;
INSERT INTO appdata.influencer_extras SELECT d->>'platform', d->>'handle', d FROM stg_inf_extras ORDER BY 1, 2;
TRUNCATE appdata.video_extras;
INSERT INTO appdata.video_extras SELECT d->>'video_id', d FROM stg_video_extras ORDER BY 1;
INSERT INTO appdata.video_snapshots
SELECT d->>'video_id', (d->>'taken_at')::timestamptz, (d->>'views')::bigint, (d->>'likes')::bigint,
       (d->>'comments')::bigint, (d->>'shares')::bigint, (d->>'saves')::bigint FROM stg_video_snaps
ON CONFLICT DO NOTHING;
COMMIT;
""")
    return b.getvalue()


def export_tables() -> dict:
    """One JSONL per table, read back from the database, so the files are what the database holds."""
    counts = {}
    for table, order in TABLES.items():
        out = psql(APP_DB, f"SELECT row_to_json(t) FROM (SELECT * FROM {table} ORDER BY {order}) t")
        write_bytes(OUT / "tables" / f"{table}.jsonl", out.encode("utf-8"))
        counts[table] = out.count("\n")
    return counts


def dump_db() -> str:
    """Plain SQL dump, gzip with a fixed header so the same database gives the same bytes."""
    cmd = ["pg_dump", "--no-owner", "--no-privileges", "-d", APP_DB]
    help_text = subprocess.run(["pg_dump", "--help"], capture_output=True, text=True).stdout
    if "--restrict-key" in help_text:           # otherwise each dump carries a random token
        cmd.insert(1, "--restrict-key=brandfitapp")
    r = subprocess.run(cmd, capture_output=True)
    if r.returncode != 0:
        raise RuntimeError(f"pg_dump failed: {r.stderr.decode().strip()[:500]}")
    buf = io.BytesIO()
    with gzip.GzipFile(filename="", mode="wb", fileobj=buf, mtime=0, compresslevel=6) as g:
        g.write(r.stdout)
    write_bytes(OUT / f"{APP_DB}.sql.gz", buf.getvalue())
    return hashlib.sha256(r.stdout).hexdigest()


# ------------------------------------------------------ validation set and demo material

def load_lexicons() -> dict:
    """Keyword lists of tools/dataset (word hits, not judgments); empty when the file is not there."""
    for p in (HERE.parent / "dataset" / "lexicons.txt",):
        if not p.exists():
            continue
        cats, cur = {}, None
        for line in p.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            if line.startswith("[") and line.endswith("]"):
                cur = cats.setdefault(line[1:-1].strip(), [])
            elif cur is not None:
                t = norm(line)
                cur.append(re.escape(t[:-1]) + r"[a-z0-9]*" if t.endswith("*") else re.escape(t))
        return {k: re.compile(r"(?<![a-z0-9])(?:" + "|".join(sorted(v, key=len, reverse=True)) + r")(?![a-z0-9])")
                for k, v in cats.items() if v}
    return {}


def snippet(text: str, start: int, end: int, pad: int = 60) -> str:
    a, b = max(0, start - pad), min(len(text), end + pad)
    return ("…" if a else "") + text[a:b].strip() + ("…" if b < len(text) else "")


def clip_signals(pkg: dict, extra: dict, lex: dict) -> list[dict]:
    """What the data shows for a clip that a person should look at. Signals, not verdicts."""
    sig = []
    for d in pkg["detections"]:
        sig.append({"kind": "detectie_confirmata", "category": d["category"], "label": d["label"],
                    "quote": d["description"], "evidence_type": "frame"})
    ad = extra.get("ad") or {}
    if ad.get("is_ad"):
        sig.append({"kind": "reclama_marcata", "category": "reclama",
                    "quote": "eticheta de reclamă TikTok pe pagina clipului (is_ad)", "evidence_type": "reclama_marcata"})
    card = extra.get("clip_card_signals") or {}
    for t in card.get("themes", []):
        sig.append({"kind": "fisa_clip", "category": t["theme"], "quote": t.get("quote"),
                    "evidence_type": t.get("evidence_type")})
    for x in card.get("brands", []):
        sig.append({"kind": "fisa_clip", "category": "brand", "label": x["name"], "quote": x.get("quote"),
                    "evidence_type": "reclama_marcata" if x.get("marked_ad") else x.get("evidence_type")})
    texts = (("transcript", (pkg["transcript"] or {}).get("text") or ""), ("descriere", pkg["caption"] or ""),
             ("text_pe_clip", " | ".join(extra.get("sticker_texts") or [])))
    for where, text in texts:
        if not text:
            continue
        t = norm(text)
        for cat, rx in lex.items():
            m = rx.search(t)
            if m:
                sig.append({"kind": "cuvant_cheie", "category": cat, "where": where, "term": m.group(0),
                            "count": len(rx.findall(t)), "quote": snippet(t, m.start(), m.end()),
                            "evidence_type": None})
    return sig


VALIDATION_GROUPS = (
    ("conditii", "se potrivește, după semnale, cu o condiție exclusă din brief-urile de demo (alcool, pariuri)", 5),
    ("branduri", "brand vizibil sau menționat (reclamă marcată sau logo confirmat)", 5),
    ("persoane", "alt influencer din set în cadru sau pomenit (inclusiv relații neclare)", 5),
    ("obisnuit", "clip obișnuit, fără niciun semnal", 10),
)
VALIDATION_COLUMNS = ["nr", "rol", "grup", "video_id", "handle", "url", "posted_at", "motiv_selectie", "semnale",
                      "dubla_etichetare", "conditii", "branduri", "reclama_marcata", "persoane_in_clip",
                      "tema_principala", "etichetat_de"]


def validation_candidates(packages: dict, extras: dict, signals: dict, stats: dict) -> list[dict]:
    """doc/08: 25 clips with the required mix, plus reserves. Only clips that have a transcript."""
    pool = {vid for vid, p in packages.items() if p["transcript"] is not None}
    people = collections.defaultdict(list)
    for c in stats["candidates"]:
        people[c["video_id"]].append(c)
    groups = {"conditii": [], "branduri": [], "persoane": [], "obisnuit": []}
    for vid in pool:
        sig = signals.get(vid, [])
        cond = [s for s in sig if s["category"] in ("alcool", "pariuri", "alcohol", "gambling")]
        brand = [s for s in sig if s["category"] in ("logo_brand", "reclama", "brand")]
        if cond:
            strong = any(s["kind"] in ("detectie_confirmata", "fisa_clip") for s in cond)
            why = "; ".join(sorted({f"detecție confirmată: {s['category']} ({s['label']})" if s["kind"] == "detectie_confirmata"
                                    else f"fișa clipului (LLM): {s['category']}, {s['evidence_type']}" if s["kind"] == "fisa_clip"
                                    else f"cuvânt-cheie „{s['term']}” în {s['where']} (potrivire de cuvinte, nu verdict)" for s in cond}))
            betting = any(s["category"] in ("pariuri", "gambling") for s in cond)
            groups["conditii"].append(((0 if strong else 1, 1 if betting else 0), vid, why))
        if brand:
            strong = any(s["kind"] == "reclama_marcata" for s in brand) and any(s["kind"] == "detectie_confirmata" for s in brand)
            why = "; ".join(sorted({"etichetă de reclamă TikTok" if s["kind"] == "reclama_marcata"
                                    else f"fișa clipului (LLM): {s['label']}" if s["kind"] == "fisa_clip"
                                    else f"logo confirmat: {s['label']}" for s in brand}))
            groups["branduri"].append((0 if strong else 1, vid, why))
        if vid in people:
            rel = sorted({f"@{c['dst']}: {c['relation'] or 'neclasificat'} ({c['found_in']})" for c in people[vid]})
            rank = 0 if any(c["relation"] in ("conflict", "neclar") for c in people[vid]) else 1
            groups["persoane"].append((rank, vid, "candidat de interacțiune: " + "; ".join(rel)))
        if not cond and not brand and vid not in people and packages[vid]["transcript"]["text"] and not any(
                s["kind"] != "fisa_clip" for s in sig):
            groups["obisnuit"].append((0, vid, "fără semnale; transcript cu vorbire"))

    chosen, per_handle, rows = set(), collections.Counter(), []

    def take(group: str, n: int, role: str, cap: int) -> None:
        got = 0
        # the half of the `persoane` group with unclear relations first, then by a fixed pseudo-random order
        ordered = sorted(groups[group], key=lambda x: (x[0], stable_rank(x[1])))
        if group == "conditii":      # doc/08 names both alcohol and betting: every third pick is a betting one
            bet = [x for x in ordered if x[0][1]]
            rest = [x for x in ordered if not x[0][1]]
            ordered = []
            while bet or rest:
                ordered += rest[:2] + bet[:1]
                rest, bet = rest[2:], bet[1:]
        for rank, vid, why in ordered:
            if got >= n:
                break
            h = packages[vid]["influencer_handle"]
            if vid in chosen or per_handle[h] >= cap:
                continue
            chosen.add(vid)
            per_handle[h] += 1
            got += 1
            p = packages[vid]
            rows.append({"rol": role, "grup": group, "video_id": vid, "handle": h, "url": p["url"],
                         "posted_at": p["posted_at"], "motiv_selectie": why,
                         "semnale": dumps([{k: s[k] for k in ("kind", "category", "label", "term", "where") if s.get(k)}
                                           for s in signals.get(vid, [])])})

    for group, _, n in VALIDATION_GROUPS:
        take(group, n, "principal", 2)
    for group, _, n in VALIDATION_GROUPS:
        take(group, 3, "rezerva", 3)
    main = [r for r in rows if r["rol"] == "principal"]
    # the first 10 are labelled by two people (doc/08): a mix of all groups
    order = sorted(main, key=lambda r: stable_rank("d" + r["video_id"]))
    double, seen = set(), collections.Counter()
    for r in order:
        if len(double) < 10 and seen[r["grup"]] < 3:
            double.add(r["video_id"])
            seen[r["grup"]] += 1
    out = []
    for i, r in enumerate(sorted(rows, key=lambda r: (r["rol"] != "principal", r["video_id"] not in double,
                                                      [g[0] for g in VALIDATION_GROUPS].index(r["grup"]), r["video_id"])), 1):
        out.append({"nr": i, **r, "dubla_etichetare": "da" if r["video_id"] in double else "nu",
                    "conditii": "", "branduri": "", "reclama_marcata": "", "persoane_in_clip": "",
                    "tema_principala": "", "etichetat_de": ""})
    return out


# The two briefs the site mocks use (apps/web/mocks/data.ts); the first is also the ParsedBrief
# example of doc/02, with the age range doc/02 gives (problems.md, 20). Not invented here.
DEMO_BRIEFS = [
    {"key": "energizant",
     "name": "Lansare băutură energizantă iarnă",
     "brief": ("BrandX lansează o băutură energizantă pentru 18–24 de ani, în România. Căutăm creatori de lifestyle, "
               "sport și gaming, cu ton energic și umor, fără limbaj vulgar excesiv. Nu lucrăm cu creatori care au "
               "promovat Red Bull sau Monster în ultimele 90 de zile. Evităm alcoolul și pariurile."),
     "parsed": {"campaign_name": "Lansare băutură energizantă iarnă", "brand": "BrandX",
                "audience": {"age_range": "18-24", "countries": ["RO"], "language": "ro"},
                "required": [{"criterion_id": "nisa_teme", "desired": "lifestyle, sport, gaming", "weight": 1.0},
                             {"criterion_id": "ton_limbaj", "desired": "energic, umor, fără limbaj vulgar excesiv", "weight": 0.6}],
                "excluded": [{"criterion_id": None, "condition": "alcool sau pariuri", "severity": 0.8, "hard": False},
                             {"criterion_id": None, "condition": "promovează Red Bull sau Monster în ultimele 90 de zile", "severity": 1.0, "hard": True}],
                "sensitivity": "mica", "lambda": 0.3},
     "condition_probes": {"alcool sau pariuri": {"categories": ["alcool", "pariuri", "alcohol", "gambling"]},
                          "promovează Red Bull sau Monster în ultimele 90 de zile": {"regex": r"red ?bull|monster energy|monster", "days": 90}}},
    {"key": "familie",
     "name": "Gustări pentru familii, campanie de Crăciun",
     "brief": ("BrandY face o campanie de Crăciun pentru gustări destinate familiilor cu copii. Căutăm creatori de "
               "familie, educație sau lifestyle, cu ton cald, potrivit pentru familie, fără limbaj vulgar. Contează "
               "dacă susțin educația sau sustenabilitatea. Excludem orice asociere cu alcool, pariuri, violență, "
               "conținut politic sau controverse, și conturile cu engagement suspect."),
     "parsed": {"campaign_name": "Gustări pentru familii, campanie de Crăciun", "brand": "BrandY",
                "audience": {"age_range": "25-45", "countries": ["RO"], "language": "ro"},
                "required": [{"criterion_id": "nisa_teme", "desired": "familie, educație, lifestyle", "weight": 1.0},
                             {"criterion_id": "ton_limbaj", "desired": "cald, potrivit pentru familie, fără limbaj vulgar", "weight": 0.8},
                             {"criterion_id": "valori_asumate", "desired": "educație, sustenabilitate", "weight": 0.5}],
                "excluded": [{"criterion_id": None, "condition": "alcool, pariuri, violență, conținut politic sau controverse", "severity": 1.0, "hard": False},
                             {"criterion_id": "autenticitate", "condition": "anomalii de engagement", "severity": 0.6, "hard": False}],
                "sensitivity": "mare", "lambda": 0.9},
     "condition_probes": {"alcool, pariuri, violență, conținut politic sau controverse":
                              {"categories": ["alcool", "pariuri", "violenta", "continut_politic", "controversa",
                                              "alcohol", "gambling", "politics"]}}},
]


def demo_material(packages: dict, extras: dict, signals: dict, metrics: dict, as_of: str) -> tuple[list[dict], dict]:
    """The demo briefs wired to real handles: which clips carry signals for each excluded condition,
    the computed risk input, and which pairs could tell the "penalised by a neighbour" story."""
    now = parse_ts(as_of)
    edges = q(APP_DB, """select a.handle as a, b.handle as b, e.weight, e.affinity, e.breakdown
                         from edges e join influencers a on a.id = e.src_id join influencers b on b.id = e.dst_id
                         order by e.weight desc, a.handle, b.handle""")
    clips_per_handle = collections.Counter(p["influencer_handle"] for p in packages.values())
    with_text = collections.Counter(p["influencer_handle"] for p in packages.values() if p["transcript"] is not None)
    briefs = []
    for b in DEMO_BRIEFS:
        wiring = []
        for ex in b["parsed"]["excluded"]:
            cond = ex["condition"]
            if ex["criterion_id"] == "autenticitate":
                vals = sorted(((m["anomaly_score"], h) for (_, h), m in metrics.items() if m["anomaly_score"] is not None), reverse=True)
                wiring.append({"condition": cond, "criterion_id": "autenticitate", "source": "calculat (dossier_entries.autenticitate)",
                               "status": "complet: scorul există pentru toate conturile cu cel puțin 3 clipuri",
                               "risk_input_by_handle": [{"handle": h, "anomaly_score": a, "risk": rnd(ex["severity"] * a, 4)}
                                                        for a, h in vals]})
                continue
            probe = b["condition_probes"][cond]
            rx = re.compile(probe["regex"]) if probe.get("regex") else None
            by_handle = collections.defaultdict(list)
            for vid, p in packages.items():
                if probe.get("days") and (now - parse_ts(p["posted_at"])).days > probe["days"]:
                    continue
                hits = []
                if rx:
                    for where, text in (("transcript", (p["transcript"] or {}).get("text") or ""), ("descriere", p["caption"] or ""),
                                        ("text_pe_clip", " | ".join(extras[vid]["sticker_texts"])),
                                        ("detectie_confirmata", " | ".join(f"{d['label'] or ''} {d['description'] or ''}" for d in p["detections"]))):
                        t = norm(text)
                        m = rx.search(t)
                        if m:
                            hits.append({"kind": "text", "where": where, "term": m.group(0), "quote": snippet(t, m.start(), m.end())})
                else:
                    hits = [{k: s[k] for k in ("kind", "category", "label", "where", "term", "quote", "evidence_type") if s.get(k)}
                            for s in signals.get(vid, []) if s["category"] in probe["categories"]]
                if hits:
                    by_handle[p["influencer_handle"]].append({"video_id": vid, "url": p["url"], "posted_at": p["posted_at"], "signals": hits})
            rows = []
            for h, clips in by_handle.items():
                clips.sort(key=lambda c: c["posted_at"], reverse=True)
                confirmed = sum(1 for c in clips if any(s["kind"] in ("detectie_confirmata", "fisa_clip") for s in c["signals"]))
                rows.append({"handle": h, "clips_with_signals": len(clips), "clips_with_reviewed_signal": confirmed,
                             "clips_downloaded": clips_per_handle[h], "clips_with_transcript": with_text[h], "clips": clips[:8]})
            rows.sort(key=lambda r: (-r["clips_with_reviewed_signal"], -r["clips_with_signals"], r["handle"]))
            wiring.append({"condition": cond, "criterion_id": None,
                           "source": ("semnale din date: detecții vizuale confirmate, temele din fișele clipurilor (tools/process, "
                                      "unde există) și potriviri de cuvinte (tools/dataset/lexicons.txt)"),
                           "status": "DE VERIFICAT DE UN OM: potrivirile de cuvinte nu țin cont de context; condition_checks se "
                                     "umple doar de căutarea cu LLM (doc/14)",
                           "handles_with_signals": rows})
        # the story of doc/00: a well-fitting influencer penalised by a neighbour (w >= 0.2, neighbour risk >= 0.3)
        sig_handles = {}
        for w in wiring:
            for r in w.get("handles_with_signals", []):
                sig_handles[r["handle"]] = max(sig_handles.get(r["handle"], 0), r["clips_with_signals"])
        story = []
        for e in edges:
            if e["weight"] < 0.2:
                continue
            for neighbour, node in ((e["a"], e["b"]), (e["b"], e["a"])):
                if sig_handles.get(neighbour, 0) >= 2:
                    story.append({"influencer": node, "neighbour": neighbour, "w": e["weight"], "breakdown": e["breakdown"],
                                  "neighbour_clips_with_signals": sig_handles[neighbour],
                                  "influencer_clips_with_signals": sig_handles.get(node, 0)})
        story.sort(key=lambda s: (s["influencer_clips_with_signals"], -s["w"], -s["neighbour_clips_with_signals"]))
        briefs.append({
            "key": b["key"], "name": b["name"], "brief": b["brief"], "parsed": b["parsed"],
            "lambda": b["parsed"]["lambda"],
            "source": "apps/web/mocks/data.ts (CAMPAIGNS) și exemplul ParsedBrief din doc/02; nu e inventat aici",
            "required_wiring": [{"criterion_id": r["criterion_id"], "desired": r["desired"],
                                 "status": "LIPSĂ: criteriu llm; dossier_entries pentru el apare după extragerea dosarului (tools/process)"}
                                for r in b["parsed"]["required"]],
            "excluded_wiring": wiring,
            "story_candidates": story[:12],
            "needs_human": [
                "confirmarea fiecărui semnal pe clip (potrivirile de cuvinte sunt doar motive de a deschide clipul)",
                "alegerea perechii din story_candidates pentru povestea demo-ului (decizii.md; problems.md, 4)",
                "verificarea că niciun cont afișat nu pare al unui minor (doc/03, 1.5; rolul Pitch)",
                "numele brandului: BrandX / BrandY sunt nume fictive din mock-uri",
            ]})
    # doc/03, 5: the last 2 clips of 3-4 accounts of the story stay unprocessed for the live moment
    counts = collections.Counter()
    for b in briefs:
        for s in b["story_candidates"]:
            counts[s["influencer"]] += 1
            counts[s["neighbour"]] += 1
    reserved = []
    for h, _ in sorted(counts.items(), key=lambda x: (-x[1], x[0]))[:4]:
        ready = sorted((p for p in packages.values() if p["influencer_handle"] == h and p["transcript"] is not None),
                       key=lambda p: p["posted_at"], reverse=True)
        mine = [p for p in ready if not extras[p["video_id"]]["has_dossier_diff"]][:2]
        newer_done = sum(1 for p in ready if extras[p["video_id"]]["has_dossier_diff"]
                         and mine and p["posted_at"] > mine[-1]["posted_at"])
        reserved.append({"handle": h, "newer_clips_already_processed": newer_done,
                         "clips": [{"video_id": p["video_id"], "url": p["url"], "posted_at": p["posted_at"],
                                    "transcript_words": len(p["transcript"]["text"].split())} for p in mine]})
    reserve = {"rule": "doc/03, secțiunea 5: ultimele 2 clipuri ale celor 3–4 conturi din poveste rămân cu processed_at = null",
               "status": "PROPUNERE din date; conturile din poveste le alege un om",
               "note": ("tools/process trebuie să sară aceste clipuri, altfel momentul live nu mai are ce procesa. Sunt "
                        "propuse cele mai noi 2 clipuri transcrise și încă neprocesate; newer_clips_already_processed "
                        "spune câte clipuri mai noi au deja dosar"),
               "accounts": reserved}
    return briefs, reserve


# --------------------------------------------------------------------------- commands

def cmd_build(args) -> None:
    t0 = time.time()
    OUT.mkdir(parents=True, exist_ok=True)
    for note in ensure_db():
        log(note)
    stats = read_stats()
    as_of = iso_z(args.as_of or max(s["taken_at"] for s in stats["influencer_snapshots"]))
    cutoff = None
    if args.as_of:      # reproduce an earlier state: later measurements and later files are left out
        cutoff = parse_ts(as_of).timestamp()
        stats["video_snapshots"] = [s for s in stats["video_snapshots"] if s["taken_at"] <= as_of]
        stats["influencer_snapshots"] = [s for s in stats["influencer_snapshots"] if s["taken_at"] <= as_of]
        stats["videos"] = [v for v in stats["videos"] if v["posted_at"] <= as_of]
        for v in stats["videos"]:
            for k in ("last_seen_at", "missing_since", "deleted_at"):
                if v[k] and v[k] > as_of:
                    v[k] = None
    log(f"stats database read: {len(stats['videos'])} posts, {len(stats['video_snapshots'])} post measurements; as_of {as_of}")

    keys = list_meta()
    with Pool(THREADS, initializer=set_cutoff, initargs=(cutoff,)) as pool:
        clips = pool.map(read_clip, keys, chunksize=64)
    rejects = [r for c in clips for r in c["rejects"]]
    seen, good = {}, []
    for c in clips:
        if not c["ok"]:
            continue
        if c["video_id"] in seen:
            rejects.append({"video_id": c["video_id"], "stage": "meta", "reason": "duplicate_video_id",
                            "detail": {"field": "id"}})
            continue
        seen[c["video_id"]] = c["handle"]
        good.append(c)
    if cutoff:
        good = [c for c in good if c["posted_at"] <= as_of]
    log(f"raw files read: {len(keys)} metadata files, {len(good)} valid clips ({time.time() - t0:.0f}s)")

    latest = {}
    for s in stats["video_snapshots"]:
        latest[s["video_id"]] = s           # ordered by taken_at, so the last one stays
    stats_video = {v["id"]: v for v in stats["videos"]}
    stats_inf = {(i["platform"], i["handle"]): i for i in stats["influencers"]}

    # accounts: the order of seeds-draft.csv first (stable ids), then anything else the sources know
    seeds = read_seeds()
    order = [(s["platform"], s["handle"]) for s in seeds]
    known = set(order)
    for k in sorted(set(stats_inf) | {(c["platform"], c["handle"]) for c in good}):
        if k not in known:
            order.append(k)
            known.add(k)
    aliases = {(s["platform"], s["handle"]): s["aliases"] for s in seeds}
    newest_name = {}
    for c in sorted(good, key=lambda c: c["posted_at"]):
        if c["display_name"]:
            newest_name[(c["platform"], c["handle"])] = c["display_name"]

    # packages
    packages, extras, video_rows, written = {}, {}, [], 0
    for c in good:
        pkg, extra = build_package(c, latest.get(c["video_id"]), seen)
        if any(not isinstance(pkg["metrics"].get(k), int) for k in METRIC_KEYS):
            rejects.append({"video_id": c["video_id"], "stage": "package", "reason": "invalid_metrics",
                            "detail": {"field": "metrics", "expected": "five non-negative integers"}})
            continue
        sv = stats_video.get(c["video_id"], {})
        extra.update({"stats_snapshots": None, "last_seen_at": sv.get("last_seen_at"),
                      "missing_since": sv.get("missing_since"), "deleted_at": sv.get("deleted_at"),
                      "in_stats_database": c["video_id"] in stats_video})
        packages[c["video_id"]], extras[c["video_id"]] = pkg, extra
        written += write_bytes(PKG / c["platform"] / c["handle"] / f"{c['video_id']}.json", package_bytes(pkg))
    snap_count = collections.Counter(s["video_id"] for s in stats["video_snapshots"])
    for vid, e in extras.items():
        e["stats_snapshots"] = snap_count.get(vid, 0)
    log(f"packages: {len(packages)} in {PKG}, {written} written or changed")

    diff_rows, processed, diff_rejects = merge_diffs([c for c in good if c["video_id"] in packages], as_of)
    rejects += diff_rejects
    for vid, p in packages.items():
        c = p
        video_rows.append({
            "id": vid, "platform": c["platform"], "handle": c["influencer_handle"], "url": c["url"],
            "posted_at": c["posted_at"], "caption": c["caption"], "hashtags": c["hashtags"], "mentions": c["mentions"],
            "sound_id": c["sound"]["id"], "sound_title": c["sound"]["title"], "sound_key": c["sound"]["key"],
            "collab_handles": c["collab_handles"], "duet_of": c["duet_of"], "stitch_of": c["stitch_of"],
            "metrics": c["metrics"],
            "transcript": c["transcript"]["text"] if c["transcript"] is not None else None,
            "top_comments": c["top_comments"], "processed_at": processed.get(vid)})

    videos_by_handle = collections.defaultdict(list)
    for r in video_rows:
        videos_by_handle[(r["platform"], r["handle"])].append(r)
    accounts = [{"platform": p, "handle": h} for p, h in order]
    computed_rows, metrics = compute_criteria(accounts, videos_by_handle, stats, as_of)

    prof = collections.defaultdict(list)
    for s in stats["influencer_snapshots"]:
        prof[(s["platform"], s["handle"])].append(s)
    influencer_rows, inf_extras = [], []
    for n, key in enumerate(order, 1):
        si = stats_inf.get(key, {})
        last = prof[key][-1] if prof.get(key) else {}
        influencer_rows.append({"ord": n, "platform": key[0], "handle": key[1],
                                "display_name": newest_name.get(key) or si.get("display_name"),
                                "followers": last.get("followers", si.get("followers")),
                                "aliases": aliases.get(key, [])})
        mine = videos_by_handle.get(key, [])
        posts = [v for v in stats["videos"] if (v["platform"], v["handle"]) == key]
        inf_extras.append({
            "platform": key[0], "handle": key[1],
            "tracked": True,          # doc/02: in the list of downloaded accounts; no column in the migration
            "in_seeds": key in aliases, "bio": si.get("bio"), "verified": si.get("verified"),
            "following": last.get("following"), "total_likes": last.get("total_likes"),
            "video_count": last.get("video_count"), "profile_taken_at": last.get("taken_at"),
            "profile_snapshots": len(prof.get(key, [])),
            "clips": len(mine),
            "clips_with_transcript": sum(1 for v in mine if v["transcript"] is not None),
            "clips_with_speech": sum(1 for v in mine if v["transcript"]),
            "clips_processed": sum(1 for v in mine if v["processed_at"]),
            "posts_in_stats": len(posts),
            "posts_not_downloaded": sorted(v["id"] for v in posts if v["id"] not in packages),
            "posts_deleted": sorted(v["id"] for v in posts if v["deleted_at"]),
            "first_posted_at": min((v["posted_at"] for v in mine), default=None),
            "last_posted_at": max((v["posted_at"] for v in mine), default=None),
            "metrics": metrics[key]})

    interactions = [dict(r) for r in stats["interactions"] if r["video_id"] in packages]
    skipped_x = [r for r in stats["interactions"] if r["video_id"] not in packages]
    # doc/decizii.md, 2026-12-12: a sound two creators both used makes no edge, affinity or link any more
    # (a trending sound is used by thousands of unrelated people). shared_sound_rows() stays for reference.

    data = {
        "influencers": influencer_rows, "videos": video_rows,
        "criteria": [CRIT[c[0]] for c in CRITERIA],
        "snapshots": stats["influencer_snapshots"], "interactions": interactions,
        "dossier": computed_rows + diff_rows, "rejects": rejects,
        "inf_extras": inf_extras, "video_extras": list(extras.values()),
        "video_snaps": stats["video_snapshots"],
    }
    script = OUT / "tmp" / "load.sql"
    script.parent.mkdir(parents=True, exist_ok=True)
    script.write_text(load_sql(data, as_of), encoding="utf-8")
    psql(APP_DB, file=script)
    script.unlink()
    log(f"database {APP_DB} loaded")

    counts = export_tables()
    write_jsonl(OUT / "extra" / "influencers_extra.jsonl", inf_extras)
    write_jsonl(OUT / "extra" / "videos_extra.jsonl", [extras[v] for v in sorted(extras)])
    write_jsonl(OUT / "extra" / "video_snapshots.jsonl", stats["video_snapshots"])
    write_jsonl(OUT / "extra" / "interaction_candidates.jsonl", stats["candidates"])
    write_jsonl(OUT / "extra" / "snowball_report.jsonl", stats["snowball"])
    write_json(OUT / "reference" / "criteria.json", [CRIT[c[0]] for c in CRITERIA])
    write_json(OUT / "reference" / "background_flags.json",
               [{"key": k, "label": l, "question": qn} for k, l, qn in BACKGROUND_FLAGS])

    lex = load_lexicons()
    signals = {vid: s for vid in packages if (s := clip_signals(packages[vid], extras[vid], lex))}
    val = validation_candidates(packages, extras, signals, stats)
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=VALIDATION_COLUMNS, lineterminator="\n")
    w.writeheader()
    w.writerows(val)
    write_bytes(OUT / "validation" / "clips_candidates.csv", buf.getvalue().encode("utf-8"))
    briefs, reserve = demo_material(packages, extras, signals, metrics, as_of)
    write_json(OUT / "demo" / "briefs.json", {
        "as_of": as_of,
        "note": ("Semnalele de aici sunt potriviri de cuvinte și detecții vizuale, adunate ca să știe un om ce clipuri "
                 "să deschidă. Nu sunt verdicte despre clipuri și cu atât mai puțin despre oameni: o potrivire nu ține "
                 "cont de context («monster truck» nu e o băutură). Riscul unei campanii se stabilește doar prin "
                 "căutarea cu LLM din doc/14, cu citat, și se păstrează în condition_checks."),
        "briefs": briefs})
    write_json(OUT / "demo" / "reserved_clips.json", reserve)

    dump_sha = dump_db()
    cov = collections.Counter()
    for e in extras.values():
        cov["transcript_" + e["transcript_status"]] += 1
        cov["details_" + e["details_status"]] += 1
        cov["comments_" + e["comments_status"]] += 1
        cov["metrics_from_" + e["metrics_source"]] += 1
        cov["scanned_" + ("+".join(e["detections_scanned"]) or "none")] += 1
        cov["with_confirmed_detection"] += bool(e["detections_counts"]["confirmed"])
        cov["with_dossier_diff"] += e["has_dossier_diff"]
        cov["with_clip_card"] += e["has_clip_card"]
        cov["deleted"] += bool(e["deleted_at"])
    fg = [m["followers_growth"] for m in metrics.values()]
    manifest = {
        "as_of": as_of,
        "as_of_note": "newest measurement in the stats database; every timestamp written by the build is this one",
        "database": APP_DB, "stats_database": STATS_DB, "data_root": str(ROOT),
        "tables": counts,
        "empty_by_design": sorted(t for t, n in counts.items() if n == 0),
        "packages": {"files": len(packages), "folder": str(PKG)},
        "sources": {"meta_files": len(keys), "stats_posts": len(stats["videos"]),
                    "stats_post_measurements": len(stats["video_snapshots"]),
                    "stats_profile_measurements": len(stats["influencer_snapshots"]),
                    "stats_interactions": len(stats["interactions"]),
                    "stats_interaction_candidates": len(stats["candidates"]),
                    "accounts_in_seeds": len(seeds), "accounts_in_stats": len(stats_inf)},
        "coverage": dict(sorted(cov.items())),
        "interactions": dict(collections.Counter(r["type"] for r in interactions)),
        "unmatched": {
            "note": "join keys are video_id and (platform, handle)",
            "stats_posts_without_clip": sorted(v["id"] for v in stats["videos"] if v["id"] not in packages),
            "clips_without_stats_row": sorted(v for v in packages if v not in stats_video),
            "interactions_skipped_no_clip": [f"{r['video_id']} {r['src']}->{r['dst']}" for r in skipped_x],
            "accounts_without_clips": sorted(h for (p, h) in order if not videos_by_handle.get((p, h)))},
        "growth_points": {
            "note": "a rate needs two measurements at least an hour apart (doc/03)",
            "profile_measurements_per_account": {"min": min(g.get("points", 0) for g in fg), "max": max(g.get("points", 0) for g in fg)},
            "accounts_with_follower_growth": sum(1 for g in fg if g.get("computed")),
            "span_hours": {"min": min((g["span_hours"] for g in fg if g.get("span_hours") is not None), default=None),
                           "max": max((g["span_hours"] for g in fg if g.get("span_hours") is not None), default=None)},
            "clips_with_view_growth": sum(m["views_growth"].get("clips", 0) for m in metrics.values())},
        "rejects": dict(collections.Counter(f"{r['stage']}:{r['reason']}" for r in rejects)),
        "validation": {"rows": len(val), "principal": sum(1 for r in val if r["rol"] == "principal"),
                       "by_group": dict(collections.Counter(r["grup"] for r in val if r["rol"] == "principal"))},
        "dump": {"file": f"{APP_DB}.sql.gz", "sha256_sql": dump_sha},
    }
    write_json(OUT / "manifest.json", manifest)
    with open(OUT / "build_log.jsonl", "a", encoding="utf-8") as f:
        f.write(dumps({"built_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "as_of": as_of,
                       "seconds": round(time.time() - t0, 1), "packages_changed": written,
                       "tables": counts, "dump_sha256_sql": dump_sha}) + "\n")
    shutil.rmtree(OUT / "tmp", ignore_errors=True)
    log(f"done in {time.time() - t0:.0f}s: " + ", ".join(f"{t} {n}" for t, n in counts.items() if n))


def cmd_status(args) -> None:
    m = load_json(OUT / "manifest.json")
    if not m:
        print("no build yet: run build.py")
        return
    print(f"last build as_of {m['as_of']} (database {m['database']})")
    for t, n in m["tables"].items():
        print(f"  {t:22} {n}")
    print("coverage:", dumps(m["coverage"]))
    print("meta files now:", len(list_meta()), "| packages in last build:", m["packages"]["files"])
    for folder in ("dossier_diffs", "clip_cards", "detections_v2"):
        d = ROOT / folder
        n = sum(1 for _ in d.rglob("*.json")) if d.is_dir() else 0
        print(f"  {folder}: {n} files" if d.is_dir() else f"  {folder}: not there yet")


def cmd_check(args) -> None:
    """Invariants of the last build. Prints one line per check."""
    m = load_json(OUT / "manifest.json") or {}
    fails = 0

    def check(name: str, ok: bool, detail: str = "") -> None:
        nonlocal fails
        fails += not ok
        print(("ok   " if ok else "FAIL ") + name + (f": {detail}" if detail else ""))

    n = lambda sql: int(scalar(APP_DB, sql))
    for table in TABLES:
        rows = n(f"select count(*) from {table}")
        lines = sum(1 for _ in open(OUT / "tables" / f"{table}.jsonl", encoding="utf-8"))
        check(f"{table}: database {rows} = jsonl {lines} = manifest {m.get('tables', {}).get(table)}",
              rows == lines == m.get("tables", {}).get(table))
    pk = sum(1 for _ in PKG.rglob("*.json"))
    check("one package per video", pk == n("select count(*) from videos"), f"{pk} package files")
    check("videos without influencer", n("select count(*) from videos where influencer_id is null") == 0)
    check("accounts of the stats database all present",
          n("select count(*) from influencers") >= int(scalar(STATS_DB, "select count(*) from influencers")))
    check("is_analyzed only with processed clips", n("""select count(*) from influencers i where is_analyzed and not exists
          (select 1 from videos v where v.influencer_id = i.id and v.processed_at is not null)""") == 0)
    check("edges ordered src < dst, weights in [0, 1]",
          n("select count(*) from edges where src_id >= dst_id or weight < 0 or weight > 1 or affinity < 0 or affinity > 1") == 0)
    check("every edge has an interaction", n("""select count(*) from edges e where not exists (select 1 from interactions x
          where least(x.src_id, x.dst_id) = e.src_id and greatest(x.src_id, x.dst_id) = e.dst_id)""") == 0)
    check("weight > 0 only with a positive interaction", n("""select count(*) from edges e where (e.weight > 0) <> exists
          (select 1 from interactions x where least(x.src_id, x.dst_id) = e.src_id and greatest(x.src_id, x.dst_id) = e.dst_id
           and x.type in ('co_appearance', 'duet_stitch', 'mention'))""") == 0)
    check("no self interactions", n("select count(*) from interactions where src_id = dst_id") == 0)
    check("interaction video belongs to src", n("""select count(*) from interactions x join videos v on v.id = x.video_id
          where v.influencer_id <> x.src_id""") == 0)
    check("metrics have the five integer keys", n("""select count(*) from videos where not (
          jsonb_typeof(metrics->'views') = 'number' and jsonb_typeof(metrics->'likes') = 'number' and
          jsonb_typeof(metrics->'comments') = 'number' and jsonb_typeof(metrics->'shares') = 'number' and
          jsonb_typeof(metrics->'saves') = 'number')""") == 0)
    check("computed dossier entries: 4 per influencer",
          n("select count(*) from dossier_entries e join criteria c on c.id = e.criterion_id where c.source = 'computed'")
          == 4 * n("select count(*) from influencers"))
    check("entries with information have evidence", n("""select count(*) from dossier_entries
          where (status = 'are_informatii') <> (jsonb_array_length(evidence) > 0)""") == 0)
    check("evidence points to existing videos", n("""select count(*) from dossier_entries e, jsonb_array_elements(e.evidence) x
          where not exists (select 1 from videos v where v.id = x->>'video_id')""") == 0)
    check("evidence belongs to the influencer", n("""select count(*) from dossier_entries e, jsonb_array_elements(e.evidence) x
          join videos v on v.id = x->>'video_id' where v.influencer_id <> e.influencer_id""") == 0)
    check("profile measurements all loaded", n("select count(*) from influencer_snapshots")
          >= m.get("sources", {}).get("stats_profile_measurements", 0))
    sys.exit(1 if fails else 0)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("command", nargs="?", default="build", choices=("build", "status", "check"))
    ap.add_argument("--as-of", help="data time to use instead of the newest stats measurement (ISO, UTC)")
    args = ap.parse_args()
    {"build": cmd_build, "status": cmd_status, "check": cmd_check}[args.command](args)


if __name__ == "__main__":
    main()
