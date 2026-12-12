"""Per-label confidence thresholds for a precision target, from out-of-fold predictions (mode `all`).
For every label: the lowest threshold whose kept records reach precision 0.9 (else 0.8) against the agents' labels,
with at least MIN_KEPT kept records; otherwise the label is `not usable cheaply`.
Honest check: thresholds are first fitted on folds 0-2 and measured on folds 3-4 (columns `holdout`)."""
import collections as C
import json

from common import fold, pq

MIN_KEPT = 5
TARGETS = (0.9, 0.8)


def collect(rows, preds, folds):
    """label -> list of (conf, is_true, fold); conf -1 marks a gold positive that the cheap path never proposed."""
    L = C.defaultdict(list)
    for r, p, f in zip(rows, preds, folds):
        ups = r["diff"]["updates"]
        # language
        gl = {u["item"] for u in ups if u["criterion_id"] == "limba_piata" and not u["item"].startswith("piață")}
        seen = set()
        for u in p["updates"]:
            if u["criterion_id"] == "limba_piata" and not u["item"].startswith("piață"):
                L[u["_label"]].append((u["_conf"], u["item"] in gl, f))
                seen.add(u["item"])
        for g in gl - seen:
            L[f"limba:{g}"].append((-1, True, f))
        # presence-style labels
        for lab, crit in (("market", None), ("muzica", "muzica"), ("reactia_audientei", "reactia_audientei"),
                          ("ton_limbaj", "ton_limbaj"), ("format_stil", "format_stil")):
            if crit:
                gold = any(u["criterion_id"] == crit for u in ups)
            else:
                gold = any((u["item"] or "").startswith("piață") for u in ups if u["criterion_id"] == "limba_piata")
            pr = [u for u in p["updates"] if u["_label"] == lab]
            if pr:
                L[lab].append((max(u["_conf"] for u in pr), gold, f))
            elif gold:
                L[lab].append((-1, True, f))
        # nisa
        gn = {u["item"] for u in ups if u["criterion_id"] == "nisa_teme"}
        sn = set()
        for u in p["updates"]:
            if u["criterion_id"] == "nisa_teme":
                L[u["_label"]].append((u["_conf"], u["item"] in gn, f))
                sn.add(u["item"])
        for g in gn - sn:
            L[f"nisa:{g}"].append((-1, True, f))
        # themes
        gt = {t["theme"] for t in r["card"]["themes"]}
        st = set()
        for t in p["themes"]:
            L[t["_label"]].append((t["_conf"], t["theme"] in gt, f))
            st.add(t["theme"])
        for g in gt - st:
            L[f"theme:{g}"].append((-1, True, f))
        # brands
        gb = {fold(u["item"]): u for u in ups if u["criterion_id"] == "colaborari_comerciale" and u["item"]}
        sb = set()
        for u in p["updates"]:
            if u["criterion_id"] != "colaborari_comerciale":
                continue
            k = fold(u["item"])
            sb.add(k)
            L["brand_named"].append((u["_conf"], k in gb, f))
            if k in gb:
                dos = pq.in_dossier(gb[k])
                L["promoted_true"].append((u["_pprom"], dos, f))
                L["promoted_false"].append((1 - u["_pprom"], not dos, f))
        for k in set(gb) - sb:
            L["brand_named"].append((-1, True, f))
        # format
        L["format:" + p["format"]].append((p["_fconf"], r["card"]["format"] == p["format"], f))
        if r["card"]["format"] != p["format"]:
            L["format:" + r["card"]["format"]].append((-1, True, f))
    return L


def pick(items, target, total_pos):
    """Largest set (highest confidence first) with precision >= target and >= MIN_KEPT kept. Returns (thr, kept, tp)."""
    cand = sorted([x for x in items if x[0] >= 0], key=lambda x: -x[0])
    best, tp = None, 0
    for i, (c, ok, _) in enumerate(cand, 1):
        tp += ok
        if i < len(cand) and cand[i][0] == c:
            continue
        if i >= MIN_KEPT and tp / i >= target:
            best = (c, i, tp)
    return best


def at(items, thr):
    kept = [x for x in items if x[0] >= thr]
    tp = sum(x[1] for x in kept)
    pos = sum(x[1] for x in items)
    return len(kept), tp, pos


def calibrate(L):
    out, table = {}, []
    for lab, items in sorted(L.items()):
        pos = sum(x[1] for x in items)
        if pos < 3 and not lab.startswith(("promoted", "brand")):
            table.append((lab, pos, None, None, None, None, None, "not measurable (fewer than 3 gold clips)"))
            continue
        res = None
        for tg in TARGETS:
            a = pick([x for x in items if x[2] <= 2], tg, pos)       # fit on folds 0-2
            full = pick(items, tg, pos)
            if full:
                res = (tg, full, a)
                break
        if not res:
            table.append((lab, pos, None, None, None, None, None, "not usable cheaply"))
            continue
        tg, (thr, kept, tp), a = res
        ho = [x for x in items if x[2] >= 3]
        hk, htp, hpos = at(ho, a[0]) if a else (0, 0, 0)
        out[lab] = {"thr": round(thr, 4), "target": tg, "kept": kept, "precision": round(tp / kept, 3),
                    "recall": round(tp / pos, 3), "gold": pos}
        table.append((lab, pos, tg, thr, tp / kept, tp / pos, (htp / hk if hk else None, hk, htp / hpos if hpos else None), ""))
    return out, table


def markdown(table):
    lines = ["| label | gold | target | threshold | precision | recall left | holdout P (kept) / R | verdict |",
             "|---|---|---|---|---|---|---|---|"]
    for lab, pos, tg, thr, p, r, ho, note in table:
        if tg is None:
            lines.append(f"| {lab} | {pos} | - | - | - | - | - | {note} |")
        else:
            hp = f"{ho[0]:.2f} ({ho[1]}) / {ho[2]:.2f}" if ho[0] is not None else "no kept record"
            lines.append(f"| {lab} | {pos} | {tg} | {thr:.3f} | {p:.2f} | {r:.2f} | {hp} | usable |")
    return "\n".join(lines)
