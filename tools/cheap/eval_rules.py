"""Measure the zero-model rules against the agents' labels (all 3435 labelled clips; nothing is trained here).
    python eval_rules.py
"""
import collections as C
import pickle

from common import OUTDIR
import rules


def prf(tp, fp, fn):
    p = tp / (tp + fp) if tp + fp else float("nan")
    r = tp / (tp + fn) if tp + fn else float("nan")
    f = 2 * p * r / (p + r) if tp and p == p and r == r else 0.0
    return p, r, f


def show(name, tp, fp, fn):
    p, r, f = prf(tp, fp, fn)
    print(f"{name:34s} gold {tp + fn:5d} pred {tp + fp:5d}  P {p:.2f}  R {r:.2f}  F1 {f:.2f}")


rows = pickle.load(open(OUTDIR / "table.pkl", "rb"))
by = lambda r, crit: [u for u in r["diff"]["updates"] if u["criterion_id"] == crit]

# language
tp = fp = fn = 0
per = C.defaultdict(lambda: [0, 0, 0])
exact = 0
errs = []
for r in rows:
    c = r["clip"]
    gold = {u["item"] for u in by(r, "limba_piata") if not u["item"].startswith("piață")}
    pred = set()
    code, sc, n = rules.detect_language(c["transcript"]["text"], c["transcript"]["language"])
    if code and n >= 5:
        pred.add(rules.LANG_NAME.get(code, code))
    elif n < 5:
        code2, sc2, n2 = rules.detect_language(rules.strip_tags(c["caption"]) + " " + " ".join(c["sticker_texts"]))
        if code2 and n2 >= 4:
            pred.add(rules.LANG_NAME.get(code2, code2))
    for l in pred & gold:
        per[l][0] += 1
    for l in pred - gold:
        per[l][1] += 1
    for l in gold - pred:
        per[l][2] += 1
    exact += pred == gold
    if pred != gold and len(errs) < 5000:
        errs.append((r["vid"], gold, pred))
tp, fp, fn = (sum(v[i] for v in per.values()) for i in range(3))
show("limba_piata (language items)", tp, fp, fn)
for l, v in sorted(per.items(), key=lambda kv: -sum(kv[1])):
    if sum(v) >= 10:
        show("   " + l, *v)
print("clips with exactly the same language set:", exact, "/", len(rows))
print("  gold empty & pred empty:", sum(1 for _, g, p in [(0, set(), set())] if False))

# market
tp = fp = fn = 0
for r in rows:
    gold = any(u["item"].startswith("piață") for u in by(r, "limba_piata"))
    pred = rules.find_market(r["clip"]) is not None
    tp += gold and pred
    fp += pred and not gold
    fn += gold and not pred
show("limba_piata: piață: România", tp, fp, fn)

# music
tp = fp = fn = 0
for r in rows:
    gold = any(u["quote_source"] == "sunet" for u in by(r, "muzica"))
    pred = rules.music_item(r["clip"]) is not None
    tp += gold and pred
    fp += pred and not gold
    fn += gold and not pred
show("muzica (sound line)", tp, fp, fn)

# reaction
tp = fp = fn = 0
for r in rows:
    gold = bool(by(r, "reactia_audientei"))
    pred = rules.reaction(r["clip"]) is not None
    tp += gold and pred
    fp += pred and not gold
    fn += gold and not pred
show("reactia_audientei (presence)", tp, fp, fn)

# ton presence by word count
for N in (15, 20, 25, 30, 40):
    tp = fp = fn = 0
    for r in rows:
        gold = bool(by(r, "ton_limbaj"))
        pred = len(r["clip"]["transcript"]["text"].split()) >= N
        tp += gold and pred
        fp += pred and not gold
        fn += gold and not pred
    show(f"ton_limbaj presence, words>={N}", tp, fp, fn)

# ad markers vs agents' reclama_marcata
tp = fp = fn = 0
tp2 = fp2 = fn2 = 0
for r in rows:
    gold = any(u["evidence_type"] == "reclama_marcata" for u in by(r, "colaborari_comerciale"))
    m = rules.ad_markers(r["clip"])
    pred = bool(m["label"] or m["hashtag"] or m["code"] or m["paid_by"])
    tp += gold and pred
    fp += pred and not gold
    fn += gold and not pred
    pred2 = bool(m["hashtag"] or m["code"] or m["paid_by"])
    tp2 += gold and pred2
    fp2 += pred2 and not gold
    fn2 += gold and not pred2
show("clip has marked ad (label|#|code)", tp, fp, fn)
show("clip has marked ad (#|code only)", tp2, fp2, fn2)
codes_gold = C.Counter()
for r in rows:
    gold = {u.get("promo_code") for u in by(r, "colaborari_comerciale") if u.get("promo_code")}
    # promo codes are not stored in the evidence file; use cards
    gold = {b["promo_code"] for b in r["card"]["brands"] if b.get("promo_code")}
    pred = rules.ad_markers(r["clip"])["code"]
    codes_gold["gold_clips"] += bool(gold)
    codes_gold["pred_clips"] += bool(pred)
    codes_gold["both_equal"] += bool(gold) and bool(pred) and pred.casefold() in {g.casefold() for g in gold}
    codes_gold["both_any"] += bool(gold) and bool(pred)
print("promo code:", dict(codes_gold))
pickle.dump(errs, open(OUTDIR / "lang_errs.pkl", "wb"))
