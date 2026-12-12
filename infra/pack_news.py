"""Copia publică a știrilor din news-ingestion: doar creatorii cu numele de presă confirmat de un om, fără articolele
găsite doar după numele de familie (un alt „Șelaru” nu e Selly). Fals pozitiv despre un om real > detecție ratată.

  python infra/pack_news.py <folder ieșire>
"""
import json, os, re, shutil, sys

src, out = "news-ingestion", sys.argv[1]
ents = open(f"{src}/config/entities.yaml", encoding="utf-8").read()
confirmed = set(re.findall(r"- id: (\S+)\n(?:    .*\n)*?    confidence: confirmed", ents))
BARE = {"Șelaru", "Selaru", "Şelaru"}

shutil.copytree(f"{src}/config", f"{out}/config")
kept = dropped = 0
for eid in sorted(os.listdir(f"{src}/data/articles")):
    if eid not in confirmed:
        continue
    for name in os.listdir(f"{src}/data/articles/{eid}"):
        rows = []
        for line in open(f"{src}/data/articles/{eid}/{name}", encoding="utf-8"):
            a = json.loads(line)
            surfaces = {m["surface"] for m in a.get("mentions", []) if m.get("entity_id") == eid}
            if surfaces and surfaces <= BARE:
                dropped += 1
                continue
            a.pop("body_text", None)  # regula de afișare: titlu, extras, link; textul integral nu pleacă pe server
            rows.append(json.dumps(a, ensure_ascii=False) + "\n")
        if rows:
            os.makedirs(f"{out}/data/articles/{eid}", exist_ok=True)
            open(f"{out}/data/articles/{eid}/{name}", "w", encoding="utf-8", newline="\n").writelines(rows)
            kept += len(rows)
if os.path.isdir(f"{src}/data/analysis"):
    shutil.copytree(f"{src}/data/analysis", f"{out}/data/analysis")
os.makedirs(f"{out}/data/briefs", exist_ok=True)
print(f"confirmed: {' '.join(sorted(confirmed))}; kept {kept}, dropped {dropped} surname-only")
