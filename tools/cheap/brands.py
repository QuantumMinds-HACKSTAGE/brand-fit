"""Brand dictionary learned from the agents' accepted brand items (and their misheard spellings), plus the
`promoted` classifier. Matching returns, per brand, a verbatim quote taken from the matching sentence."""
import difflib
import re
from collections import Counter, defaultdict

import numpy as np

from common import fold, fold_words
import rules

SRC_ORDER = ("descriere", "text_pe_clip", "transcript")

# Rule against brand names that are ordinary words (false positives found by reading the disagreements):
#  - STRICT: names that are also common words, places or first names. A match counts only as a @tag, a #hashtag, or when the
#    brand is already confirmed for this creator by an agent label.
#  - capitalisation: any other single-word surface that is written in lower case in most of its running-text occurrences
#    across the corpus (lower-case share >= 0.6, at least 8 occurrences) needs a capitalised, tagged or hashtag
#    occurrence, or a brand confirmed for the creator.
#  - GENERIC: product nouns that are not brands are never matched.
STRICT = {"columbia", "jordan", "mac", "boss", "easy", "diesel", "fiat", "orange", "apple", "shell", "mango", "dove",
          "target", "puma", "zara", "ford", "gap", "next", "free", "sky", "play", "go", "one", "king", "star", "max",
          "plus", "pro", "city", "sport", "bio", "mix", "top", "smart", "red", "blue", "gold"}
GENERIC = {"sandwich maker", "air fryer", "airfryer", "telefon", "laptop", "televizor", "masina", "robot", "blender",
           "cafea", "bere", "vin", "tigara", "parfum", "crema", "tableta", "casti", "mouse", "tastatura", "monitor",
           "aspirator", "cuptor", "frigider", "pizza", "burger", "sandwich", "kebab", "gogosi", "tort"}
TOKEN_RE = re.compile(r"[#@]?\w+", re.U)


def token_forms(text: str, surface: str):
    """For a single-word surface: the original tokens of `text` whose folded form equals it, as (token, prefix)."""
    out = []
    for m in TOKEN_RE.finditer(text):
        tok = m.group()
        pre = tok[0] if tok[0] in "#@" else ""
        if fold_words(tok.lstrip("#@")) == surface:
            out.append((tok.lstrip("#@"), pre))
    return out


def compact(s: str) -> str:
    return fold(s)


def surface_forms_from_label(item: str, quote: str, source: str):
    """(canonical surface, alias or None). The alias is the word group of the quote that is closest to the item
    when the quote does not contain the item itself (transcript 'Volt' for item 'Wolt')."""
    fi = fold_words(item)
    fq = fold_words(quote)
    if not fi:
        return None, None
    if re.search(r"(?<!\w)" + re.escape(fi) + r"(?!\w)", fq) or compact(item) in compact(quote):
        return fi, None
    if source not in ("transcript", "descriere", "text_pe_clip"):
        return fi, None
    toks = fq.split()
    ci = compact(item)
    best, best_r = None, 0.0
    for n in (1, 2, 3):
        for i in range(len(toks) - n + 1):
            w = " ".join(toks[i:i + n])
            cw = compact(w)
            if len(cw) < 3 or cw == ci:
                continue
            r = difflib.SequenceMatcher(None, ci, cw).ratio()
            if r > best_r:
                best, best_r = w, r
    if best and best_r >= 0.62:
        return fi, best
    return fi, None


class BrandDict:
    def __init__(self, min_precision=0.5):
        self.min_precision = min_precision
        self.surface = {}          # folded surface -> item (canonical, most frequent spelling)
        self.stats = {}            # surface -> (matches, reported)
        self.prior = {}            # item -> (n reported, n promoted)
        self.handles = {}          # compact handle -> item
        self.rx = None
        self.kinds = {}
        self.confirmed = defaultdict(set)   # handle -> folded items an agent confirmed for that creator
        self.needs_cap = set()              # single-word surfaces that are often ordinary lower-case words

    # ---------------------------------------------------------------- fit
    def fit(self, rows):
        spelling = defaultdict(Counter)
        cand = defaultdict(Counter)      # surface -> Counter(item)
        alias_support = Counter()
        prior = defaultdict(lambda: [0, 0])
        handle_votes = defaultdict(Counter)
        for r in rows:
            clip = r["clip"]
            for u in r["diff"]["updates"]:
                if u["criterion_id"] != "colaborari_comerciale" or not u.get("item"):
                    continue
                item = u["item"].strip()
                self.confirmed[r["handle"]].add(fold(item))
                spelling[fold(item)][item] += 1
                prior[item][0] += 1
                prior[item][1] += bool(u.get("promoted"))
                s, alias = surface_forms_from_label(item, u["quote"], u["quote_source"])
                if s:
                    cand[s][item] += 1
                if alias:
                    cand[alias][item] += 1
                    alias_support[alias] += 1
                for h in clip["mentions"]:
                    ch = compact(h)
                    if ch and (compact(item) in ch or ch in compact(item)) and len(ch) >= 4:
                        handle_votes[ch][item] += 1
        # canonical spelling per folded key
        self.canon = {k: c.most_common(1)[0][0] for k, c in spelling.items()}
        self.prior = {k: tuple(v) for k, v in prior.items()}
        self.handles = {h: c.most_common(1)[0][0] for h, c in handle_votes.items()}
        surf = {}
        for s, c in cand.items():
            item = c.most_common(1)[0][0]
            item = self.canon.get(fold(item), item)
            surf[s] = item
        # canonical names always count as surface forms
        for k, item in self.canon.items():
            fi = fold_words(item)
            if fi and fi not in surf:
                surf[fi] = item
        self.surface = {s: i for s, i in surf.items() if len(compact(s)) >= 3 and not s.isdigit() and s not in GENERIC
                        and fold_words(i) not in GENERIC}
        self._compile()
        # lower-case share of every single-word surface in running text (hashtags and tags excluded)
        single = {s for s in self.surface if " " not in s}
        low, cap = Counter(), Counter()
        for r in rows:
            for src in SRC_ORDER:
                for t in r["clip"]["sources"][src]:
                    for m in TOKEN_RE.finditer(t):
                        tok = m.group()
                        if tok[0] in "#@":
                            continue
                        f = fold_words(tok)
                        if f in single:
                            (cap if tok[0].isupper() else low)[f] += 1
        self.needs_cap = {s for s in single if low[s] + cap[s] >= 8 and low[s] / (low[s] + cap[s]) >= 0.6}
        # precision of every surface on the training clips: how often a match is a reported brand
        match, rep = Counter(), Counter()
        for r in rows:
            found = self.find_surfaces(r["clip"])
            reported = {fold(u["item"]) for u in r["diff"]["updates"]
                        if u["criterion_id"] == "colaborari_comerciale" and u.get("item")}
            for s in found:
                match[s] += 1
                rep[s] += fold(self.surface[s]) in reported
        keep = {}
        for s, item in self.surface.items():
            m, k = match[s], rep[s]
            self.stats[s] = (m, k)
            if m == 0:
                keep[s] = item           # seen only in a quote of another source (hashtag, tag): keep, no evidence either way
            elif k / m >= self.min_precision:
                keep[s] = item
        self.surface = keep
        self._compile()
        return self

    def _compile(self):
        ss = sorted(self.surface, key=len, reverse=True)
        self.rx = re.compile(r"(?<![a-z0-9])(?:" + "|".join(re.escape(s) for s in ss) + r")(?![a-z0-9])") if ss else None

    # ---------------------------------------------------------------- match
    def find_surfaces(self, clip):
        """All dictionary surfaces present in the clip's own text (caption, text on video, transcript, hashtags)."""
        found = set()
        if not self.rx:
            return found
        for src in SRC_ORDER:
            for t in clip["sources"][src]:
                for m in self.rx.finditer(fold_words(t)):
                    found.add(m.group())
        return found

    def match(self, clip):
        """item -> {'surfaces', 'source', 'quote', 'via'}; one quote per brand, verbatim from the clip."""
        out = {}
        conf = self.confirmed.get(clip["handle"], set())
        if self.rx:
            for src in SRC_ORDER:
                for text in clip["sources"][src]:
                    for s in rules.sentences(text):
                        for m in self.rx.finditer(fold_words(s)):
                            item = self.surface[m.group()]
                            if m.group() in STRICT or m.group() in self.needs_cap:
                                if fold(item) not in conf:
                                    forms = token_forms(s, m.group())
                                    if m.group() in STRICT:
                                        ok_ = any(pre for _, pre in forms)
                                    else:
                                        ok_ = any(pre or tok[:1].isupper() for tok, pre in forms)
                                    if not ok_:
                                        continue
                            e = out.setdefault(item, {"surfaces": set(), "sources": Counter(), "src": src, "quote": s,
                                                      "via": "text", "n": 0})
                            e["surfaces"].add(m.group())
                            e["sources"][src] += 1
                            e["n"] += 1
        # tagged accounts that the dictionary has learned (handle -> brand)
        cap = clip["caption"] or ""
        for h in clip["mentions"]:
            item = self.handles.get(compact(h))
            if item and item not in out and h in cap:
                a = cap.find(h)
                out[item] = {"surfaces": {h}, "sources": Counter({"descriere": 1}), "src": "descriere",
                             "quote": rules.window(cap, a, a + len(h)), "via": "tag", "n": 1}
        return out


FEATURES = ["label", "hashtag", "code", "paid_by", "n_src_caption", "n_src_sticker", "n_src_transcript", "tag",
            "prior_rate", "prior_n", "n_brands", "has_speech", "in_hashtag", "log_n"]


def features(clip, item, e, marks, prior):
    n, pr = prior.get(item, (0, 0))
    cap_tags = " ".join(clip["hashtags"])
    in_hash = bool(item) and compact(item) in compact(cap_tags) if cap_tags else False
    return [float(marks["label"]), float(bool(marks["hashtag"])), float(bool(marks["code"])), float(bool(marks["paid_by"])),
            float(e["sources"].get("descriere", 0) > 0), float(e["sources"].get("text_pe_clip", 0) > 0),
            float(e["sources"].get("transcript", 0) > 0), float(e["via"] == "tag"),
            (pr + 0.5) / (n + 1.0), np.log1p(n), 0.0, float(bool(clip["transcript"]["text"])), float(in_hash),
            np.log1p(e["n"])]
