"""Copia publică a știrilor din news-ingestion: doar creatorii cu numele de presă confirmat de un om, fără articolele
găsite doar după numele de familie (un alt „Șelaru” nu e Selly). Fals pozitiv despre un om real > detecție ratată.

  python infra/pack_news.py <folder ieșire> [--config-only]

Pe server, config/entities.yaml păstrează doar creatorii confirmați: serverul de știri de acolo nu poate colecta
articole pentru un nume ghicit. Cu --config-only se scrie doar config/ (datele colectate pe server rămân).
"""
import json, os, re, shutil, sys

src, out = "news-ingestion", sys.argv[1]
config_only = "--config-only" in sys.argv
ents = open(f"{src}/config/entities.yaml", encoding="utf-8").read()
confirmed = set(re.findall(r"- id: (\S+)\n(?:    .*\n)*?    confidence: confirmed", ents))
BARE = {"Șelaru", "Selaru", "Şelaru"}

shutil.copytree(f"{src}/config", f"{out}/config")
head, _, body = ents.partition("\nentities:\n")
blocks = re.split(r"\n(?=  - id: )", "\n" + body)
keep = [b.strip("\n") for b in blocks if (m := re.match(r"\s*- id: (\S+)", b)) and m.group(1) in confirmed]
open(f"{out}/config/entities.yaml", "w", encoding="utf-8", newline="\n").write(head + "\nentities:\n" + "\n\n".join(keep) + "\n")
if config_only:
    print(f"config only; confirmed: {' '.join(sorted(confirmed))}")
    sys.exit(0)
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
# analiza (tonul), indexul celor deja văzute (fără el, o căutare pe server ar salva din nou aceleași articole) și starea
for part in ("analysis", "index", "state"):
    if os.path.isdir(f"{src}/data/{part}"):
        shutil.copytree(f"{src}/data/{part}", f"{out}/data/{part}")
os.makedirs(f"{out}/data/briefs", exist_ok=True)
print(f"confirmed: {' '.join(sorted(confirmed))}; kept {kept}, dropped {dropped} surname-only")
