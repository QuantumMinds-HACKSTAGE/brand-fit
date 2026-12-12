#!/usr/bin/env python3
"""Work queue for the per-clip dossier extraction (doc/05, doc/prompts/extragere-dosar.md),
run by many independent agents. Lives on the compute box; agents call it over ssh through
tools/process/batch.py.

    process_queue.py claim <agent> <n> --model <model> [--max-chars 45000] [--handle a,b] [--ids x,y]
                                       [--pass auto|1|2]
                                    take up to n eligible, unprocessed clips: newest first inside a
                                    creator, round-robin across creators. Prints the batch as JSON,
                                    with everything the prompt's input template needs per clip.
                                    Two passes: pass 1 is the newest 150 clips of every account,
                                    pass 2 everything older, handed out only when pass 1 has nothing
                                    left to process or to wait for (so two very large accounts
                                    cannot crowd out the rest).
    process_queue.py submit <agent> read results (JSON) from stdin, validate every update, theme and
                                    person, write the evidence file and the clip card, log the rest
    process_queue.py status         coverage per pass and per creator, per agent, reject reasons
    process_queue.py finalize       assign add/reinforce chronologically per creator, write the
                                    DossierDiff files, the summaries and clip_cards/cards.jsonl

A clip is eligible when its transcript file exists (empty text = no speech, still processed).
A clip is processed when dossier_diffs/tiktok/<handle>/<id>.json exists; a clip with nothing
to report gets that file with "updates": [].

Each clip is read on its own (no dossier state, no chronological order), so the agent reports
evidence without `action`. `finalize` assigns `add` to the first clip of a creator that shows
an item of a criterion and `reinforce` to the later ones. `contradict` is never produced.

What submit checks, per update (doc/05 step 4, plus the quote check):
  criterion known and of source llm; evidence_type in the list; quote present; and the quote
  really is a substring of the source it names (transcript, caption, one comment, on-screen
  text, sound line, confirmed detection, ad label) after whitespace normalisation.
The first submit of a batch that has rejected entries writes nothing and returns them for
correction; the second submit is final: accepted entries are written, rejected ones are
logged in log/dossier_diffs.jsonl with a reason code.

Files (all under /srv/brandfit):
  dossier_diffs/tiktok/<handle>/<id>.json        evidence per clip, with provenance (written by submit)
  dossier_diffs/final/tiktok/<handle>/<id>.json  DossierDiff, exactly the contract (written by finalize)
  dossier_diffs/final/index.jsonl                one row per clip, in the order a merger should apply them
  dossier_diffs/final/rejects.jsonl              rows shaped like ingest_rejects (stage dossier)
  dossier_diffs/summary/tiktok/<handle>.md|json  per criterion: items with clip counts
  dossier_diffs/summary/overview.md, near_duplicates.json, review_flags.jsonl
  clip_cards/tiktok/<handle>/<id>.json           clip card (written by submit)
  clip_cards/cards.jsonl                         all cards, canonical brand names (written by finalize)
  log/dossier_diffs.jsonl                        append-only audit log
  tmp/process/                                   open claims, item index, lock

Python 3 standard library only.
"""
from __future__ import annotations

import argparse
import difflib
import fcntl
import json
import os
import re
import secrets
import subprocess
import sys
import time
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(os.environ.get("BRANDFIT_ROOT", "/srv/brandfit"))   # the variable is for tests
PLATFORM = "tiktok"
WORK = ROOT / "tmp" / "process"
CLAIMS = WORK / "claims"
ITEMS = WORK / "items.json"          # names already used per creator, rebuilt when missing
OUT = ROOT / "dossier_diffs"
PROTO_DOSSIERS = OUT / "dossiers.json"   # DossierFact[] for the prototype server (apps/api/src/proto/store.ts)
DB_IDS = WORK / "db_ids.json"           # last good copy of influencer and video ids from the database
DB_NAME = os.environ.get("BRANDFIT_DB", "brandfit")
EVID = OUT / PLATFORM
FINAL = OUT / "final"
SUMMARY = OUT / "summary"
CARDS = ROOT / "clip_cards"
LOG = ROOT / "log" / "dossier_diffs.jsonl"
CRITERIA_FILE = Path(__file__).with_name("criteria.json")

PROMPT_VERSION = "extragere-dosar-v2+process-2"   # bump together with tools/process/PROMPT.md
FRAMES_USED = False
STALE = 30 * 60
PASS1_PER_ACCOUNT = 150     # pass 1 = the newest 150 clips of every account; pass 2 = everything older
MAX_BATCH = 40
NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$")
MODEL_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,59}$")

EVIDENCE_TYPES = ("reclama_marcata", "mentiune_explicita", "frame", "ambiguu")
SOURCES = ("transcript", "descriere", "text_pe_clip", "comentarii", "sunet", "detectii", "eticheta_reclama")
QUOTE_LABEL = {"transcript": "transcript", "descriere": "descriere", "text_pe_clip": "text pe clip",
               "comentarii": "comentariu", "sunet": "sunet", "detectii": "detecție vizuală confirmată",
               "eticheta_reclama": "etichetă TikTok"}
THEMES = ("alcool", "tutun_vape", "pariuri", "droguri", "violenta", "continut_sexual", "continut_politic",
          "limbaj_vulgar", "cascadorii_periculoase", "afirmatii_medicale", "afirmatii_financiare",
          "continut_pentru_copii", "controversa")
FORMATS = ("vorbit_la_camera", "vlog", "skit", "dans_lipsync", "tutorial", "review_unboxing", "storytime",
           "interviu_podcast", "gaming", "muzica", "provocare_trend", "reclama", "alt", "necunoscut")
AD_LABEL_TEXT = "Clip marcat pe TikTok ca reclamă (etichetă de conținut comercial)"
# details/…/sound.original is not reliable ("original sound - <handle>" comes with original: false)
ORIGINAL_SOUND_RE = re.compile(r"(original sound|sunet original|son original|sonido original|suono originale"
                               r"|som original|originalton|оригинальный звук)", re.I)
# 200 characters: the quote limit of the prototype server (apps/api/scripts/buildDossiers.ts)
MIN_QUOTE, MAX_QUOTE, MAX_SUMMARY, MAX_ITEM = 3, 200, 300, 160
KNOWN_PER_CRITERION, KNOWN_BRANDS = 30, 100
# `reclama_marcata` needs a marker in the clip: TikTok's label, a promo code, or one of these words
# (matched on text without diacritics; hashtags are words here). Deliberately generous.
AD_MARKER_RE = re.compile(r"\b(ad|ads|reclama\w*|publicitate\w*|sponsor\w*|parteneriat\w*|partener\w*|paid\w*|collab\w*"
                          r"|colaborare\w*|cod|codul|code|promo\w*|voucher\w*|discount\w*|reducere\w*|ambasador\w*"
                          r"|ambassador\w*|gifted|pr)\b")
# Words that deserve a human look (doc/04, "Ce nu devine criteriu"). Flags, never rejections.
REVIEW_RE = re.compile(
    r"religi|ortodox|catolic|musulman|crestin|evreu|etni|tigan|rrom|gay|homosexual|lesbi|bisexual|transgen"
    r"|orientare sexual|bolnav|boala|diagnostic|depresi|anxiet|cancer|insarcinat|de dreapta|de stanga"
    r"|convingeri|\b\d{1,2} (de )?ani\b|varst|minor")


def die(msg: str) -> None:
    print(msg, file=sys.stderr)
    sys.exit(2)


class Lock:
    """One claim or submit at a time: both read and change the same small state."""

    def __enter__(self):
        WORK.mkdir(parents=True, exist_ok=True)
        self.fh = open(WORK / "lock", "w")
        fcntl.flock(self.fh, fcntl.LOCK_EX)
        return self

    def __exit__(self, *exc):
        fcntl.flock(self.fh, fcntl.LOCK_UN)
        self.fh.close()


def now_iso(t: float | None = None) -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t))


def read_json(path: Path):
    try:
        return json.loads(path.read_text("utf-8"))
    except (OSError, ValueError):
        return None


def write_atomic(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    with open(tmp, "w", encoding="utf-8") as fh:
        fh.write(text)
        fh.flush()
        os.fsync(fh.fileno())
    os.replace(tmp, path)


def write_if_changed(path: Path, text: str) -> bool:
    try:
        if path.read_text("utf-8") == text:
            return False
    except OSError:
        pass
    write_atomic(path, text)
    return True


def dump(doc) -> str:
    return json.dumps(doc, ensure_ascii=False, indent=1) + "\n"


def load_criteria() -> dict[str, dict]:
    doc = read_json(CRITERIA_FILE)
    if not doc:
        die(f"cannot read {CRITERIA_FILE}")
    return {c["id"]: c for c in doc["criteria"]}


# ---------------------------------------------------------------- text helpers

_QUOTES = str.maketrans({"“": '"', "”": '"', "„": '"', "‟": '"', "«": '"', "»": '"',
                         "’": "'", "‘": "'", "‚": "'", "…": "..."})


def norm(s: str) -> str:
    """What `quote` and its source are compared on: NFC, one kind of quotation mark, single spaces."""
    return " ".join(unicodedata.normalize("NFC", s).translate(_QUOTES).split())


def fold(s: str) -> str:
    """Key under which trivial variants of an item are the same: no case, diacritics, spaces, punctuation."""
    s = unicodedata.normalize("NFKD", s)
    return "".join(ch for ch in s.casefold() if ch.isalnum())


def fold_words(s: str) -> str:
    s = unicodedata.normalize("NFKD", s).casefold()
    return " ".join("".join(ch if ch.isalnum() else " " for ch in s if not unicodedata.combining(ch)).split())


def one_line(v, max_len: int, min_len: int = 1) -> bool:
    return isinstance(v, str) and min_len <= len(v.strip()) <= max_len and "\n" not in v.strip()


# ---------------------------------------------------------------- assembling a clip

def clip_ids_by_handle() -> dict[str, list[str]]:
    """Eligible clips: transcript file exists. Newest first (TikTok ids grow with upload time)."""
    out = {}
    base = ROOT / "transcripts" / PLATFORM
    if not base.is_dir():
        return out
    for d in sorted(base.iterdir()):
        if d.is_dir():
            ids = [f.name[:-5] for f in os.scandir(d) if f.name.endswith(".json") and f.name[:-5].isdigit()]
            ids.sort(key=int, reverse=True)
            if ids:
                out[d.name] = ids
    return out


def processed_ids(handle: str) -> set[str]:
    try:
        return {f.name[:-5] for f in os.scandir(EVID / handle) if f.name.endswith(".json")}
    except OSError:
        return set()


def clip_plan() -> dict[str, list[tuple[str, int, bool]]]:
    """Per account, every downloaded clip newest first as (id, pass, has transcript).
    The pass depends only on the clip's place among the account's clips, not on what is transcribed."""
    out = {}
    base = ROOT / "meta" / PLATFORM
    if not base.is_dir():
        return out
    for d in sorted(base.iterdir()):
        if not d.is_dir():
            continue
        ids = [f.name[:-5] for f in os.scandir(d) if f.name.endswith(".json") and f.name[:-5].isdigit()]
        ids.sort(key=int, reverse=True)
        try:
            have = {f.name[:-5] for f in os.scandir(ROOT / "transcripts" / PLATFORM / d.name) if f.name.endswith(".json")}
        except OSError:
            have = set()
        if ids:
            out[d.name] = [(v, 1 if k < PASS1_PER_ACCOUNT else 2, v in have) for k, v in enumerate(ids)]
    return out


def build_clip(handle: str, vid: str) -> dict | None:
    """Everything the prompt's input template needs, plus `sources`: the texts a quote may come from."""
    rel = f"{PLATFORM}/{handle}/{vid}.json"
    tr = read_json(ROOT / "transcripts" / rel)
    meta = read_json(ROOT / "meta" / rel)
    if not isinstance(tr, dict) or not isinstance(meta, dict) or not isinstance(tr.get("text", ""), (str, type(None))):
        return None
    details = read_json(ROOT / "details" / rel)
    details = details if isinstance(details, dict) and "error" not in details else None
    comments_doc = read_json(ROOT / "comments" / rel)
    det_doc = read_json(ROOT / "detections" / rel)

    caption = (meta.get("description") or "").strip()
    text = (tr.get("text") or "").strip()
    segments = [{"start": s.get("start"), "text": str(s.get("text") or "")}
                for s in (tr.get("segments") or []) if isinstance(s, dict)]
    hashtags = list(dict.fromkeys(h.lower() for h in re.findall(r"#(\w+)", caption)))
    if details:
        # kind "reply" = a private person who commented (tools/details/README.md): left out
        mentions = ["@" + m["handle"] for m in details.get("mentions") or []
                    if isinstance(m, dict) and m.get("kind") == "mention" and m.get("handle")]
        stickers = list(dict.fromkeys(s.strip() for s in details.get("sticker_texts") or []
                                      if isinstance(s, str) and s.strip()))
        snd = details.get("sound") or {}
        ad = details.get("ad") or {}
    else:
        mentions = ["@" + m.strip() for m in re.findall(r"@([^@#\n]+)", caption) if m.strip()]
        stickers, snd, ad = [], {}, {}
    title = (snd.get("title") or meta.get("track") or "").strip()
    author = (snd.get("author") or meta.get("artist") or "").strip()
    original = snd.get("original") is True or bool(ORIGINAL_SOUND_RE.search(title))
    sound_text = " - ".join(x for x in (author, title) if x)
    comments = []
    if isinstance(comments_doc, dict):
        for c in comments_doc.get("comments") or []:
            if isinstance(c, dict) and isinstance(c.get("text"), str) and c["text"].strip():
                comments.append({"text": c["text"].strip()[:400], "likes": c.get("likes") or 0})
    detections = []
    if isinstance(det_doc, dict):
        for d in det_doc.get("detections") or []:
            if isinstance(d, dict) and d.get("status") == "confirmed":
                detections.append({"category": d.get("category"), "label": d.get("label"),
                                   "description": d.get("description"), "start": d.get("start")})
    det_texts = [f"{d['category']}: {d['label'] or ''}. {d['description'] or ''}".strip() for d in detections]
    ts = meta.get("timestamp")
    # Same rule as the prototype server (store.ts): any of the three flags counts as TikTok's commercial label.
    ad_flags = [f for f in ("is_ad", "ad_authorization", "brand_organic_type") if ad.get(f)] if details else []
    is_ad = bool(ad_flags) if details else None
    sources = {"transcript": [text] if text else [], "descriere": [caption] if caption else [],
               "text_pe_clip": stickers, "comentarii": [c["text"] for c in comments],
               "sunet": [sound_text] if sound_text else [], "detectii": det_texts,
               "eticheta_reclama": [AD_LABEL_TEXT] if is_ad else []}
    return {
        "video_id": vid, "platform": PLATFORM, "handle": handle, "display_name": meta.get("channel"),
        "url": meta.get("webpage_url"), "posted_at": now_iso(ts) if isinstance(ts, (int, float)) else None,
        "duration": meta.get("duration"), "caption": caption, "hashtags": hashtags, "mentions": mentions,
        "sound": {"text": sound_text, "original": original},
        "metrics": {"views": meta.get("view_count"), "likes": meta.get("like_count"),
                    "comments": meta.get("comment_count"), "shares": meta.get("repost_count"),
                    "saves": meta.get("save_count")},
        "tiktok_ad_label": is_ad, "tiktok_ad_flags": ad_flags, "sticker_texts": stickers,
        "transcript": {"language": tr.get("language"), "text": text},
        "segments": segments, "detections": detections, "det_texts": det_texts, "top_comments": comments,
        "has_details": details is not None, "detections_scanned": isinstance(det_doc, dict),
        "comments_fetched": isinstance(comments_doc, dict), "sources": sources,
    }


def clip_chars(clip: dict) -> int:
    return 600 + sum(len(t) for texts in clip["sources"].values() for t in texts)


def quote_second(clip: dict, quote: str) -> int | None:
    """Second of the transcript segment in which the quote starts, when the segments allow it."""
    pos, parts, starts = 0, [], []
    for s in clip.get("segments") or []:
        t = norm(s["text"])
        if not t:
            continue
        starts.append((pos, s.get("start")))
        parts.append(t)
        pos += len(t) + 1
    at = " ".join(parts).find(norm(quote))
    if at < 0:
        return None
    sec = None
    for p, start in starts:
        if p > at:
            break
        sec = start
    return int(sec) if isinstance(sec, (int, float)) else None


# ---------------------------------------------------------------- claims and the name index

def open_batches() -> dict[str, dict]:
    out = {}
    for f in CLAIMS.glob("*.json"):
        doc = read_json(f)
        if isinstance(doc, dict):
            out[f.stem] = doc
    return out


def save_batch(bid: str, batch: dict) -> None:
    if batch["ids"]:
        write_atomic(CLAIMS / f"{bid}.json", json.dumps(batch, ensure_ascii=False))
    else:
        (CLAIMS / f"{bid}.json").unlink(missing_ok=True)


def evidence_files() -> list[Path]:
    return sorted(EVID.glob("*/*.json"))


def index_add(index: dict, handle: str, updates: list[dict], criteria: dict) -> None:
    for u in updates:
        if criteria[u["criterion_id"]]["type"] == "list" and u.get("item"):
            names = index.setdefault(handle, {}).setdefault(u["criterion_id"], {}).setdefault(fold(u["item"]), {})
            names[u["item"]] = names.get(u["item"], 0) + 1


def load_index(criteria: dict) -> dict:
    """{handle: {criterion: {fold key: {spelling: clips}}}} of everything accepted so far."""
    index = read_json(ITEMS)
    if isinstance(index, dict):
        return index
    index = {}
    for f in evidence_files():
        doc = read_json(f)
        if doc:
            index_add(index, doc["handle"], doc.get("updates") or [], criteria)
    return index


def best_name(spellings: dict[str, int]) -> str:
    return sorted(spellings.items(), key=lambda kv: (-kv[1], kv[0]))[0][0]


def known_items(index: dict, handle: str) -> dict[str, list[str]]:
    out = {}
    for cid, keys in (index.get(handle) or {}).items():
        ranked = sorted(keys.values(), key=lambda sp: -sum(sp.values()))[:KNOWN_PER_CRITERION]
        out[cid] = [best_name(sp) for sp in ranked]
    return out


def known_brands(index: dict) -> list[str]:
    total: dict[str, dict[str, int]] = {}
    for per in index.values():
        for key, sp in (per.get("colaborari_comerciale") or {}).items():
            t = total.setdefault(key, {})
            for name, n in sp.items():
                t[name] = t.get(name, 0) + n
    ranked = sorted(total.values(), key=lambda sp: -sum(sp.values()))[:KNOWN_BRANDS]
    return sorted(best_name(sp) for sp in ranked)


def log_lines(lines: list[dict]) -> None:
    LOG.parent.mkdir(parents=True, exist_ok=True)
    with open(LOG, "a", encoding="utf-8") as log:
        for ln in lines:
            log.write(json.dumps(ln, ensure_ascii=False) + "\n")
        log.flush()
        os.fsync(log.fileno())


# ---------------------------------------------------------------- claim

def cmd_claim(agent: str, n: int, model: str, max_chars: int, handles: set[str] | None, ids: set[str] | None,
              which: str = "auto") -> None:
    n = max(1, min(n, MAX_BATCH))
    now = time.time()
    criteria = load_criteria()
    bid = f"{agent}-{time.strftime('%m%d-%H%M%S', time.gmtime(now))}-{secrets.token_hex(2)}"
    clips: list[dict] = []
    note = None
    with Lock():
        batches = open_batches()
        held: dict[str, str] = {}
        for b, info in batches.items():
            for i in info["ids"]:
                held[i] = b
        # Two passes. Inside a pass: rank = the clip's place in its account's newest-first list,
        # then the account, so every account's most recent clips come before anyone's older ones.
        order: dict[int, list] = {1: [], 2: []}
        waiting = 0                                   # pass 1 clips that have no transcript yet
        for handle, plan in clip_plan().items():
            if handles and handle not in handles:
                continue
            done = processed_ids(handle)
            for rank, (vid, p, transcribed) in enumerate(plan):
                if vid in done or (ids and vid not in ids):
                    continue
                if transcribed:
                    order[p].append((rank, handle, vid))
                elif p == 1:
                    waiting += 1
        touched: set[str] = set()
        chars = skipped = held_fresh = 0
        passes = [1, 2] if which == "auto" else [int(which)]
        for p in passes:
            if p == 2 and which == "auto" and (clips or waiting or held_fresh):
                break                                 # pass 2 only when pass 1 is exhausted
            for _, handle, vid in sorted(order[p]):
                if len(clips) >= n:
                    break
                holder = held.get(vid)
                if holder and now - batches[holder]["claimed_at"] < STALE:
                    held_fresh += p == 1
                    continue
                clip = build_clip(handle, vid)
                if clip is None:
                    continue                          # unreadable transcript or metadata
                size = clip_chars(clip)
                if clips and chars + size > max_chars:
                    skipped += 1                      # too long for what is left of this batch
                    if skipped >= 5:
                        break
                    continue
                if holder:                            # stale: take it over
                    batches[holder]["ids"].remove(vid)
                    batches[holder].setdefault("expired", []).append(vid)
                    touched.add(holder)
                chars += size
                clip["pass"] = p
                clips.append(clip)
        if not clips and which != "2" and (waiting or held_fresh):
            note = (f"pass 1 is not finished: {waiting} of its clips wait for a transcript and {held_fresh} are in "
                    "open batches; pass 2 is handed out only after that (or with --pass 2)")
        for b in touched:
            save_batch(b, batches[b])
        index = load_index(criteria) if clips else {}
        if clips:
            if not ITEMS.exists():
                write_atomic(ITEMS, json.dumps(index, ensure_ascii=False))
            CLAIMS.mkdir(parents=True, exist_ok=True)
            save_batch(bid, {"agent": agent, "model": model, "claimed_at": now, "attempts": 0,
                             "prompt_version": PROMPT_VERSION, "ids": [c["video_id"] for c in clips],
                             "clips": {c["video_id"]: c for c in clips}})
    out_clips = []
    for c in clips:
        c = {k: v for k, v in c.items() if k not in ("segments", "det_texts")}
        c["known_items"] = known_items(index, c["handle"])
        out_clips.append(c)
    print(json.dumps({
        "batch": bid if clips else None, "agent": agent, "model": model, "prompt_version": PROMPT_VERSION,
        "frames_used": FRAMES_USED, "claimed_at": now_iso(now), "stale_after_minutes": STALE // 60,
        "criteria": [c for c in criteria.values() if c["source"] == "llm"],
        "themes": list(THEMES), "formats": list(FORMATS), "evidence_types": list(EVIDENCE_TYPES),
        "quote_sources": list(SOURCES), "known_brands": known_brands(index), "note": note, "clips": out_clips,
    }, ensure_ascii=False))


# ---------------------------------------------------------------- validation

def check_quote(entry: dict, clip: dict) -> tuple[str, str, str] | None:
    """(reason, field, expected) when the quote of an update, theme or person does not hold."""
    quote, src = entry.get("quote"), entry.get("quote_source")
    if not isinstance(quote, str) or not quote.strip():
        return "missing_quote", "quote", "an exact fragment copied from the clip"
    if src not in SOURCES:
        return "invalid_quote_source", "quote_source", " | ".join(SOURCES)
    texts = clip["sources"].get(src) or []
    if not texts:
        return "quote_source_empty", "quote_source", f"this clip has no text under `{src}`"
    q = norm(quote)
    if len(q) < MIN_QUOTE:
        return "quote_too_short", "quote", f"at least {MIN_QUOTE} characters"
    if len(q) > MAX_QUOTE:
        return "quote_too_long", "quote", f"at most {MAX_QUOTE} characters; quote the decisive fragment"
    if not any(q in norm(t) for t in texts):
        return ("quote_not_in_source", "quote",
                f"a fragment copied character for character from `{src}` of this clip (one comment, not several)")
    return None


def check_evidence(entry: dict, in_dossier: bool, criterion: str | None = None) -> tuple[str, str, str] | None:
    et, src = entry.get("evidence_type"), entry.get("quote_source")
    if et not in EVIDENCE_TYPES:
        return "invalid_evidence_type", "evidence_type", " | ".join(EVIDENCE_TYPES)
    if et == "frame" and src != "detectii":
        return "frame_without_detection", "evidence_type", "`frame` only with quote_source `detectii` (no frames in this run)"
    if src == "detectii" and et not in ("frame", "ambiguu"):
        return "detection_not_frame", "evidence_type", "`frame` or `ambiguu` for a confirmed visual detection"
    if src == "comentarii" and criterion != "reactia_audientei" and et != "ambiguu":
        return "comment_evidence_not_ambiguous", "evidence_type", "`ambiguu`: a comment is what a viewer says, not the clip"
    if in_dossier and et == "reclama_marcata" and criterion != "colaborari_comerciale":
        return "ad_marker_wrong_criterion", "evidence_type", "`reclama_marcata` only for colaborari_comerciale"
    return None


def check_clip(entry: dict, clip: dict, criteria: dict) -> tuple[dict, list[dict]]:
    """Split one clip's result into what is accepted and what is rejected (with reason, field, expected)."""
    ok = {"updates": [], "brands": [], "themes": [], "people": [], "format": entry.get("format")}
    bad: list[dict] = []

    def reject(kind: str, k: int, e, why: tuple[str, str, str]) -> None:
        bad.append({"kind": kind, "index": k + 1, "reason": why[0], "field": why[1], "expected": why[2], "entry": e})

    if entry.get("format") not in FORMATS:
        reject("format", 0, entry.get("format"), ("invalid_format", "format", " | ".join(FORMATS)))
        ok["format"] = None
    all_text = fold_words(" ".join(t for texts in clip["sources"].values() for t in texts))
    seen: set[tuple[str, str]] = set()
    for k, u in enumerate(entry["updates"]):
        cid = u.get("criterion_id")
        crit = criteria.get(cid) if isinstance(cid, str) else None
        if crit is None:
            why = ("unknown_criterion", "criterion_id", " | ".join(c for c in criteria if criteria[c]["source"] == "llm"))
        elif crit["source"] != "llm":
            why = ("computed_criterion", "criterion_id", "a criterion of source llm; computed criteria are never written here")
        else:
            why = check_quote(u, clip) or check_evidence(u, True, cid)
        item = u.get("item")
        if not why and not one_line(u.get("summary"), MAX_SUMMARY, 10):
            why = ("missing_summary", "summary", f"one sentence in Romanian on one line, 10 to {MAX_SUMMARY} characters")
        if not why and crit["type"] == "list" and not (one_line(item, MAX_ITEM) and fold(item)):
            why = ("missing_item", "item", f"the element (brand, theme, song, language), at most {MAX_ITEM} characters")
        if not why and crit["type"] != "list" and item is not None:
            why = ("item_not_null", "item", f"null: {cid} is a text criterion")
        if not why and cid == "reactia_audientei" and u.get("quote_source") != "comentarii":
            why = ("reaction_not_from_comments", "quote_source", "`comentarii`")
        key = (cid, fold(item) if isinstance(item, str) else "")
        if not why and key in seen:
            why = ("duplicate_item", "item", "one update per criterion and item in a clip")
        code = u.get("promo_code")
        if not why and code is not None:
            if cid != "colaborari_comerciale" or not one_line(code, 40, 2):
                why = ("invalid_promo_code", "promo_code", "null, or the code itself, only on colaborari_comerciale")
            elif fold_words(code) not in all_text:
                why = ("promo_code_not_in_clip", "promo_code", "a code that is written or spoken in this clip")
        if (not why and u["evidence_type"] == "reclama_marcata" and code is None
                and not clip["sources"]["eticheta_reclama"] and not AD_MARKER_RE.search(all_text)):
            why = ("ad_marker_missing", "evidence_type",
                   "`mentiune_explicita`: the clip has no ad label, hashtag, paid-partnership wording or promo code")
        promoted = u.get("promoted")
        if not why and cid == "colaborari_comerciale" and not isinstance(promoted, bool):
            why = ("missing_promoted", "promoted", "true when the clip promotes, recommends or marks the brand as an ad; "
                   "false when the brand is only mentioned or seen in passing")
        if not why and cid == "colaborari_comerciale" and u["evidence_type"] == "reclama_marcata" and not promoted:
            why = ("ad_not_promoted", "promoted", "true: a brand marked as an ad is promoted")
        if not why and u.get("product") is not None and not one_line(u.get("product"), MAX_ITEM):
            why = ("invalid_product", "product", f"null or a short product name, at most {MAX_ITEM} characters")
        if why:
            reject("update", k, u, why)
            continue
        seen.add(key)
        sec = quote_second(clip, u["quote"]) if u["quote_source"] == "transcript" else None
        clean = {"criterion_id": cid, "item": item.strip() if isinstance(item, str) else None,
                 "summary": " ".join(u["summary"].split()), "quote": norm(u["quote"]),
                 "quote_source": u["quote_source"], "quote_sec": sec, "evidence_type": u["evidence_type"]}
        if cid == "colaborari_comerciale":
            clean["promoted"] = promoted
        ok["updates"].append(clean)
        if cid == "colaborari_comerciale":
            ok["brands"].append({"name": clean["item"], "product": (u.get("product") or "").strip() or None,
                                 "marked_ad": u["evidence_type"] == "reclama_marcata", "promoted": promoted,
                                 "promo_code": code.strip() if isinstance(code, str) else None,
                                 **{f: clean[f] for f in ("summary", "quote", "quote_source", "quote_sec", "evidence_type")}})
    themes_seen: set[str] = set()
    for k, t in enumerate(entry["themes"]):
        if t.get("theme") not in THEMES:
            why = ("unknown_theme", "theme", " | ".join(THEMES))
        else:
            why = check_quote(t, clip) or check_evidence(t, False)
        if not why and not one_line(t.get("summary"), MAX_SUMMARY, 10):
            why = ("missing_summary", "summary", f"one factual sentence in Romanian, 10 to {MAX_SUMMARY} characters")
        if not why and t["theme"] in themes_seen:
            why = ("duplicate_theme", "theme", "one entry per theme in a clip")
        if why:
            reject("theme", k, t, why)
            continue
        themes_seen.add(t["theme"])
        sec = quote_second(clip, t["quote"]) if t["quote_source"] == "transcript" else None
        ok["themes"].append({"theme": t["theme"], "summary": " ".join(t["summary"].split()), "quote": norm(t["quote"]),
                             "quote_source": t["quote_source"], "quote_sec": sec, "evidence_type": t["evidence_type"]})
    people_seen: set[str] = set()
    for k, p in enumerate(entry["people"]):
        name = p.get("name")
        why = None
        if not (one_line(name, MAX_ITEM, 2) and fold(name)):
            why = ("missing_name", "name", "the name exactly as written or spoken in the clip")
        why = why or check_quote(p, clip)
        if not why and p["quote_source"] in ("comentarii", "detectii", "sunet", "eticheta_reclama"):
            why = ("person_source_not_allowed", "quote_source", "transcript | descriere | text_pe_clip")
        if not why and not set(fold_words(name).split()) <= set(fold_words(p["quote"]).split()):
            why = ("name_not_in_quote", "name", "the name as it stands in the quote; do not correct or complete it")
        if not why and fold(name) in people_seen:
            why = ("duplicate_person", "name", "one entry per person in a clip")
        if why:
            reject("person", k, p, why)
            continue
        people_seen.add(fold(name))
        sec = quote_second(clip, p["quote"]) if p["quote_source"] == "transcript" else None
        ok["people"].append({"name": name.strip().lstrip("@"), "quote": norm(p["quote"]),
                             "quote_source": p["quote_source"], "quote_sec": sec})
    return ok, bad


def check_shape(data, batch: dict) -> tuple[list[str], dict[str, dict]]:
    """Problems that make the whole submission unusable. Returns (problems, entries by video id)."""
    errs: list[str] = []
    entries: dict[str, dict] = {}
    clips = data.get("clips")
    if not isinstance(clips, list):
        return ["`clips` must be the list from results.json"], {}
    known = set(batch["ids"]) | set(batch.get("expired", []))
    for k, e in enumerate(clips):
        where = f"clip {k + 1}"
        if not isinstance(e, dict) or not isinstance(e.get("video_id"), str):
            errs.append(f"{where}: must be an object with `video_id`")
            continue
        vid = e["video_id"]
        where = f"clip {k + 1} ({vid})"
        if vid not in known:
            errs.append(f"{where}: video_id_mismatch, this id is not a clip of the batch")
            continue
        if vid in entries:
            errs.append(f"{where}: appears twice")
        entries[vid] = e
        if not one_line(e.get("about"), MAX_SUMMARY, 10):
            errs.append(f"{where}: `about` must be one sentence on one line (10 to {MAX_SUMMARY} characters)")
        for field in ("updates", "themes", "people"):
            v = e.get(field)
            if not isinstance(v, list):
                errs.append(f"{where}: `{field}` must be a list; write [] when there is nothing, not null")
            elif any(not isinstance(x, dict) for x in v):
                errs.append(f"{where}: every entry of `{field}` must be an object")
    for vid in batch["ids"]:
        if vid not in entries:
            errs.append(f"clip {vid}: missing from `clips`; every clip of the batch needs an entry, even with empty lists")
    return errs, entries


# ---------------------------------------------------------------- submit

def make_card(clip: dict, ok: dict, about: str, prov: dict) -> dict:
    return {
        "video_id": clip["video_id"], "platform": PLATFORM, "handle": clip["handle"], "url": clip["url"],
        "posted_at": clip["posted_at"], "duration": clip["duration"], "language": clip["transcript"]["language"],
        "caption": clip["caption"], "hashtags": clip["hashtags"], "tagged": clip["mentions"],
        "sound": clip["sound"], "tiktok_ad_label": clip["tiktok_ad_label"],
        "tiktok_ad_flags": clip.get("tiktok_ad_flags", []),
        "has_speech": bool(clip["transcript"]["text"]), "transcript_chars": len(clip["transcript"]["text"]),
        "comments_seen": len(clip["top_comments"]) if clip["comments_fetched"] else None,
        "detections_scanned": clip["detections_scanned"], "detections_confirmed": clip["detections"],
        "about": " ".join(about.split()), "format": ok["format"],
        "brands": ok["brands"], "people": ok["people"], "themes": ok["themes"],
        "themes_checked": list(THEMES), **prov,
    }


def cmd_submit(agent: str) -> None:
    try:
        data = json.loads(sys.stdin.buffer.read().decode("utf-8-sig"))
    except (ValueError, UnicodeDecodeError) as e:
        die(f"REFUSED: stdin is not valid UTF-8 JSON ({e}). Nothing was written.")
    if not isinstance(data, dict) or not isinstance(data.get("batch"), str):
        die("REFUSED: input must be {\"batch\": ..., \"clips\": [...]} as in results.json. Nothing was written.")
    bid = data["batch"]
    criteria = load_criteria()
    with Lock():
        batch = open_batches().get(bid)
        if not batch:
            die(f"REFUSED: batch {bid!r} is not open (already submitted, or never claimed). Nothing was written.")
        if batch["agent"] != agent:
            die(f"REFUSED: batch {bid!r} belongs to agent {batch['agent']!r}, not {agent!r}. Nothing was written.")
        errs, entries = check_shape(data, batch)
        if errs:
            die("REFUSED, nothing was written. Fix results.json and submit again:\n  " + "\n  ".join(errs))
        results = {}
        for vid in batch["ids"]:
            results[vid] = check_clip(entries[vid], batch["clips"][vid], criteria)
        n_bad = sum(len(bad) for _, bad in results.values())
        ts = now_iso()
        base = {"ts": ts, "batch": bid, "agent": agent, "model": batch["model"], "prompt_version": batch["prompt_version"],
                "claimed_at": now_iso(batch["claimed_at"])}

        def show_bad() -> None:
            for vid in batch["ids"]:
                for b in results[vid][1]:
                    print(f"  clip {vid} · {b['kind']} {b['index']}: {b['reason']}; `{b['field']}` expected: {b['expected']}")

        if n_bad and batch.get("attempts", 0) == 0:
            batch["attempts"] = 1
            save_batch(bid, batch)
            reasons = Counter(b["reason"] for _, bad in results.values() for b in bad)
            log_lines([{**base, "event": "retry", "clips": len(batch["ids"]), "rejected": n_bad, "reasons": dict(reasons)}])
            print(f"RETURNED FOR CORRECTION, nothing was written: {n_bad} entries do not pass.")
            show_bad()
            print("Correct each entry in results.json (copy the quote again from clips.txt, or change the field "
                  "named above), or delete the entry if the clip does not support it. Then run the same submit "
                  "command once more: the second submit is final, and entries that still fail are dropped and logged.")
            sys.exit(3)

        index = load_index(criteria)
        lines, n_upd, n_card, files = [], 0, 0, {}
        for vid in batch["ids"]:
            ok, bad = results[vid]
            clip = batch["clips"][vid]
            prov = {"model": batch["model"], "agent": agent, "prompt_version": batch["prompt_version"],
                    "frames_used": FRAMES_USED, "batch": bid, "claimed_at": now_iso(batch["claimed_at"]),
                    "processed_at": ts}
            for b in bad:
                lines.append({**base, "event": "reject", "video_id": vid, "handle": clip["handle"], "stage": "dossier",
                              "kind": b["kind"], "reason": b["reason"],
                              "detail": {"field": b["field"], "expected": b["expected"]}, "entry": b["entry"]})
            lines.append({**base, "event": "diff", "video_id": vid, "handle": clip["handle"],
                          "updates": len(ok["updates"]), "themes": len(ok["themes"]), "people": len(ok["people"]),
                          "brands": len(ok["brands"]), "rejected": len(bad),
                          "file": f"dossier_diffs/{PLATFORM}/{clip['handle']}/{vid}.json"})
            evidence = {
                "video_id": vid, "platform": PLATFORM, "handle": clip["handle"], "posted_at": clip["posted_at"],
                "pass": clip.get("pass"), "updates": ok["updates"], "rejected_entries": len(bad), **prov,
                "inputs": {"transcript": "speech" if clip["transcript"]["text"] else "no_speech",
                           "transcript_chars": len(clip["transcript"]["text"]),
                           "comments": len(clip["top_comments"]), "detections_confirmed": len(clip["detections"]),
                           "details": clip["has_details"]},
            }
            files[vid] = (evidence, make_card(clip, ok, entries[vid]["about"], prov))
            n_upd += len(ok["updates"])
            n_card += len(ok["themes"]) + len(ok["people"])
        log_lines(lines)                         # log first: whatever is in a file is in the log too
        for vid in batch["ids"]:
            evidence, card = files[vid]
            write_atomic(CARDS / PLATFORM / evidence["handle"] / f"{vid}.json", dump(card))
            write_atomic(EVID / evidence["handle"] / f"{vid}.json", dump(evidence))   # last: marks the clip processed
            index_add(index, evidence["handle"], evidence["updates"], criteria)
        write_atomic(ITEMS, json.dumps(index, ensure_ascii=False))
        done, expired = list(batch["ids"]), batch.get("expired", [])
        batch["ids"] = []
        save_batch(bid, batch)
    print(f"ACCEPTED {len(done)} clips as {agent}/{batch['model']}: {n_upd} dossier updates, "
          f"{n_card} card themes and people written; {n_bad} entries rejected and logged.")
    if n_bad:
        show_bad()
    for vid in expired:
        print(f"skipped  {vid}: the claim went stale and the clip was handed to another agent")
    print(f"batch {bid} closed")


# ---------------------------------------------------------------- status

def read_log() -> list[dict]:
    out = []
    try:
        with open(LOG, encoding="utf-8") as fh:
            for ln in fh:
                if ln.strip():
                    out.append(json.loads(ln))
    except OSError:
        pass
    return out


def cmd_status() -> None:
    now = time.time()
    held: Counter = Counter()
    held_ids: set[str] = set()
    stale = 0
    for info in open_batches().values():
        if now - info["claimed_at"] < STALE:
            held[info["agent"]] += len(info["ids"])
            held_ids.update(info["ids"])
        else:
            stale += len(info["ids"])
    tot = {1: Counter(), 2: Counter()}
    print(f"{'':28}{'pass 1 (newest ' + str(PASS1_PER_ACCOUNT) + ')':^30}{'pass 2 (older)':^30}")
    print(f"{'creator':28}" + f"{'clips':>8}{'transcr.':>10}{'processed':>11} " * 2)
    for handle, plan in clip_plan().items():
        done = processed_ids(handle)
        row = {1: Counter(), 2: Counter()}
        for vid, p, transcribed in plan:
            row[p]["clips"] += 1
            row[p]["transcribed"] += transcribed
            row[p]["processed"] += vid in done
            row[p]["open"] += vid in held_ids and vid not in done
        for p in (1, 2):
            tot[p].update(row[p])
        print(f"{handle:28}" + "".join(f"{row[p]['clips']:>8}{row[p]['transcribed']:>10}{row[p]['processed']:>11} "
                                       for p in (1, 2)))
    print(f"{'TOTAL':28}" + "".join(f"{tot[p]['clips']:>8}{tot[p]['transcribed']:>10}{tot[p]['processed']:>11} "
                                    for p in (1, 2)))
    for p in (1, 2):
        t = tot[p]
        share = 100 * t["processed"] / t["clips"] if t["clips"] else 0
        print(f"\npass {p}: {t['processed']} of {t['clips']} clips processed ({share:.1f}%); "
              f"{t['transcribed'] - t['processed'] - t['open']} free to claim now, {t['open']} in open batches, "
              f"{t['clips'] - t['transcribed']} still without a transcript")
    print(f"pass 2 is handed out only when pass 1 has nothing left to process or to wait for. "
          f"Clips in stale batches, free to re-issue: {stale}")
    log = read_log()
    per: dict[str, Counter] = defaultdict(Counter)
    reasons: Counter = Counter()
    for ln in log:
        who = f"{ln.get('agent')}/{ln.get('model')}"
        if ln["event"] == "diff":
            per[who]["clips"] += 1
            per[who]["updates"] += ln["updates"]
            per[who]["empty"] += ln["updates"] == 0
        elif ln["event"] == "reject":
            per[who]["rejected"] += 1
            reasons[ln["reason"]] += 1
        elif ln["event"] == "retry":
            per[who]["returned"] += 1
    print(f"\n{'agent/model':44}{'clips':>7}{'updates':>9}{'empty':>7}{'rejected':>10}{'returned':>10}{'open':>6}")
    for who in sorted(per):
        c = per[who]
        print(f"{who:44}{c['clips']:>7}{c['updates']:>9}{c['empty']:>7}{c['rejected']:>10}{c['returned']:>10}"
              f"{held.get(who.split('/')[0], 0):>6}")
    if reasons:
        print("\nrejected entries by reason: " + ", ".join(f"{r} {n}" for r, n in reasons.most_common()))
    print(f"lines in {LOG.relative_to(ROOT)}: {len(log)}")


# ---------------------------------------------------------------- finalize

def near_duplicates(names: dict[str, dict]) -> list[dict]:
    """Pairs of items of one criterion that are probably the same thing. Reported, never merged."""
    keys = sorted(names)
    words = {k: fold_words(names[k]["name"]).split() for k in keys}
    out = []
    for i, a in enumerate(keys):
        for b in keys[i + 1:]:
            wa, wb = words[a], words[b]
            short, long_ = (wa, wb) if len(wa) <= len(wb) else (wb, wa)
            why = None
            if short and len(short) < len(long_) and (long_[:len(short)] == short or long_[-len(short):] == short):
                why = "one name contains the other"
            elif min(len(a), len(b)) >= 4:
                sm = difflib.SequenceMatcher(None, a, b)
                if sm.real_quick_ratio() >= 0.86 and sm.quick_ratio() >= 0.86 and sm.ratio() >= 0.86:
                    why = "spelling differs slightly"
            if why:
                out.append({"a": names[a]["name"], "a_clips": names[a]["clips"],
                            "b": names[b]["name"], "b_clips": names[b]["clips"], "why": why})
    return out


def card_search_text(card: dict) -> str:
    """The card as one clip of the doc/14 search template, in place of the full transcript."""
    def q(e: dict) -> str:
        sec = f" (sec. {e['quote_sec']})" if e.get("quote_sec") is not None else ""
        return f"{QUOTE_LABEL[e['quote_source']]}: „{e['quote']}”{sec}"
    lines = [f"--- id: {card['video_id']} · data: {(card['posted_at'] or '')[:10]}",
             f"descriere: {card['caption'] or '(fără)'}",
             f"rezumat: {card['about']}", f"format: {card['format'] or 'necunoscut'}"]
    if card.get("tiktok_ad_label"):
        lines.append("etichetă TikTok: clip marcat ca reclamă")
    for b in card["brands"]:
        kind = "reclamă marcată" if b["marked_ad"] else "promovat" if b.get("promoted") else "mențiune în treacăt"
        extra = "".join([f", produs: {b['product']}" if b.get("product") else "",
                         f", cod promoțional: {b['promo_code']}" if b.get("promo_code") else ""])
        lines.append(f"brand: {b['name']} ({kind}{extra}; {b['evidence_type']}) · {q(b)}")
    for p in card["people"]:
        lines.append(f"persoană numită: {p['name']} · {q(p)}")
    if card["tagged"]:
        lines.append("conturi taguite: " + ", ".join(card["tagged"]))
    for t in card["themes"]:
        lines.append(f"temă prezentă: {t['theme']} ({t['evidence_type']}): {t['summary']} · {q(t)}")
    if not card["themes"]:
        lines.append("teme prezente: niciuna dintre cele verificate")
    for d in card.get("detections_confirmed") or []:
        lines.append(f"detecție vizuală confirmată: {d['category']}: {d['label']}. {d['description']}")
    return "\n".join(lines)


def in_dossier(u: dict) -> bool:
    """A brand goes to the dossier only when promoted, recommended or marked as an ad."""
    if u["criterion_id"] != "colaborari_comerciale":
        return True
    p = u.get("promoted")
    return p if isinstance(p, bool) else u["evidence_type"] == "reclama_marcata"


def db_ids() -> tuple[dict[str, int], set[str], str]:
    """Influencer ids by handle and the ids of the clips in the database, read-only; the last good copy on failure."""
    def q(sql: str) -> list[str]:
        r = subprocess.run(["psql", "-d", DB_NAME, "-At", "-F", "\t", "-c", sql], capture_output=True, text=True, timeout=60)
        if r.returncode != 0:
            raise RuntimeError(r.stderr.strip()[:200])
        return [ln for ln in r.stdout.splitlines() if ln]
    try:
        inf = {h: int(i) for i, h in (ln.split("\t") for ln in q(f"SELECT id, handle FROM influencers WHERE platform = '{PLATFORM}'"))}
        vids = q("SELECT id FROM videos WHERE deleted_at IS NULL")
        write_atomic(DB_IDS, dump({"read_at": now_iso(), "influencers": inf, "videos": vids}))
        return inf, set(vids), "database"
    except Exception as e:      # psql missing, database down: use the last copy and say so
        doc = read_json(DB_IDS)
        if not doc:
            raise RuntimeError(f"cannot read influencer ids from the database and there is no earlier copy: {e}")
        return doc["influencers"], set(doc["videos"]), f"copy of {doc['read_at']} (database not reachable: {e})"


def write_proto_dossiers(by_handle: dict[str, list[dict]], canon: dict) -> str:
    """dossiers.json for the prototype server: DossierFact[] exactly as apps/api/src/proto/store.ts loads it.

    One fact per (influencer, clip, criterion, item), the key buildDossiers.ts merges on; `quote` is the bare
    fragment, at most 200 characters; clips that are not in the database are left out, the loader would skip them.
    """
    try:
        inf, vids, origin = db_ids()
    except RuntimeError as e:
        return f"dossiers.json NOT written: {e}"
    facts, seen, no_inf, no_vid, cut = [], set(), set(), 0, 0
    for handle in sorted(by_handle, key=lambda h: (inf.get(h, 0), h)):
        if handle not in inf:
            no_inf.add(handle)
            continue
        for d in sorted(by_handle[handle], key=lambda d: (d["posted_at"] or "", int(d["video_id"])), reverse=True):
            if d["video_id"] not in vids:
                no_vid += 1
                continue
            for u in d["updates"]:
                cid = u["criterion_id"]
                item = canon[cid][fold(u["item"])] if u["item"] is not None else None
                key = (inf[handle], d["video_id"], cid, item or "")
                if key in seen:
                    continue
                seen.add(key)
                quote = u["quote"]
                if len(quote) > MAX_QUOTE:      # written before the 200 limit: cut at a word, still an exact fragment
                    quote = quote[:MAX_QUOTE].rsplit(" ", 1)[0]
                    cut += 1
                facts.append({"influencer_id": inf[handle], "video_id": d["video_id"], "criterion_id": cid, "item": item,
                              "summary": u["summary"], "quote": quote, "evidence_type": u["evidence_type"]})
    write_if_changed(PROTO_DOSSIERS, json.dumps(facts, ensure_ascii=False, indent=1))
    note = "".join([f"; creators not in the database, left out: {', '.join(sorted(no_inf))}" if no_inf else "",
                    f"; clips not in the database, left out: {no_vid}" if no_vid else "",
                    f"; quotes cut to {MAX_QUOTE} characters: {cut}" if cut else ""])
    return (f"prototype server: {len(facts)} facts of {len({f['influencer_id'] for f in facts})} creators and "
            f"{len({f['video_id'] for f in facts})} clips in {PROTO_DOSSIERS.relative_to(ROOT)} (ids from the {origin}){note}")


def cmd_finalize() -> None:
    criteria = load_criteria()
    llm = [c for c in criteria.values() if c["source"] == "llm"]
    docs = [d for d in (read_json(f) for f in evidence_files()) if d]
    by_handle: dict[str, list[dict]] = defaultdict(list)
    for d in docs:
        by_handle[d["handle"]].append(d)
    # One spelling per item and criterion for the whole set, so the same brand is the same
    # string for every creator: the most frequent spelling among trivial variants.
    spellings: dict[str, dict[str, Counter]] = defaultdict(lambda: defaultdict(Counter))
    for d in docs:
        for u in d["updates"]:
            if u["item"] is not None:
                spellings[u["criterion_id"]][fold(u["item"])][u["item"]] += 1
    canon = {cid: {k: best_name(dict(sp)) for k, sp in keys.items()} for cid, keys in spellings.items()}
    folded = sum(1 for keys in spellings.values() for sp in keys.values() if len(sp) > 1)
    # The dossier keeps only promoted brands (the rule of the prototype server); the rest stay on the clip card.
    in_passing = 0
    for d in docs:
        kept = [u for u in d["updates"] if in_dossier(u)]
        in_passing += len(d["updates"]) - len(kept)
        d["updates"] = kept

    eligible = clip_ids_by_handle()
    written = 0
    index_rows, flags, overview = [], [], []
    global_names: dict[str, dict[str, dict]] = defaultdict(dict)
    for handle in sorted(by_handle):
        clips = sorted(by_handle[handle], key=lambda d: (d["posted_at"] or "", int(d["video_id"])))
        seen: set[tuple[str, str]] = set()
        per: dict[str, dict] = {c["id"]: {} for c in llm}       # criterion -> key -> stats
        for d in clips:
            updates = []
            for u in d["updates"]:
                cid = u["criterion_id"]
                key = fold(u["item"]) if u["item"] is not None else ""
                item = canon[cid][key] if u["item"] is not None else None
                action = "reinforce" if (cid, key) in seen else "add"
                seen.add((cid, key))
                sec = f" (sec. {u['quote_sec']})" if u.get("quote_sec") is not None else ""
                updates.append({"criterion_id": cid, "action": action, "item": item, "summary": u["summary"],
                                "quote": f"{QUOTE_LABEL[u['quote_source']]}: „{u['quote']}”{sec}",
                                "evidence_type": u["evidence_type"]})
                st = per[cid].setdefault(key, {"name": item, "clips": 0, "evidence": Counter(), "first": d["posted_at"],
                                               "last": d["posted_at"], "video_ids": [], "summaries": []})
                st["clips"] += 1
                st["evidence"][u["evidence_type"]] += 1
                st["last"] = d["posted_at"]
                st["video_ids"].append(d["video_id"])
                st["summaries"].append(u["summary"])
                if REVIEW_RE.search(fold_words(f"{item or ''} {u['summary']}")):
                    flags.append({"handle": handle, "video_id": d["video_id"], "where": cid, "item": item,
                                  "summary": u["summary"]})
            written += write_if_changed(FINAL / PLATFORM / handle / f"{d['video_id']}.json",
                                        dump({"video_id": d["video_id"], "updates": updates}))
            index_rows.append({"video_id": d["video_id"], "platform": PLATFORM, "handle": handle,
                               "posted_at": d["posted_at"], "updates": len(updates),
                               "file": f"dossier_diffs/final/{PLATFORM}/{handle}/{d['video_id']}.json",
                               "model": d["model"], "agent": d["agent"], "prompt_version": d["prompt_version"],
                               "frames_used": d["frames_used"], "processed_at": d["processed_at"]})
        # the per-creator summary
        n_el = len(eligible.get(handle, []))
        summ = {"handle": handle, "clips_processed": len(clips), "clips_eligible": n_el,
                "clips_without_updates": sum(1 for d in clips if not d["updates"]),
                "first_posted_at": clips[0]["posted_at"], "last_posted_at": clips[-1]["posted_at"],
                "frames_used": any(d["frames_used"] for d in clips), "criteria": {}}
        md = [f"# {handle}", "",
              f"{len(clips)} clipuri procesate din {n_el} cu transcriere, postate între "
              f"{(clips[0]['posted_at'] or '?')[:10]} și {(clips[-1]['posted_at'] or '?')[:10]}; "
              f"{summ['clips_without_updates']} fără nimic de raportat. Fără cadre (`frames_used: false`).", ""]
        for c in llm:
            cid, stats = c["id"], per[c["id"]]
            md += [f"## {c['name']} (`{cid}`)", ""]
            if not stats:
                summ["criteria"][cid] = {"type": c["type"], "clips": 0}
                md += [f"Nu sunt informații despre {c['name']}.", ""]
                continue
            if c["type"] == "list":
                items = sorted(stats.values(), key=lambda s: (-s["clips"], s["name"]))
                summ["criteria"][cid] = {"type": "list", "clips": len({v for s in items for v in s["video_ids"]}),
                                         "items": [{"name": s["name"], "count": s["clips"], "evidence_types": dict(s["evidence"]),
                                                    "first": s["first"], "last": s["last"], "video_ids": s["video_ids"]}
                                                   for s in items]}
                md += ["| Element | Clipuri | Tip dovadă | Primul | Ultimul |", "| --- | --- | --- | --- | --- |"]
                for s in items:
                    ev = ", ".join(f"{k} {n}" for k, n in s["evidence"].most_common())
                    md.append(f"| {s['name']} | {s['clips']} | {ev} | {(s['first'] or '')[:10]} | {(s['last'] or '')[:10]} |")
                    g = global_names[cid].setdefault(fold(s["name"]), {"name": s["name"], "clips": 0})
                    g["clips"] += s["clips"]
            else:
                s = stats[""]
                summ["criteria"][cid] = {"type": "text", "clips": s["clips"], "text": s["summaries"][-1],
                                         "evidence_types": dict(s["evidence"]), "video_ids": s["video_ids"]}
                md.append(f"{s['clips']} clipuri. Cele mai recente (cel mai nou întâi):")
                md += [f"- {t}" for t in reversed(s["summaries"][-5:])]
            md.append("")
        write_if_changed(SUMMARY / PLATFORM / f"{handle}.json", dump(summ))
        write_if_changed(SUMMARY / PLATFORM / f"{handle}.md", "\n".join(md))
        overview.append((handle, len(clips), n_el, sum(len(d["updates"]) for d in clips), summ["clips_without_updates"]))

    dups = {cid: near_duplicates(names) for cid, names in global_names.items()}
    dups = {cid: v for cid, v in dups.items() if v}
    write_if_changed(SUMMARY / "near_duplicates.json", dump(dups))
    write_if_changed(FINAL / "index.jsonl", "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in index_rows))
    proto = write_proto_dossiers(by_handle, canon)

    # rows shaped like ingest_rejects: no caption, transcript or name
    rej: dict[str, dict] = {}
    for ln in read_log():
        if ln["event"] == "reject":
            r = rej.setdefault(ln["video_id"], {"video_id": ln["video_id"], "stage": "dossier", "reason": ln["reason"],
                                                "detail": {"field": ln["detail"]["field"], "reasons": {}},
                                                "first_seen": ln["ts"], "last_seen": ln["ts"]})
            r["detail"]["reasons"][ln["reason"]] = r["detail"]["reasons"].get(ln["reason"], 0) + 1
            r["last_seen"] = ln["ts"]
    write_if_changed(FINAL / "rejects.jsonl", "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rej.values()))

    # clip cards: one JSONL, brand names in the same spelling as the diffs
    cards = []
    theme_count: Counter = Counter()
    brand_canon = canon.get("colaborari_comerciale", {})
    for f in sorted((CARDS / PLATFORM).glob("*/*.json")) if (CARDS / PLATFORM).is_dir() else []:
        card = read_json(f)
        if not card:
            continue
        for b in card["brands"]:
            b["name"] = brand_canon.get(fold(b["name"]), b["name"])
        for t in card["themes"]:
            theme_count[t["theme"]] += 1
            if REVIEW_RE.search(fold_words(t["summary"])):
                flags.append({"handle": card["handle"], "video_id": card["video_id"], "where": f"card.themes.{t['theme']}",
                              "item": None, "summary": t["summary"]})
        if REVIEW_RE.search(fold_words(card["about"])):
            flags.append({"handle": card["handle"], "video_id": card["video_id"], "where": "card.about", "item": None,
                          "summary": card["about"]})
        card["search_text"] = card_search_text(card)
        cards.append(card)
    cards.sort(key=lambda c: (c["handle"], c["posted_at"] or "", int(c["video_id"])))
    write_if_changed(CARDS / "cards.jsonl", "".join(json.dumps(c, ensure_ascii=False) + "\n" for c in cards))
    write_if_changed(SUMMARY / "review_flags.jsonl", "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in flags))

    ov = ["# Extragere dosar: stare", "", f"Generat la {now_iso()} de `process_queue.py finalize`. "
          f"Versiunea promptului: `{PROMPT_VERSION}`. Fără cadre.", "",
          "| Creator | Procesate | Cu transcriere | Update-uri | Fără nimic |", "| --- | --- | --- | --- | --- |"]
    ov += [f"| {h} | {p} | {e} | {u} | {z} |" for h, p, e, u, z in overview]
    ov += ["", f"Total: {len(docs)} clipuri, {sum(o[3] for o in overview)} update-uri, {len(cards)} carduri.", "",
           "## Teme prezente pe carduri", ""]
    ov += [f"- {t}: {theme_count.get(t, 0)} clipuri" for t in THEMES]
    ov += ["", "## Elemente aproape identice (de verificat de un om, nu au fost unite)", ""]
    for cid, pairs in dups.items():
        ov += [f"- `{cid}`: „{p['a']}” ({p['a_clips']}) și „{p['b']}” ({p['b_clips']}): {p['why']}" for p in pairs]
    if not dups:
        ov.append("Niciunul.")
    ov += ["", f"Variante triviale unite automat (majuscule, diacritice, spații): {folded}. "
           f"Rânduri de verificat pentru atribute personale: {len(flags)} (`review_flags.jsonl`)."]
    write_if_changed(SUMMARY / "overview.md", "\n".join(ov) + "\n")
    print(f"finalize: {len(docs)} clips of {len(by_handle)} creators; {written} DossierDiff files written or changed "
          f"in {FINAL.relative_to(ROOT)}/; {len(cards)} cards in {(CARDS / 'cards.jsonl').relative_to(ROOT)}")
    print(proto)
    print(f"brands mentioned in passing, kept on cards only: {in_passing}")
    print(f"trivial variants folded: {folded}; near-duplicate pairs to check: {sum(len(v) for v in dups.values())}; "
          f"review flags: {len(flags)}; clips with rejected entries: {len(rej)}")
    print(f"summaries: {SUMMARY.relative_to(ROOT)}/overview.md and {SUMMARY.relative_to(ROOT)}/{PLATFORM}/<handle>.md")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("claim")
    c.add_argument("agent")
    c.add_argument("n", type=int)
    c.add_argument("--model", required=True)
    c.add_argument("--max-chars", type=int, default=45000, help="text budget of a batch (about 3 characters per token)")
    c.add_argument("--handle", default="", help="only these creators, comma separated")
    c.add_argument("--ids", default="", help="only these clips, comma separated")
    c.add_argument("--pass", dest="which", choices=("auto", "1", "2"), default="auto",
                   help="auto: pass 1 (newest 150 per account), and pass 2 only when pass 1 is exhausted")
    s = sub.add_parser("submit")
    s.add_argument("agent")
    sub.add_parser("status")
    sub.add_parser("finalize")
    a = ap.parse_args()
    if a.cmd in ("claim", "submit") and not NAME_RE.match(a.agent):
        die("agent name: letters, digits, . _ - only (at most 40 characters)")
    if a.cmd == "claim":
        if not MODEL_RE.match(a.model):
            die("--model: a plain model name (letters, digits, . _ : -)")
        split = lambda s: {x.strip() for x in s.split(",") if x.strip()} or None
        cmd_claim(a.agent, a.n, a.model, a.max_chars, split(a.handle), split(a.ids), a.which)
    elif a.cmd == "submit":
        cmd_submit(a.agent)
    elif a.cmd == "status":
        cmd_status()
    else:
        cmd_finalize()


if __name__ == "__main__":
    main()
