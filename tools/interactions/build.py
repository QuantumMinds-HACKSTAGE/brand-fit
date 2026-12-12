#!/usr/bin/env python3
"""Mentions and collaborations between tracked influencers, into the stats database.

Follows doc/02 ("Potrivirea identității", "InteractionCandidate"): code finds who is tagged in a
post's description, an LLM then says what the post shows (collaboration, mention, conflict or
unclear), and only collaborations and mentions become `interactions`.

    python3 build.py candidates           # fill video_mentions and interaction_candidates; duets -> interactions
    python3 build.py export OUT.json      # unclassified candidates with their context, for the classifier
    python3 build.py apply VERDICTS.json  # store relations and write interactions
    python3 build.py status

Runs on the compute box (psql, local files). Everything can be run again: candidates already
classified keep their relation.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import unicodedata
from pathlib import Path

ROOT = Path(os.environ.get("DATA_ROOT", "/srv/brandfit"))
DB = os.environ.get("STATS_DB", "brandfit")
TAG = "$brandfit_json$"
RELATIONS = {"co_appearance", "mention", "conflict", "neclar"}


def psql(sql: str) -> list[str]:
    r = subprocess.run(["psql", "-d", DB, "-AtXq", "-v", "ON_ERROR_STOP=1", "-f", "-"],
                       input=sql, capture_output=True, text=True, encoding="utf-8")
    if r.returncode != 0:
        sys.exit(f"psql failed: {r.stderr[-600:]}")
    return [ln for ln in r.stdout.splitlines() if ln.strip()]


def rows(sql: str) -> list[dict]:
    return [json.loads(ln) for ln in psql(f"SELECT row_to_json(t) FROM ({sql}) t;")]


def lit(obj) -> str:
    raw = json.dumps(obj, ensure_ascii=False)
    assert TAG not in raw
    return f"{TAG}{raw}{TAG}::jsonb"


def norm(s: str) -> str:
    """Exact matching after normalisation: no diacritics, lower case, single spaces (doc/02)."""
    s = unicodedata.normalize("NFKD", s or "")
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", s.lower()).strip()


def candidates() -> None:
    infl = rows("SELECT id, handle, display_name, aliases FROM influencers WHERE platform = 'tiktok'")
    by_handle = {i["handle"].lower(): i for i in infl}
    # A display name is used only if it has 5+ characters and belongs to one account.
    names: dict[str, list] = {}
    for i in infl:
        names.setdefault(norm(i["display_name"] or ""), []).append(i)
    keys: list[tuple[str, dict, str]] = []          # (normalised text after @, influencer, method)
    for i in infl:
        keys.append((norm(i["handle"]), i, "handle"))
        dn = norm(i["display_name"] or "")
        if len(dn) >= 5 and len(names[dn]) == 1 and dn != norm(i["handle"]):
            keys.append((dn, i, "display_name"))
        for a in i["aliases"] or []:
            if norm(a):
                keys.append((norm(a), i, "alias"))

    vids = rows("SELECT v.id, v.influencer_id AS src, i.handle, v.caption, v.posted_at "
                "FROM videos v JOIN influencers i ON i.id = v.influencer_id")
    mentions, cands, duets = [], {}, []
    n_details = 0
    for v in vids:
        cap = v["caption"] or ""
        det = None
        f = ROOT / "details" / "tiktok" / v["handle"] / f"{v['id']}.json"
        if f.exists():
            try:
                det = json.loads(f.read_text(encoding="utf-8"))
            except ValueError:
                det = None
            if det and "error" in det:
                det = None
        pos = 0
        if det:                                      # the video page: real handles
            n_details += 1
            for m in det.get("mentions") or []:
                dst = by_handle.get((m.get("handle") or "").lower())
                if dst and dst["id"] == v["src"]:
                    continue                         # self-mention
                is_dst = bool(dst) and m.get("kind") == "mention"
                mentions.append({"video_id": v["id"], "position": pos, "src_id": v["src"],
                                 "raw_text": m.get("handle"), "handle": m.get("handle"),
                                 "user_id": m.get("user_id"), "kind": m.get("kind") or "mention",
                                 "source": "details", "dst_id": dst["id"] if is_dst else None,
                                 "match_method": "handle" if is_dst else None})
                pos += 1
                if is_dst:
                    cands[(v["id"], v["src"], dst["id"])] = {
                        "found_in": "tag_descriere", "match_method": "handle",
                        "fragment": f"@{m['handle']} (pagina clipului); descriere: {cap[:300]}"}
            d = det.get("duet_of") or {}
            dst = by_handle.get((d.get("handle") or "").lower())
            if dst and dst["id"] != v["src"]:
                duets.append({"video_id": v["id"], "src_id": v["src"], "dst_id": dst["id"],
                              "ts": v["posted_at"],
                              "evidence_text": f"duet cu clipul {d.get('video_id')} al @{d.get('handle')}"})
        else:                                        # only the caption text
            ncap = norm(cap)
            found: dict[int, tuple[int, str, dict]] = {}
            for key, i, method in keys:
                if i["id"] == v["src"]:
                    continue
                for m in re.finditer("@" + re.escape(key) + r"(?![a-z0-9_.])", ncap):
                    best = found.get(m.start())
                    if not best or len(key) > best[0]:
                        found[m.start()] = (len(key), method, i)
            taken = set()
            for start in sorted(found):
                _, method, i = found[start]
                taken.add(start)
                mentions.append({"video_id": v["id"], "position": pos, "src_id": v["src"],
                                 "raw_text": ncap[start + 1:start + 1 + found[start][0]], "handle": None,
                                 "user_id": None, "kind": "mention", "source": "description",
                                 "dst_id": i["id"], "match_method": method})
                pos += 1
                cands.setdefault((v["id"], v["src"], i["id"]), {
                    "found_in": "tag_descriere", "match_method": method, "fragment": cap[:400]})
            for m in re.finditer(r"@([\w.\-]+)", ncap):
                if m.start() in taken:
                    continue
                mentions.append({"video_id": v["id"], "position": pos, "src_id": v["src"],
                                 "raw_text": m.group(1), "handle": None, "user_id": None,
                                 "kind": "reply" if re.search(r"(replying to|ca raspuns pentru|raspuns catre)\s*$",
                                                              ncap[:m.start()]) else "mention",
                                 "source": "description", "dst_id": None, "match_method": None})
                pos += 1

    cand_rows = [{"video_id": k[0], "src_id": k[1], "dst_id": k[2], **c} for k, c in cands.items()]
    out = psql(f"""
BEGIN;
DELETE FROM video_mentions;
INSERT INTO video_mentions
SELECT * FROM jsonb_to_recordset({lit(mentions)}) AS x(video_id text, position int, src_id int,
       raw_text text, handle text, user_id text, kind text, source text, dst_id int, match_method text);
-- candidates that are gone and were never classified are dropped; classified ones stay
DELETE FROM interaction_candidates c WHERE relation IS NULL AND NOT EXISTS (
  SELECT 1 FROM jsonb_to_recordset({lit(cand_rows)}) AS x(video_id text, src_id int, dst_id int)
   WHERE x.video_id = c.video_id AND x.src_id = c.src_id AND x.dst_id = c.dst_id);
INSERT INTO interaction_candidates (video_id, src_id, dst_id, found_in, match_method, fragment)
SELECT * FROM jsonb_to_recordset({lit(cand_rows)}) AS x(video_id text, src_id int, dst_id int,
       found_in text, match_method text, fragment text)
ON CONFLICT (video_id, src_id, dst_id) DO NOTHING;
DELETE FROM interactions WHERE type = 'duet_stitch' AND source = 'metadata';
INSERT INTO interactions (video_id, src_id, dst_id, type, source, match_method, ts, evidence_text)
SELECT video_id, src_id, dst_id, 'duet_stitch', 'metadata', 'handle', ts, evidence_text
FROM jsonb_to_recordset({lit(duets)}) AS x(video_id text, src_id int, dst_id int, ts timestamptz, evidence_text text)
ON CONFLICT DO NOTHING;
COMMIT;
SELECT 'mentions ' || count(*) || ', to tracked ' || count(dst_id) FROM video_mentions;
SELECT 'candidates ' || count(*) || ', unclassified ' || count(*) FILTER (WHERE relation IS NULL) FROM interaction_candidates;
SELECT 'duet interactions ' || count(*) FROM interactions WHERE type = 'duet_stitch';
""")
    print(f"posts {len(vids)}, with video-page details {n_details}")
    print("\n".join(out))


def export(path: str) -> None:
    todo = rows("""
        SELECT c.video_id, s.handle AS creator, d.handle AS candidate, d.display_name AS candidate_name,
               c.found_in, c.fragment, v.posted_at, v.caption, v.top_comments
          FROM interaction_candidates c
          JOIN influencers s ON s.id = c.src_id JOIN influencers d ON d.id = c.dst_id
          JOIN videos v ON v.id = c.video_id
         WHERE c.relation IS NULL ORDER BY v.posted_at DESC""")
    for t in todo:
        f = ROOT / "transcripts" / "tiktok" / t["creator"] / f"{t['video_id']}.json"
        t["transcript"] = None
        if f.exists():
            try:
                t["transcript"] = (json.loads(f.read_text(encoding="utf-8")).get("text") or "")[:6000]
            except ValueError:
                pass
        t["top_comments"] = [c.get("text") for c in (t["top_comments"] or []) if c.get("text")][:10]
    Path(path).write_text(json.dumps(todo, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{len(todo)} candidates written to {path}")


def apply(path: str) -> None:
    """Verdicts: [{video_id, creator, candidate, relation, evidence, classified_by}]."""
    verdicts = json.loads(Path(path).read_text(encoding="utf-8"))
    bad = [v for v in verdicts if v.get("relation") not in RELATIONS
           or (v["relation"] != "neclar" and not (v.get("evidence") or "").strip())]
    if bad:
        sys.exit(f"{len(bad)} verdicts refused (unknown relation, or no evidence): {bad[:2]}")
    out = psql(f"""
BEGIN;
UPDATE interaction_candidates c
   SET relation = x.relation, evidence = x.evidence, classified_by = x.classified_by, classified_at = now()
  FROM jsonb_to_recordset({lit(verdicts)}) AS x(video_id text, creator text, candidate text,
       relation text, evidence text, classified_by text)
  JOIN influencers s ON s.handle = x.creator JOIN influencers d ON d.handle = x.candidate
 WHERE c.video_id = x.video_id AND c.src_id = s.id AND c.dst_id = d.id;
-- co_appearance and mention are stored; conflict never; neclar only for a tag in the description
DELETE FROM interactions WHERE source = 'llm' AND type IN ('co_appearance', 'mention');
INSERT INTO interactions (video_id, src_id, dst_id, type, source, match_method, ts, evidence_text)
SELECT c.video_id, c.src_id, c.dst_id,
       CASE WHEN c.relation = 'co_appearance' THEN 'co_appearance' ELSE 'mention' END,
       'llm', c.match_method, v.posted_at, coalesce(nullif(c.evidence, ''), c.fragment)
  FROM interaction_candidates c JOIN videos v ON v.id = c.video_id
 WHERE c.relation IN ('co_appearance', 'mention')
    OR (c.relation = 'neclar' AND c.found_in = 'tag_descriere')
ON CONFLICT DO NOTHING;
COMMIT;
SELECT r || ' ' || n FROM (SELECT coalesce(relation, 'unclassified') AS r, count(*) AS n FROM interaction_candidates GROUP BY 1) q ORDER BY 1;
SELECT 'interactions: ' || type || ' ' || count(*) FROM interactions GROUP BY type ORDER BY 1;
""")
    print("\n".join(out))


def status() -> None:
    print("\n".join(psql("""
SELECT 'mentions in descriptions: ' || count(*) || ' (to tracked influencers: ' || count(dst_id)
       || ', replies to commenters: ' || count(*) FILTER (WHERE kind = 'reply') || ')' FROM video_mentions;
SELECT 'candidates: ' || r || ' ' || n FROM (SELECT coalesce(relation, 'unclassified') AS r, count(*) AS n FROM interaction_candidates GROUP BY 1) q ORDER BY 1;
SELECT 'interactions: ' || type || ' ' || count(*) FROM interactions GROUP BY type ORDER BY 1;
SELECT 'pairs linked: ' || count(*) FROM influencer_links;
SELECT 'snowball accounts (tagged by 2+): ' || count(*) FROM snowball_report;
""")))


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "status"
    {"candidates": candidates, "status": status}.get(cmd, lambda: None)() if cmd in ("candidates", "status") \
        else {"export": export, "apply": apply}[cmd](sys.argv[2])
