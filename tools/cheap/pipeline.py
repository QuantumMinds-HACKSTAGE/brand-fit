"""The cheap labeller: rules + learned dictionaries and classifiers. `Model.fit(rows)` learns from clips that the
agents labelled; `Model.predict(clips)` returns, per clip, an entry in the agents' result shape plus a `method` per item."""
import re
import warnings
from collections import Counter, defaultdict

import numpy as np
import scipy.sparse as sp
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedKFold

import brands as B
import rules
from common import THEMES, fold_words, pq
from embed import Embedder, clip_doc

warnings.filterwarnings("ignore")
FORMATS = pq.FORMATS
MIN_NISA = 20            # nisa items with at least this many labelled clips get a classifier


def tfidf_text(clip: dict) -> str:
    cap = re.sub(r"[#@]", " ", clip["caption"] or "")
    return " ".join([cap, " ".join(clip["sticker_texts"]), clip["transcript"]["text"]])


def numeric(clip: dict) -> list[float]:
    w = len(clip["transcript"]["text"].split())
    return [np.log1p(w) / 6, float(w > 0), float(clip["sound"]["original"]), float(bool(clip["tiktok_ad_label"])),
            min((clip["duration"] or 0) / 90, 2.0), float(bool(clip["caption"])), float(bool(clip["sticker_texts"])),
            min(len(clip["top_comments"]) / 20, 1.0), np.log1p(len(re.findall(r"#\w+", clip["caption"] or ""))) / 3]


def lex_counts(clip: dict) -> list[float]:
    hits = rules.theme_hits(clip)
    return [min(hits[t]["n"], 3) / 3 if t in hits else 0.0 for t in THEMES]


def labels_of(r: dict) -> dict:
    """Binary / categorical targets of one labelled clip."""
    ups = r["diff"]["updates"]
    return {
        "nisa": {u["item"] for u in ups if u["criterion_id"] == "nisa_teme" and u["item"]},
        "themes": {t["theme"] for t in r["card"]["themes"]},
        "format": r["card"]["format"] or "necunoscut",
        "ton": any(u["criterion_id"] == "ton_limbaj" for u in ups),
        "format_stil": any(u["criterion_id"] == "format_stil" for u in ups),
    }


class Binary:
    """Logistic regression with two operating points chosen on inner cross-validation of the training clips."""

    def __init__(self, C=3.0):
        self.C = C

    def fit(self, X, y, folds=3, seed=0):
        y = np.asarray(y, dtype=int)
        self.const = None
        if y.sum() < 3 or y.sum() > len(y) - 3:
            self.const = float(y.mean())
            self.thr_emit = self.thr_flag = 1.0 if self.const < .5 else 0.0
            return self
        self.clf = LogisticRegression(C=self.C, class_weight="balanced", solver="liblinear", max_iter=200).fit(X, y)
        k = int(min(folds, y.sum()))
        oof = np.zeros(len(y))
        skf = StratifiedKFold(k, shuffle=True, random_state=seed)
        for a, b in skf.split(X, y):
            if y[a].sum() == 0:
                continue
            m = LogisticRegression(C=self.C, class_weight="balanced", solver="liblinear", max_iter=200).fit(X[a], y[a])
            oof[b] = m.predict_proba(X[b])[:, 1]
        best, bt = -1, 0.5
        for t in np.linspace(0.1, 0.95, 35):
            p = oof >= t
            tp = (p & (y == 1)).sum()
            f = 2 * tp / max(1, p.sum() + y.sum())
            if f > best:
                best, bt = f, t
        self.thr_emit = float(bt)
        flag = 0.02
        for t in np.linspace(0.02, 0.95, 94):
            if ((oof >= t) & (y == 1)).sum() >= 0.9 * y.sum():
                flag = t
        self.thr_flag = float(min(flag, bt))
        return self

    def prob(self, X):
        if self.const is not None:
            return np.full(X.shape[0], self.const)
        return self.clf.predict_proba(X)[:, 1]


class Model:
    def __init__(self, emb: Embedder | None = None):
        self.emb = emb or Embedder()

    # --------------------------------------------------------------- features
    def _matrix(self, clips, fit=False):
        texts = [tfidf_text(c) for c in clips]
        if fit:
            self.tf = TfidfVectorizer(sublinear_tf=True, min_df=3, max_df=0.5, ngram_range=(1, 2), max_features=40000,
                                      strip_accents="unicode")
            T = self.tf.fit_transform(texts)
        else:
            T = self.tf.transform(texts)
        E = self.emb.embed([clip_doc(c) for c in clips])
        N = np.array([numeric(c) + lex_counts(c) for c in clips])
        return sp.hstack([T, sp.csr_matrix(E * 1.5), sp.csr_matrix(N)]).tocsr()

    # --------------------------------------------------------------- fit
    def fit(self, rows):
        clips = [r["clip"] for r in rows]
        X = self._matrix(clips, fit=True)
        L = [labels_of(r) for r in rows]
        cnt = Counter(i for l in L for i in l["nisa"])
        self.nisa_items = sorted(i for i, n in cnt.items() if n >= MIN_NISA)
        self.bin = {}
        for i in self.nisa_items:
            self.bin[("nisa", i)] = Binary().fit(X, [i in l["nisa"] for l in L])
        for t in THEMES:
            self.bin[("theme", t)] = Binary().fit(X, [t in l["themes"] for l in L])
        self.bin[("ton", "")] = Binary().fit(X, [l["ton"] for l in L])
        self.bin[("format_stil", "")] = Binary().fit(X, [l["format_stil"] for l in L])
        fy = np.array([l["format"] for l in L])
        self.fmt = LogisticRegression(C=3.0, max_iter=300, solver="lbfgs").fit(X, fy)
        self.brands = B.BrandDict().fit(rows)
        self._fit_promoted(rows)
        return self

    def _fit_promoted(self, rows):
        X, y = [], []
        for r in rows:
            clip = r["clip"]
            m = self.brands.match(clip)
            marks = rules.ad_markers(clip)
            gold = {u["item"]: u for u in r["diff"]["updates"] if u["criterion_id"] == "colaborari_comerciale" and u.get("item")}
            for item, e in m.items():
                g = gold.get(item)
                if g is None:
                    continue
                f = B.features(clip, item, e, marks, self._prior_wo(item, g))
                f[10] = len(m)
                X.append(f)
                y.append(int(pq.in_dossier(g)))
        self.prom_n = len(y)
        if len(set(y)) < 2:
            self.prom = None
            return
        from sklearn.ensemble import GradientBoostingClassifier
        self.prom = GradientBoostingClassifier(n_estimators=120, max_depth=3, learning_rate=0.08, subsample=0.8,
                                               random_state=0).fit(np.array(X), np.array(y))

    def _prior_wo(self, item, g):
        """Brand prior with the clip's own label taken out (so the classifier does not learn from its own answer)."""
        n, p = self.brands.prior.get(item, (0, 0))
        n2, p2 = max(0, n - 1), max(0, p - int(bool(g.get("promoted"))))
        return {item: (n2, p2)}

    # --------------------------------------------------------------- predict
    def probs(self, clips):
        X = self._matrix(clips)
        P = {k: m.prob(X) for k, m in self.bin.items()}
        F = self.fmt.predict_proba(X)
        return P, F, list(self.fmt.classes_)

    def predict(self, clips, mode="emit"):
        P, F, classes = self.probs(clips)
        out = []
        for i, c in enumerate(clips):
            out.append(self._compose(c, {k: v[i] for k, v in P.items()}, F[i], classes, mode))
        return out

    def _compose(self, clip, p, fprob, classes, mode):
        ups, themes = [], []
        src = clip["sources"]

        def U(cid, item, summary, quote, qsrc, ev, method, label=None, conf=1.0, **kw):
            d = {"criterion_id": cid, "item": item, "summary": summary, "quote": quote, "quote_source": qsrc,
                 "evidence_type": ev, "_method": method, "_label": label or cid, "_conf": float(conf)}
            d.update(kw)
            ups.append(d)

        # --- language and market
        tr = clip["transcript"]["text"]
        lang, qs, qt, s2 = None, None, None, 0.0
        code, sc, n = rules.detect_language(tr, clip["transcript"]["language"])
        if code and n >= 5:
            lang, qs = code, "transcript"
            qt = max(rules.sentences(tr), key=lambda s: min(len(s), 120), default=None)
        else:
            capt = rules.strip_tags(clip["caption"])
            c2, s2, n2 = rules.detect_language(capt + " " + " ".join(clip["sticker_texts"]), None)
            if c2 and n2 >= 4:
                lang = c2
                if len(rules.words(capt)) >= 4:
                    qs = "descriere"
                    qt = max(rules.sentences(re.sub(r"[#@]\w+", " ", clip["caption"])), key=lambda s: min(len(s), 120), default=None)
                elif clip["sticker_texts"]:
                    qs, qt = "text_pe_clip", max(clip["sticker_texts"], key=len)[:200]
        if lang and qt:
            nm = rules.LANG_NAME.get(lang, lang)
            U("limba_piata", nm, f"Textul este scris sau rostit în {nm}.", qt, qs, "mentiune_explicita", "rule:language",
              label=f"limba:{nm}", conf=min(1.0, (sc if (code and n >= 5) else s2) * 2))
        mk = rules.find_market(clip)
        if mk:
            U("limba_piata", "piață: România", "Clipul pomenește un loc sau o sumă din România.", mk[1], mk[0],
              "ambiguu", "rule:market", label="market", conf=1.0)
        # --- sound
        snd = rules.music_item(clip)
        if snd:
            U("muzica", snd, "Clipul folosește un sunet publicat.", snd, "sunet", "mentiune_explicita", "rule:sound", label="muzica", conf=1.0)
        # --- audience reaction
        rc = rules.reaction(clip)
        if rc:
            nm = rules.LANG_NAME.get(rc["language"], rc["language"]) if rc["language"] else None
            summ = (f"Comentariile sunt scrise în principal în {nm}." if nm else "Comentariile conțin text.")
            U("reactia_audientei", None, summ, rc["quote"], "comentarii", "mentiune_explicita", "rule:comments", label="reactia_audientei", conf=1.0)
        # --- tone: presence by classifier, content by template
        thr = (lambda key: 0.05) if mode == "all" else (lambda key: self.bin[key].thr_emit if mode == "emit" else self.bin[key].thr_flag)
        pton = p[("ton", "")]
        words_n = len(tr.split())
        if pton >= thr(("ton", "")) and words_n >= 20:
            q = max(rules.sentences(tr), key=lambda s: min(len(s), 100), default=None)
            hits = rules.theme_hits(clip).get("limbaj_vulgar")
            summ = "Vorbește colocvial" + ("; transcrierea conține cuvinte vulgare." if hits else ".")
            if q:
                U("ton_limbaj", None, summ, q, "transcript", "ambiguu", "clf+template", label="ton_limbaj", conf=pton)
        if p[("format_stil", "")] >= thr(("format_stil", "")) and tr:
            fi = int(np.argmax(fprob))
            fmt = classes[fi]
            q = rules.sentences(tr)[0] if rules.sentences(tr) else None
            if q and fmt not in ("necunoscut", "alt"):
                U("format_stil", None, f"Formatul pare a fi „{fmt}” (estimare automată din text).", q, "transcript",
                  "ambiguu", "clf+template", label="format_stil", conf=p[("format_stil", "")])
        # --- niche themes
        for it in self.nisa_items:
            pr = p[("nisa", it)]
            if pr >= thr(("nisa", it)):
                q = self._best_sentence(clip, ("nisa", it))
                if q:
                    U("nisa_teme", it, f"Textul clipului indică tema „{it}” (estimare automată).", q[1], q[0],
                      "ambiguu", "clf", label=f"nisa:{it}", conf=pr)
        # --- brands
        marks = rules.ad_markers(clip)
        m = self.brands.match(clip)
        for item, e in m.items():
            f = B.features(clip, item, e, marks, self.brands.prior)
            f[10] = len(m)
            promoted = bool(self.prom.predict_proba(np.array([f]))[0, 1] >= 0.5) if self.prom is not None else False
            ev = "ambiguu"
            if marks["paid_by"] and B.compact(item) in B.compact(marks["paid_by"]):
                ev = "reclama_marcata"
            if ev == "reclama_marcata":
                promoted = True
            summ = ("Numele brandului apare în text; marcat ca promovat de clasificator." if promoted
                    else "Numele brandului apare în text, fără semne că ar fi promovat.")
            pp = float(self.prom.predict_proba(np.array([f]))[0, 1]) if self.prom is not None else 0.0
            ms = [self.brands.stats.get(x, (0, 0)) for x in e["surfaces"]]
            bconf = max(((k + 0.5) / (m + 1.0) for m, k in ms), default=0.5) if e["via"] == "text" else 0.8
            U("colaborari_comerciale", item, summ, e["quote"], e["src"], ev, "dict" + ("+tag" if e["via"] == "tag" else ""),
              label="brand_named", conf=bconf, _pprom=pp,
              promoted=promoted, product=None, promo_code=None, _marks=bool(marks["label"] or marks["hashtag"] or marks["code"]))
        # --- risk themes: keyword hit or classifier, always a candidate (ambiguu)
        hits = rules.theme_hits(clip)
        for t in THEMES:
            pr = p[("theme", t)]
            hit = hits.get(t)
            use = pr >= thr(("theme", t)) or (hit is not None and mode in ("flag", "all"))
            if use:
                if hit:
                    q = (hit["src"], hit["quote"])
                else:
                    q = self._best_sentence(clip, ("theme", t))
                if q:
                    why = "cuvinte-cheie" if hit else "clasificator"
                    themes.append({"theme": t, "summary": f"Text care poate indica tema „{t}” ({why}; de confirmat).",
                                   "quote": q[1], "quote_source": q[0], "evidence_type": "ambiguu",
                                   "_method": "lexicon" if hit else "clf", "_p": float(pr), "_label": f"theme:{t}", "_conf": float(pr),
                                   "_hit": hit is not None})
        fi = int(np.argmax(fprob))
        fmt = classes[fi]
        about = self._about(clip)
        return {"video_id": clip["video_id"], "about": about, "format": fmt, "updates": ups, "themes": themes,
                "people": [], "_fconf": float(fprob[fi]), "_probs": {f"{k[0]}:{k[1]}": float(v) for k, v in p.items()}}

    def _best_sentence(self, clip, key):
        """Sentence whose words weigh most for this label in the logistic regression (weights of the tf-idf terms)."""
        m = self.bin[key]
        if m.const is not None:
            return None
        vocab = self.tf.vocabulary_
        coef = m.clf.coef_[0]
        an = self.tf.build_analyzer()
        best, bs = None, 0.0
        for srcname in ("transcript", "descriere", "text_pe_clip"):
            for t in clip["sources"][srcname]:
                for s in rules.sentences(t):
                    sc = sum(max(coef[vocab[w]], 0) for w in set(an(s)) if w in vocab)
                    if sc > bs:
                        best, bs = (srcname, s), sc
        return best

    def _about(self, clip):
        tr = clip["transcript"]["text"]
        cap = rules.strip_tags(clip["caption"])
        if not tr and not cap:
            return "Clip fără vorbire; descrierea conține doar hashtag-uri sau nimic."
        if tr:
            s = rules.sentences(tr)
            return f"Clip cu vorbire; prima replică: „{(s[0] if s else tr)[:140]}”."
        return f"Clip fără vorbire; descrierea: „{cap[:140]}”."


# ---------------------------------------------------------------------- confidence thresholds
def select(entry: dict, th: dict | None) -> dict:
    """Keep only the records whose confidence reaches the calibrated threshold of their label. th=None keeps all.
    Labels absent from `th` are `not usable cheaply` and are dropped. `promoted` is only kept True/False when sure."""
    if th is None:
        return entry
    e = dict(entry)
    ups = []
    for u in entry["updates"]:
        t = th.get(u["_label"])
        if t is None or u["_conf"] < t["thr"]:
            continue
        u = dict(u)
        u["confidence"] = round(u["_conf"], 3)
        if u["criterion_id"] == "colaborari_comerciale":
            pt, pf = th.get("promoted_true"), th.get("promoted_false")
            pp = u["_pprom"]
            if u["evidence_type"] == "reclama_marcata":
                pass
            elif pt and pp >= pt["thr"]:
                u["promoted"] = True
            elif pf and (1 - pp) >= pf["thr"]:
                u["promoted"] = False
            else:
                u["promoted"] = False
                u["promoted_uncertain"] = True
        ups.append(u)
    e["updates"] = ups
    e["themes"] = [dict(t, confidence=round(t["_conf"], 3)) for t in entry["themes"]
                   if th.get(t["_label"]) and t["_conf"] >= th[t["_label"]]["thr"]]
    ft = th.get("format:" + entry["format"])
    if not (ft and entry["_fconf"] >= ft["thr"]):
        e["format"] = "necunoscut"
        e["format_confidence"] = None
    else:
        e["format_confidence"] = round(entry["_fconf"], 3)
    return e
