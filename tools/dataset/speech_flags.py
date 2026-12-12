#!/usr/bin/env python3
"""Timestamps of flagged sentences in the transcripts.

For every transcribed clip, each sentence is checked against the keyword lists in `lexicons.txt`
(profanity, alcohol, gambling, tobacco_vape, politics, ...). Each hit becomes a flag:

    {"category": "profanity", "start": 12.4, "end": 15.1, "text": "the sentence",
     "terms": ["matched words"], "status": "candidate", "time_precision": "sentence_estimate"}

Whisper gives times per segment (often 20-30 s long), not per sentence, so a sentence's time is
estimated from its position inside the segment; expect an error of a few seconds. A flag is a
KEYWORD HIT, not a judgment: the word was said (or Whisper heard it). It says nothing about
context or about the person.

Output, on the compute box:
    speech_flags/tiktok/<handle>/<video_id>.json   one file per transcribed clip ("flags": [] if none)
    dataset/analysis/speech_flags.jsonl            every flag, one per line, with handle and video_id

    python3 speech_flags.py
"""
import json
import os
import re
import unicodedata
from collections import Counter
from pathlib import Path

ROOT = Path(os.environ.get("DATA_ROOT", "/srv/brandfit"))
HERE = Path(__file__).resolve().parent


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s)
    return "".join(c for c in s if not unicodedata.combining(c)).lower()


def load_lexicons() -> dict[str, re.Pattern]:
    cats, cur = {}, None
    for line in (HERE / "lexicons.txt").read_text("utf-8").splitlines():
        line = line.split("#")[0].strip()
        if not line:
            continue
        if line.startswith("[") and line.endswith("]"):
            cur = line[1:-1]
            cats[cur] = []
            continue
        if cur is None:
            continue
        t = norm(line)
        pat = re.escape(t[:-1]) + r"\w*" if t.endswith("*") else re.escape(t)
        cats[cur].append(pat.replace(r"\ ", r"\s+"))
    return {c: re.compile(r"(?<!\w)(?:" + "|".join(sorted(p, key=len, reverse=True)) + r")(?!\w)")
            for c, p in cats.items() if p}


def sentences(seg: dict):
    """(start, end, text) for each sentence of a segment, times by character position."""
    text, s, e = seg.get("text") or "", float(seg.get("start") or 0), float(seg.get("end") or 0)
    n = max(1, len(text))
    for m in re.finditer(r"[^.!?…]+[.!?…]*", text):
        t = m.group().strip()
        if t:
            yield (round(s + (e - s) * m.start() / n, 1), round(s + (e - s) * m.end() / n, 1), t)


def main() -> None:
    lex = load_lexicons()
    out_all = (ROOT / "dataset" / "analysis" / "speech_flags.jsonl").open("w", encoding="utf-8")
    clips = with_flags = 0
    per_cat = Counter()
    for f in sorted((ROOT / "transcripts").glob("*/*/*.json")):
        platform, handle, vid = f.parts[-3], f.parts[-2], f.stem
        try:
            tr = json.loads(f.read_text("utf-8"))
        except Exception:
            continue
        flags = []
        for seg in tr.get("segments") or []:
            for s, e, t in sentences(seg):
                nt = norm(t)
                for cat, rx in lex.items():
                    terms = sorted({m.group() for m in rx.finditer(nt)})
                    if terms:
                        flags.append({"category": cat, "start": s, "end": e, "text": t, "terms": terms,
                                      "status": "candidate", "time_precision": "sentence_estimate"})
        clips += 1
        with_flags += bool(flags)
        for fl in flags:
            per_cat[fl["category"]] += 1
            out_all.write(json.dumps({"platform": platform, "handle": handle, "video_id": vid} | fl,
                                     ensure_ascii=False) + "\n")
        dst = ROOT / "speech_flags" / platform / handle / f"{vid}.json"
        dst.parent.mkdir(parents=True, exist_ok=True)
        tmp = dst.with_suffix(".json.tmp")
        tmp.write_text(json.dumps({"video_id": vid, "platform": platform, "handle": handle,
                                   "language": tr.get("language"), "source": "lexicons.txt keyword match",
                                   "flags": flags}, ensure_ascii=False, indent=1), "utf-8")
        tmp.replace(dst)
    out_all.close()
    print(f"clips {clips}, with at least one flag {with_flags}, flags per category {dict(per_cat)}")


if __name__ == "__main__":
    main()
