"""One clip's prediction -> the two files the agents' submit step writes (evidence + card), validated by check_clip."""
from common import pq

VERSION = "cheap-rules-v1"


def build_records(clip, e, criteria, ts, missing_transcript=False, pass_=None, mode="precision-thresholds"):
    entry = {k: e[k] for k in ("format", "updates", "themes", "people")}
    entry["updates"] = [{k: v for k, v in u.items() if not k.startswith("_")} for u in e["updates"]]
    entry["themes"] = [{k: v for k, v in t.items() if not k.startswith("_")} for t in e["themes"]]
    ok, bad = pq.check_clip(entry, clip, criteria)
    meth = {(u["criterion_id"], pq.fold(u["item"] or "")): (u["_method"], u["_conf"]) for u in e["updates"]}
    for u in ok["updates"]:
        m_, c_ = meth.get((u["criterion_id"], pq.fold(u["item"] or "")), ("cheap", None))
        u["method"], u["confidence"] = m_, round(c_, 3) if c_ is not None else None
    for b in ok["brands"]:
        m_, c_ = meth.get(("colaborari_comerciale", pq.fold(b["name"])), ("dict", None))
        b["method"], b["confidence"] = m_, round(c_, 3) if c_ is not None else None
    tm = {t["theme"]: (t["_method"], t["_conf"]) for t in e["themes"]}
    for t in ok["themes"]:
        m_, c_ = tm.get(t["theme"], ("cheap", None))
        t["method"], t["confidence"] = m_, round(c_, 3) if c_ is not None else None
    ok["format"] = e["format"] if e["format"] in pq.FORMATS else "necunoscut"
    prov = {"model": VERSION, "agent": VERSION, "prompt_version": VERSION, "frames_used": False,
            "method": "cheap (rules + dictionary + classifiers; no LLM)", "processed_at": ts}
    evidence = {"video_id": clip["video_id"], "platform": "tiktok", "handle": clip["handle"],
                "posted_at": clip["posted_at"], "pass": pass_, "updates": ok["updates"], "rejected_entries": len(bad),
                **prov, "inputs": {"transcript": "speech" if clip["transcript"]["text"] else "no_speech",
                                   "transcript_chars": len(clip["transcript"]["text"]),
                                   "comments": len(clip["top_comments"]),
                                   "detections_confirmed": len(clip["detections"]), "details": clip["has_details"]}}
    card = pq.make_card(clip, ok, e["about"], prov)
    card["about_method"] = "extractive"
    card["format_method"] = "clf"
    card["format_confidence"] = e.get("format_confidence", round(e.get("_fconf", 0), 3))
    card["cheap_mode"] = mode
    if missing_transcript:
        card["transcript_missing"] = True
        card["has_speech"] = None
        card["about"] = "Clip netranscris încă; " + (
            "descrierea: „" + pq.norm(clip["caption"])[:120] + "”." if clip["caption"] else "fără descriere.")
    return evidence, card, len(bad), ok
