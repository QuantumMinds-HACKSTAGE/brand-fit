"""Fields that need no model: language, market, sound, audience-reaction presence, ad markers, keyword themes.
Every function returns candidates with an exact quote taken from one source of the clip."""
import re
import unicodedata
from functools import lru_cache
from pathlib import Path

from common import HERE, fold_words, pq


# ------------------------------------------------------------------ text helpers
def strip_tags(s: str) -> str:
    s = re.sub(r"#\w+", " ", s or "")
    s = re.sub(r"@[\w.]+", " ", s)
    s = re.sub(r"https?://\S+", " ", s)
    return " ".join(s.split())


def words(s: str) -> list[str]:
    return re.findall(r"[^\W\d_]+", fold_words(s))


def sentences(text: str, max_len: int = 200) -> list[str]:
    """Pieces of the text, each a verbatim substring (after whitespace normalisation) and at most `max_len` characters."""
    out = []
    for m in re.finditer(r"[^.!?…\n]+[.!?…]*", text or ""):
        t = " ".join(m.group().split())
        if len(t) < 3:
            continue
        while len(t) > max_len:                      # long run-on: cut at a space
            cut = t.rfind(" ", 0, max_len)
            cut = cut if cut > 40 else max_len
            out.append(t[:cut].strip())
            t = t[cut:].strip()
        if len(t) >= 3:
            out.append(t)
    return out


def window(text: str, start: int, end: int, max_len: int = 160) -> str:
    """A verbatim fragment of `text` around [start, end), at most max_len characters, cut at spaces."""
    text = " ".join(text.split())
    if end - start >= max_len:
        return text[start:start + max_len].strip()
    pad = (max_len - (end - start)) // 2
    a, b = max(0, start - pad), min(len(text), end + pad)
    if a > 0:
        sp = text.find(" ", a)
        a = sp + 1 if 0 <= sp < start else a
    if b < len(text):
        sp = text.rfind(" ", end, b)
        b = sp if sp > end else b
    return text[a:b].strip()


# ------------------------------------------------------------------ language
STOP = {
    "ro": "si sa in la de cu pe nu ca ce este sunt am ai are mai dar sau daca pentru care din foarte asta aceasta "
          "acum cand cum eu tu el ea noi voi ei ele mi ti imi iti se ma te va un o niste fost fi vrea vreau "
          "doar tot toate nici deja apoi atunci unde aici acolo bine da prea ne le lui lor al ale sau cat",
    "en": "the and of to in is you that it for on with this was are have be at or as your not but they we my "
          "me he she his her so if just what about all out up one like do can will how when from had has them "
          "there their would get got im dont its",
    "fr": "le la les de des du un une et est que qui dans pour pas sur au avec ce cette je tu il elle nous vous "
          "ils ne se en plus mais ou par sont ca comme mon ma mes tout aussi fait etre avoir y cest j",
    "es": "el la los las de del un una y es que en por con para no se su al lo como mas pero sus le ya o este "
          "si porque esta entre cuando muy sin sobre tambien me hasta hay donde quien desde todo nos yo tu",
    "it": "il lo la i gli le di del un una e che in per con non si su al come piu ma sono questo questa anche "
          "se ho hai ha io tu lui lei noi voi loro mi ti ci della nel nella dei delle",
    "de": "der die das den dem des ein eine und ist nicht ich du er sie es wir ihr mit von zu auf fur im "
          "auch aber wie wenn dass hat sind war bei nach noch nur oder so was",
    "pt": "o a os as de do da dos das um uma e que em para com nao se por mais mas como foi sao ao eu tu ele "
          "ela nos voce tem muito isso esta ja so",
}
STOPSETS = {k: set(v.split()) for k, v in STOP.items()}
LANG_NAME = {"ro": "română", "en": "engleză", "fr": "franceză", "es": "spaniolă", "it": "italiană",
             "de": "germană", "pt": "portugheză", "ru": "rusă", "pl": "poloneză", "ko": "coreeană",
             "ja": "japoneză", "ar": "arabă", "tr": "turcă", "nl": "olandeză", "hu": "maghiară"}
RO_CHARS = re.compile(r"[ăâîșțşţ]", re.I)


def detect_language(text: str, hint: str | None = None) -> tuple[str | None, float, int]:
    """(code, share of stopwords of the winner, word count). Stopword vote among 7 languages; `hint` is Whisper's code."""
    if re.search(r"[Ѐ-ӿ]", text):
        return "ru", 1.0, len(text.split())
    ws = words(text)
    if len(ws) < 3:
        return None, 0.0, len(ws)
    score = {}
    for lang, sw in STOPSETS.items():
        score[lang] = sum(w in sw for w in ws) / len(ws)
    if RO_CHARS.search(text):
        score["ro"] += 0.04
    if hint in score:
        score[hint] += 0.02
    best = max(score, key=score.get)
    return (best if score[best] >= 0.08 else None), score[best], len(ws)


# ------------------------------------------------------------------ market
RO_PLACES = ("bucuresti|cluj|napoca|iasi|timisoara|brasov|sibiu|constanta|craiova|oradea|galati|ploiesti|"
             "pitesti|arad|bacau|suceava|targu mures|baia mare|satu mare|buzau|botosani|piatra neamt|"
             "romania|romaniei|romanesc|romaneasc\\w*|mamaia|vama veche|sinaia|predeal|otopeni|ilfov|moldova|"
             "transilvania|oltenia|dobrogea|banat|bihor|maramures|valcea|prahova|dambovita")
MARKET_RE = re.compile(r"(?<![a-z0-9])(?:(?:\d[\d.,]*\s*(?:de\s+)?(?:lei|ron|leu)\b)|\blei\b|\bron\b|"
                       r"(?:" + RO_PLACES + r"))(?![a-z0-9])")


def fold_keep_map(s: str) -> tuple[str, list[int]]:
    """Folded (no diacritics, lower case) text plus, for every folded char, its index in the original."""
    out, idx = [], []
    for i, ch in enumerate(s):
        d = unicodedata.normalize("NFKD", ch)
        d = "".join(c for c in d if not unicodedata.combining(c)).lower()
        for c in d:
            out.append(c)
            idx.append(i)
    return "".join(out), idx


def find_market(clip: dict):
    """First place where the clip itself says it is about Romania: prices in lei, a Romanian place name."""
    for src in ("transcript", "descriere", "text_pe_clip"):
        for text in clip["sources"][src]:
            t = " ".join(text.split())
            f, idx = fold_keep_map(t)
            m = MARKET_RE.search(f)
            if m:
                a, b = idx[m.start()], idx[m.end() - 1] + 1
                return src, window(t, a, b), m.group().strip()
    return None


# ------------------------------------------------------------------ ads
PROMO_RE = re.compile(r"\b(?:cod(?:ul)?|code|cupon(?:ul)?|voucher)\s*:?\s*[\"„'(]?([A-Za-z][A-Za-z0-9]{2,19})\b")
PROMO_STOP = set("de la cu pe in si sa nu un o din pentru este".split())
HASHTAG_AD_RE = re.compile(r"#(ad|ads|reclama|reclam[aă]|publicitate|sponsored|sponsorizat|paidpartnership|"
                           r"paidproject\w*|collab|colaborare|parteneriat\w*|gifted|pr|prgift|advertisement)\b", re.I)
PAID_BY_RE = re.compile(r"#(?:paidproject(?:by|with)?|sponsoredby|ad(?:by|with)|partner(?:ship)?with|in\s*parteneriat\s*cu)(\w+)", re.I)
PARTNER_RE = re.compile(r"(?:parteneriat|colaborare|in colaborare|in parteneriat) cu\s+(@?[A-Z][\w'&.-]+(?:\s+[A-Z][\w'&.-]+)?)")


def ad_markers(clip: dict) -> dict:
    """Mechanical ad markers of a clip: TikTok label, #ad-like hashtags, a promo code."""
    cap = clip["caption"] or ""
    stick = " ".join(clip["sticker_texts"])
    tr = clip["transcript"]["text"]
    m = {"label": bool(clip["tiktok_ad_label"]), "hashtag": None, "code": None, "paid_by": None, "partner": None}
    h = HASHTAG_AD_RE.search(cap) or HASHTAG_AD_RE.search(stick)
    if h:
        m["hashtag"] = h.group(0)
    for text in (cap, stick, tr):
        for c in PROMO_RE.finditer(text):
            code = c.group(1)
            if code.casefold() in PROMO_STOP or code.islower() and len(code) < 4:
                continue
            if code.isupper() or re.search(r"\d", code) or text is cap:
                m["code"] = code
                m["code_context"] = (text, c.group(0))
                break
        if m["code"]:
            break
    p = PAID_BY_RE.search(cap)
    if p:
        m["paid_by"] = p.group(1)
    q = PARTNER_RE.search(cap)
    if q:
        m["partner"] = q.group(1)
    return m


# ------------------------------------------------------------------ sound
def music_item(clip: dict):
    """The sound line, when it is a published track (same rule as the agents' prompt)."""
    s = clip["sound"]
    if s["text"] and not s["original"]:
        return s["text"]
    return None


# ------------------------------------------------------------------ audience reaction
def real_comments(clip: dict) -> list[dict]:
    return [c for c in clip["top_comments"] if len(words(c["text"])) >= 1]


def reaction(clip: dict):
    """At least three comments with real words (the agents' rule). Quote = the most liked comment with 2+ words."""
    cs = [c for c in clip["top_comments"] if len(words(c["text"])) >= 2]
    if len(real_comments(clip)) < 3 or not cs:
        return None
    best = max(cs, key=lambda c: (c["likes"] or 0, len(c["text"])))
    q = sentences(best["text"])[0] if len(best["text"]) > 200 else " ".join(best["text"].split())
    langs = {}
    for c in cs:
        code, sc, n = detect_language(c["text"])
        if code:
            langs[code] = langs.get(code, 0) + 1
    main = max(langs, key=langs.get) if langs else None
    return {"quote": q, "language": main, "n": len(cs)}


# ------------------------------------------------------------------ keyword themes
CAT_TO_THEME = {"profanity": "limbaj_vulgar", "alcohol": "alcool", "gambling": "pariuri",
                "tobacco_vape": "tutun_vape", "politics": "continut_politic",
                "drugs": "droguri", "violence": "violenta", "sexual": "continut_sexual",
                "medical": "afirmatii_medicale", "financial": "afirmatii_financiare",
                "stunts": "cascadorii_periculoase", "kids": "continut_pentru_copii", "controversy": "controversa"}


def _compile(path: Path):
    cats, cur = {}, None
    for line in path.read_text("utf-8").splitlines():
        line = line.split("#")[0].strip()
        if not line:
            continue
        if line.startswith("[") and line.endswith("]"):
            cur = line[1:-1]
            cats.setdefault(cur, [])
            continue
        if cur is None:
            continue
        t = fold_words(line.rstrip("*"))
        if not t:
            continue
        pat = re.escape(t) + r"\w*" if line.endswith("*") else re.escape(t)
        cats[cur].append(pat.replace(r"\ ", r"\s+"))
    return {c: re.compile(r"(?<!\w)(?:" + "|".join(sorted(p, key=len, reverse=True)) + r")(?!\w)")
            for c, p in cats.items() if p}


@lru_cache(maxsize=1)
def lexicons():
    lex = {}
    for p in (HERE.parent / "dataset" / "lexicons.txt", HERE / "lexicons.txt"):
        if p.exists():
            for c, rx in _compile(p).items():
                lex[c] = rx
    for p in (HERE / "lexicons_extra.txt", Path("/srv/brandfit/repo-tools/cheap/lexicons_extra.txt")):
        if p.exists():
            for c, rx in _compile(p).items():
                lex[c] = rx
            break
    return lex


def theme_hits(clip: dict) -> dict[str, dict]:
    """theme -> {src, quote, terms}. Sources: transcript, caption, text on the video. Never the comments."""
    out = {}
    for cat, rx in lexicons().items():
        theme = CAT_TO_THEME.get(cat)
        if not theme:
            continue
        for src in ("transcript", "descriere", "text_pe_clip"):
            for text in clip["sources"][src]:
                for s in sentences(text):
                    f = fold_words(s)
                    m = rx.search(f)
                    if m:
                        out.setdefault(theme, {"src": src, "quote": s, "terms": set(), "n": 0})
                        out[theme]["terms"].add(m.group())
                        out[theme]["n"] += 1
                        break
    return out
