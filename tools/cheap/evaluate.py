"""Out-of-fold evaluation against the agents' labels: 5 folds by clip, stratified by creator (every creator is spread
over all folds); each fold is predicted by a model trained on the other four. Writes tmp/cheap/oof.pkl and prints tables.
    python evaluate.py [--folds 5]
"""
import collections as C
import hashlib
import json
import pickle
import sys

import numpy as np

import pipeline as PL
from common import OUTDIR, THEMES, fold, pq
from embed import Embedder


FLAGTHR = {}


def assign_folds(rows, k=5):
    by = C.defaultdict(list)
    for i, r in enumerate(rows):
        by[r["handle"]].append((hashlib.md5(r["vid"].encode()).hexdigest(), i))
    f = [0] * len(rows)
    for h, lst in by.items():
        for j, (_, i) in enumerate(sorted(lst)):
            f[i] = j % k
    return f


def run_oof(rows, k=5):
    folds = assign_folds(rows, k)
    emb = Embedder()
    res = {"all": [None] * len(rows)}
    models = []
    for fo in range(k):
        tr = [r for r, f in zip(rows, folds) if f != fo]
        te_idx = [i for i, f in enumerate(folds) if f == fo]
        m = PL.Model(emb).fit(tr)
        clips = [rows[i]["clip"] for i in te_idx]
        for i, p in zip(te_idx, m.predict(clips, mode="all")):
            res["all"][i] = p
        print(f"fold {fo}: trained on {len(tr)}, predicted {len(te_idx)}; brand surfaces {len(m.brands.surface)}", flush=True)
        models.append(m.brands)
    emb.save()
    return folds, res, models


def prf(tp, fp, fn):
    p = tp / (tp + fp) if tp + fp else float("nan")
    r = tp / (tp + fn) if tp + fn else float("nan")
    f = 2 * p * r / (p + r) if tp and p == p and r == r else 0.0
    return p, r, f


def line(name, tp, fp, fn):
    p, r, f = prf(tp, fp, fn)
    return f"| {name} | {tp + fn} | {tp + fp} | {p:.2f} | {r:.2f} | {f:.2f} |"


def gold_keys(r, only_dossier=True):
    keys = set()
    for u in r["diff"]["updates"]:
        if only_dossier and not pq.in_dossier(u):
            continue
        cid = u["criterion_id"]
        keys.add((cid, fold(u["item"])) if u["item"] else (cid, ""))
    return keys


def pred_keys(p):
    keys = set()
    for u in p["updates"]:
        cid = u["criterion_id"]
        if cid == "colaborari_comerciale" and not u.get("promoted"):
            continue
        keys.add((cid, fold(u["item"])) if u["item"] else (cid, ""))
    return keys


def report(rows, folds, res):
    out = []
    P = res["emit"]
    # --- fact-level, dossier facts only (what the dossier would receive)
    out.append("## Dossier facts (in_dossier), per criterion; item-level match, quote not compared\n")
    out.append("| criterion | gold facts | cheap facts | precision | recall | F1 |\n|---|---|---|---|---|---|")
    tot = [0, 0, 0]
    per = C.defaultdict(lambda: [0, 0, 0])
    for r, p in zip(rows, P):
        g, c = gold_keys(r), pred_keys(p)
        for k in g & c:
            per[k[0]][0] += 1
        for k in c - g:
            per[k[0]][1] += 1
        for k in g - c:
            per[k[0]][2] += 1
    for cid in sorted(per):
        out.append(line(cid, *per[cid]))
        for i in range(3):
            tot[i] += per[cid][i]
    out.append(line("ALL", *tot))
    # --- clips fully reproduced
    exact = sum(gold_keys(r) == pred_keys(p) for r, p in zip(rows, P))
    out.append(f"\nClips whose dossier facts are reproduced exactly (same criterion+item set): {exact} / {len(rows)}\n")
    # --- language / market / music / reaction / ton / format_stil
    out.append("## Rule and template fields\n\n| field | gold clips | cheap clips | P | R | F1 |\n|---|---|---|---|---|---|")

    def clipset(res_p, rr, crit, pred_fn):
        tp = fp = fn = 0
        for r, p in zip(rows, res_p):
            g = bool(pred_fn(r["diff"]["updates"], crit, True))
            c = bool(pred_fn(p["updates"], crit, False))
            tp += g and c
            fp += c and not g
            fn += g and not c
        return tp, fp, fn

    sel = lambda ups, crit, gold: [u for u in ups if u["criterion_id"] == crit]
    for crit in ("muzica", "reactia_audientei", "ton_limbaj", "format_stil"):
        out.append(line(crit + " (presence)", *clipset(P, rows, crit, sel)))
    mk = lambda ups, crit, gold: [u for u in ups if u["criterion_id"] == "limba_piata" and (u["item"] or "").startswith("piață")]
    out.append(line("limba_piata: piață: România", *clipset(P, rows, "x", mk)))
    # language items
    per = C.defaultdict(lambda: [0, 0, 0])
    for r, p in zip(rows, P):
        g = {u["item"] for u in r["diff"]["updates"] if u["criterion_id"] == "limba_piata" and not u["item"].startswith("piață")}
        c = {u["item"] for u in p["updates"] if u["criterion_id"] == "limba_piata" and not u["item"].startswith("piață")}
        for l in g & c:
            per[l][0] += 1
        for l in c - g:
            per[l][1] += 1
        for l in g - c:
            per[l][2] += 1
    tot = [sum(v[i] for v in per.values()) for i in range(3)]
    out.append(line("limba_piata: language item", *tot))
    for l, v in sorted(per.items(), key=lambda kv: -sum(kv[1])):
        if sum(v) >= 40:
            out.append(line("&nbsp;&nbsp;" + l, *v))
    # --- niche
    out.append("\n## nisa_teme per item (classifier at its F1 threshold)\n\n| item | gold clips | cheap clips | P | R | F1 |\n|---|---|---|---|---|---|")
    per = C.defaultdict(lambda: [0, 0, 0])
    for r, p in zip(rows, P):
        g = {u["item"] for u in r["diff"]["updates"] if u["criterion_id"] == "nisa_teme"}
        c = {u["item"] for u in p["updates"] if u["criterion_id"] == "nisa_teme"}
        for l in g & c:
            per[l][0] += 1
        for l in c - g:
            per[l][1] += 1
        for l in g - c:
            per[l][2] += 1
    big = {k: v for k, v in per.items() if v[0] + v[2] >= PL.MIN_NISA}
    for l, v in sorted(big.items(), key=lambda kv: -(kv[1][0] + kv[1][2])):
        out.append(line(l, *v))
    tot = [sum(v[i] for v in big.values()) for i in range(3)]
    out.append(line("ALL listed items", *tot))
    allg = sum(1 for r in rows for u in r["diff"]["updates"] if u["criterion_id"] == "nisa_teme")
    out.append(f"\n(all {allg} nisa facts of the labels, including items with fewer than {PL.MIN_NISA} clips, which are not predicted)\n")
    # --- format
    out.append("## Clip format (card), 14 classes\n")
    acc = np.mean([r["card"]["format"] == p["format"] for r, p in zip(rows, P)])
    base = C.Counter(r["card"]["format"] for r in rows).most_common(1)[0]
    out.append(f"accuracy {acc:.2f}; always `{base[0]}` gives {base[1] / len(rows):.2f}\n")
    out.append("| format | gold | pred | P | R | F1 |\n|---|---|---|---|---|---|")
    for f in pq.FORMATS:
        tp = sum(r["card"]["format"] == f and p["format"] == f for r, p in zip(rows, P))
        gp = sum(r["card"]["format"] == f for r in rows)
        pp = sum(p["format"] == f for p in P)
        out.append(line(f, tp, pp - tp, gp - tp))
    # --- brands
    out.append("\n## Brands (item level, any `promoted`), then the promoted decision\n")
    tp = fp = fn = 0
    ptp = pfp = pfn = 0
    pacc = [0, 0]
    ev = C.Counter()
    for r, p in zip(rows, P):
        g = {fold(u["item"]): u for u in r["diff"]["updates"] if u["criterion_id"] == "colaborari_comerciale" and u["item"]}
        c = {fold(u["item"]): u for u in p["updates"] if u["criterion_id"] == "colaborari_comerciale"}
        for k in g.keys() & c.keys():
            tp += 1
            pacc[0] += pq.in_dossier(g[k]) == c[k]["promoted"]
            pacc[1] += 1
        fp += len(c.keys() - g.keys())
        fn += len(g.keys() - c.keys())
        for k, u in g.items():
            if k not in c:
                ev["missed " + u["evidence_type"]] += 1
        gp = {k for k, u in g.items() if pq.in_dossier(u)}
        cp = {k for k, u in c.items() if u["promoted"]}
        ptp += len(gp & cp)
        pfp += len(cp - gp)
        pfn += len(gp - cp)
    out.append("| what | gold | cheap | P | R | F1 |\n|---|---|---|---|---|---|")
    out.append(line("brand named (found by dictionary)", tp, fp, fn))
    out.append(line("brand promoted (dossier-eligible)", ptp, pfp, pfn))
    out.append(f"\nAmong brands found by both, `promoted` agrees in {pacc[0]}/{pacc[1]} = {pacc[0] / max(1, pacc[1]):.2f}. Missed brand facts by agent evidence type: {dict(ev)}\n")
    # --- themes
    for mode, title in (("emit", "classifier at F1 threshold (output as dossier candidates)"),
                        ("flag", "high-recall filter (classifier at recall 0.9 operating point OR keyword hit), the clips to send to a model")):
        out.append(f"\n## Avoid-themes: {title}\n\n| theme | gold clips | flagged clips | P | R | F1 |\n|---|---|---|---|---|---|")
        for t in THEMES:
            tp = fp = fn = 0
            for r, p in zip(rows, res[mode]):
                g = any(x["theme"] == t for x in r["card"]["themes"])
                c = any(x["theme"] == t for x in p["themes"])
                tp += g and c
                fp += c and not g
                fn += g and not c
            out.append(line(t, tp, fp, fn))
    # keyword-only
    out.append("\n## Avoid-themes: keyword lists only (lexicons.txt + lexicons_extra.txt)\n\n| theme | gold clips | hit clips | P | R | F1 |\n|---|---|---|---|---|---|")
    import rules
    for t in THEMES:
        tp = fp = fn = 0
        for r in rows:
            g = any(x["theme"] == t for x in r["card"]["themes"])
            c = t in rules.theme_hits(r["clip"])
            tp += g and c
            fp += c and not g
            fn += g and not c
        out.append(line(t, tp, fp, fn))
    # flagged share
    anyflag = sum(bool(p["themes"]) for p in res["flag"])
    anygold = sum(bool(r["card"]["themes"]) for r in rows)
    both = sum(bool(p["themes"]) and bool(r["card"]["themes"]) for r, p in zip(rows, res["flag"]))
    out.append(f"\nAny-theme filter: {anyflag}/{len(rows)} clips flagged ({anyflag / len(rows):.0%}); gold has a theme in {anygold} clips, "
               f"of which {both} flagged (recall {both / anygold:.2f}).\n")
    return "\n".join(out)


if __name__ == "__main__":
    rows = pickle.load(open(OUTDIR / "table.pkl", "rb"))
    k = 5
    folds, res, models = run_oof(rows, k)
    pickle.dump({"folds": folds, "res": res}, open(OUTDIR / "oof.pkl", "wb"))
    import calibrate as CAL
    L = CAL.collect(rows, res["all"], folds)
    th, table = CAL.calibrate(L)
    json.dump(th, open(OUTDIR / "thresholds.json", "w"), ensure_ascii=False, indent=1)
    cal_md = CAL.markdown(table)
    res["emit"] = [PL.select(p, th) for p in res["all"]]
    # high-recall filter for routing: lexicon hit or classifier at its recall-0.9 point
    for lab, items in L.items():
        if lab.startswith("theme:"):
            pos = sum(x[1] for x in items)
            cs = sorted((x for x in items if x[0] >= 0), key=lambda x: -x[0])
            tp, ft = 0, 0.05
            for c, ok, _ in cs:
                tp += ok
                if tp >= 0.9 * pos:
                    ft = c
                    break
            FLAGTHR[lab] = ft
    json.dump(FLAGTHR, open(OUTDIR / "flag_thresholds.json", "w"), indent=1)
    flag = []
    for p in res["all"]:
        q = dict(p)
        q["themes"] = [t for t in p["themes"] if t["_hit"] or t["_conf"] >= FLAGTHR.get(t["_label"], 1.1)]
        flag.append(q)
    res["flag"] = flag
    txt = "## Per-label precision-first calibration\n\n" + cal_md + "\n\n" + report(rows, folds, res)
    (OUTDIR / "report_oof.md").write_text(txt, "utf-8")
    print(txt)
