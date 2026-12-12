"""detect3 text priors (compute box, standard library only): moments and clips where the words
point to one of the six visual categories. A word is not evidence; it says where to look.

Sources, per clip: transcript segments (time estimated inside the segment from the position of the
word), speech_flags (the lexicon pass), caption and hashtags (meta), on-screen sticker text
(details), clip card themes (quote_sec when the agent gave one).

Writes /srv/brandfit/tmp/detect3/text_hits.jsonl, one hit per line:
  {platform, handle, video_id, category, t, source, terms, text}
t is null when the source has no time (caption, hashtags, stickers).
"""
import json
import re
import sys
import unicodedata
from pathlib import Path

ROOT = Path("/srv/brandfit")
OUT = ROOT / "tmp" / "detect3" / "text_hits.jsonl"

# Folded (lowercase, no diacritics). Each entry is a regex matched on word boundaries.
# Ambiguous Romanian words are only taken inside phrases: "vin" is also "I come", "rom" a people,
# "iarba" grass, "bataie de joc" mockery, "linie" a line of anything.
LEX = {
    "tutun_vape": [
        r"fum(ez|ezi|eaza|am|ati|at|atul|ator|atoare|atori|and)", r"tigar\w*", r"vap(e|ez|ezi|eaza|ing|er|eul|e-ul)",
        r"vapat", r"puf(uri|ul)? de vape", r"iqos", r"heets?\w*", r"terea", r"glo hyper", r"elf ?bar\w*",
        r"narghilea\w*", r"narghilele", r"shisha", r"hookah", r"trabuc\w*", r"cigar\w*", r"smok(e|ing|er)",
        r"tutun\w*", r"nicotin\w*", r"marlboro", r"winston", r"chesterfield", r"pall mall", r"dunhill", r"juul",
        r"\bkent\b", r"camel", r"filtru de tigara", r"bricheta",
    ],
    "alcool": [
        r"ber(e|ea|i|ile|ii|ita|ica)", r"(un|o|de|cu|sticla de|pahar de|paharul de|un pahar de) vin(ul)?",
        r"vin (rosu|alb|rose|fiert|spumant)", r"vinul", r"palinc\w*", r"tuic\w*", r"rachiu\w*", r"horinc\w*",
        r"vodc\w*", r"vodka", r"whisk(e)?y", r"coniac\w*", r"sampani\w*", r"champagne", r"prosecco", r"tequila",
        r"\bgin\b", r"jager\w*", r"jagermeister", r"aperol", r"spritz", r"cocktail\w*", r"cocteil\w*",
        r"shot(uri|urile|ul)", r"beer", r"wine", r"drunk", r"alcool\w*", r"alcohol\w*", r"(m-am|s-a|ne-am|v-ati|te-ai) imbatat",
        r"beat(a|i|e)? (crita|mort|turta)", r"mahmur\w*", r"\bciuc\b", r"ursus", r"timisoreana", r"heineken",
        r"stella artois", r"bergenbier", r"tuborg", r"corona", r"peroni", r"desperados", r"absolut vodka",
        r"jack daniel'?s", r"johnnie walker", r"bacardi", r"captain morgan", r"martini", r"baileys", r"hennessy",
        r"moet", r"\bbar(ul)?\b", r"club(ul)?", r"petrecere", r"party",
    ],
    "droguri": [
        r"drog(uri|urile|ul|at|ati|ata)?", r"cocain\w*", r"heroin\w*", r"marijuan\w*", r"cannabis", r"canabis",
        r"\bweed\b", r"\bjoint(ul|uri)?\b", r"\bblunt\b", r"\bbong\b", r"ecstasy", r"\bmdma\b", r"\blsd\b",
        r"ketamin\w*", r"etnobotanic\w*", r"\bspice\b", r"hasis\w*", r"\bhash\b", r"(o|niste|doua) liniu?t?e? de",
        r"trag(e|em)? pe nas", r"prafuri", r"\bpraf\b", r"iarba (de fumat|buna|aia)", r"fumat iarba", r"stoned",
        r"\bhigh\b", r"dealer\w*", r"pastil(e|a) de petrecere", r"ciuperci halucinogene", r"\bxtc\b",
    ],
    "violenta": [
        r"bat(aie|ai|aia|ut|uta|ut-o|ut-a)(?! de joc)", r"m-a batut", r"l-a batut", r"i-am dat (un|o) pumn",
        r"pumn(i|ul)?", r"lovit\w*", r"(il|o|te|va|ii) bat\b", r"cutit\w*", r"pistol\w*", r"\barm(a|e|ele) de foc",
        r"impusc\w*", r"sange", r"sangera\w*", r"injunghi\w*", r"\bfight\w*", r"punch\w*", r"\bgun\b", r"knife",
        r"blood", r"box(ul|er|eri)?", r"\bmma\b", r"k-?1", r"\bmeci de box", r"scandal", r"agresiv\w*",
        r"(il|o|te) omor\w*", r"cafteal\w*", r"incaierar\w*",
    ],
    "continut_sexual": [
        r"\bsex\w*", r"porn\w*", r"onlyfans", r"\bnud(a|e|ul|uri)?\b", r"\bnude\b", r"nudity", r"strip(tease|tiz)\w*",
        r"lenjerie intima", r"lingerie", r"(in|la) chiloti", r"(fara|n-are|nu are) (haine|chiloti|sutien)",
        r"\btate(le)?\b", r"\bsani(i)?\b", r"\bfund(ul)?\b", r"erotic\w*", r"\bxxx\b", r"18\+", r"sugar daddy",
        r"twerk\w*", r"pole ?dance",
    ],
    "gest_obscen": [
        r"degetul (mijlociu|din mijloc)", r"middle finger", r"\bfuck you\b", r"fak(-u|yu)", r"(iti|va) arat degetul",
        r"\bsug-o\b", r"\bfmm\b",
    ],
}
COMPILED = {c: re.compile(r"(?<![a-z0-9])(" + "|".join(p for p in ps) + r")(?![a-z0-9])") for c, ps in LEX.items()}
THEMES = set(LEX)
FLAG_MAP = {"alcohol": "alcool", "tobacco_vape": "tutun_vape"}


def fold(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "").lower()
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    return s.replace("ß", "ss")


def find(text: str) -> dict[str, list[tuple[int, str]]]:
    f = fold(text)
    out = {}
    for c, rx in COMPILED.items():
        hits = [(m.start(), m.group(0)) for m in rx.finditer(f)]
        if hits:
            out[c] = hits
    return out


def readj(p: Path):
    try:
        return json.loads(p.read_text("utf-8"))
    except (OSError, ValueError):
        return None


def main() -> None:
    OUT.parent.mkdir(parents=True, exist_ok=True)
    rows = []
    vids = sorted(ROOT.glob("videos/tiktok/*/*.mp4"))
    for media in vids:
        plat, handle, vid = "tiktok", media.parts[-2], media.stem
        base = {"platform": plat, "handle": handle, "video_id": vid}

        def add(cat, t, source, terms, text):
            rows.append({**base, "category": cat, "t": None if t is None else round(t, 1), "source": source,
                         "terms": sorted(set(terms))[:6], "text": (text or "")[:300]})

        tr = readj(ROOT / "transcripts" / plat / handle / f"{vid}.json") or {}
        for s in tr.get("segments") or []:
            text = s.get("text") or ""
            a, b = float(s.get("start", 0)), float(s.get("end", 0))
            for cat, hits in find(text).items():
                for pos, term in hits[:3]:
                    t = a + (b - a) * pos / max(len(text), 1)
                    add(cat, t, "transcript", [term], text)
        sf = readj(ROOT / "speech_flags" / plat / handle / f"{vid}.json") or {}
        for fl in sf.get("flags") or []:
            cat = FLAG_MAP.get(fl.get("category"))
            if cat:
                t = fl.get("word_start", fl.get("start"))
                add(cat, t, "speech_flag" + ("_bg" if fl.get("voice") == "background" else ""),
                    fl.get("terms") or [], fl.get("text"))
        meta = readj(ROOT / "meta" / plat / handle / f"{vid}.json") or {}
        cap = meta.get("description") or meta.get("title") or ""
        for cat, hits in find(cap.replace("#", " ")).items():
            add(cat, None, "caption", [h[1] for h in hits], cap)
        det = readj(ROOT / "details" / plat / handle / f"{vid}.json") or {}
        st = " | ".join(det.get("sticker_texts") or [])
        for cat, hits in find(st).items():
            add(cat, None, "sticker", [h[1] for h in hits], st)
        card = readj(ROOT / "clip_cards" / plat / handle / f"{vid}.json") or {}
        for th in card.get("themes") or []:
            cat = th.get("theme")
            if cat in THEMES:
                add(cat, th.get("quote_sec") if th.get("quote_source") == "transcript" else None,
                    "clip_card:" + str(th.get("evidence_type")), [], (th.get("summary") or "") + " | " + (th.get("quote") or ""))
    tmp = OUT.with_suffix(".tmp")
    tmp.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), "utf-8")
    tmp.replace(OUT)
    from collections import Counter
    c = Counter((r["category"], r["source"].split(":")[0]) for r in rows)
    clips = Counter()
    for cat in LEX:
        clips[cat] = len({r["video_id"] for r in rows if r["category"] == cat})
    print(len(vids), "clips;", len(rows), "hits")
    for k, v in sorted(c.items()):
        print(k, v)
    print("clips per category:", dict(clips))


if __name__ == "__main__":
    sys.exit(main())
