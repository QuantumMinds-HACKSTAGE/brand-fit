"""Copia publică a știrilor din news-ingestion: doar creatorii cu numele de presă confirmat de un om, fără articolele
găsite doar după numele de familie (un alt „Șelaru” nu e Selly). Fals pozitiv despre un om real > detecție ratată.

  python infra/pack_news.py <folder ieșire> [--config-only]

Pe server, config/entities.yaml are toți creatorii, dar cei neconfirmați se caută doar după handle, cu context de
rețele sociale: serverul de știri nu poate colecta articole pentru un nume ghicit. Cu --config-only se scrie doar config/ (datele colectate pe server rămân).
"""
import json, os, re, shutil, sys

src, out = "news-ingestion", sys.argv[1]
config_only = "--config-only" in sys.argv
ents = open(f"{src}/config/entities.yaml", encoding="utf-8").read()
confirmed = set(re.findall(r"- id: (\S+)\n(?:    .*\n)*?    confidence: confirmed", ents))
BARE = {"Șelaru", "Selaru", "Şelaru"}

shutil.copytree(f"{src}/config", f"{out}/config")
head, _, body = ents.partition("\nentities:\n")
blocks = [b.strip("\n") for b in re.split(r"\n(?=  - id: )", "\n" + body) if b.strip()]
# Toți creatorii apar în Presă. Cei fără nume de presă confirmat se caută pe server doar după handle și doar în articole
# despre rețele sociale: un nume ghicit („Alexandru Bălan”) ar aduce știri despre altcineva.
CONTEXT = "['tiktok', 'influencer', 'creator', 'vlog', 'youtube', 'social media', 'urmaritori', 'manele', 'muzica', 'muzică', 'cantaret', 'cântăreț', 'rapper', 'trapper', 'retele sociale', 'rețele sociale']"
def guarded(block):
    eid = re.match(r"\s*- id: (\S+)", block).group(1)
    if eid in confirmed:
        # nici la un nume confirmat, un singur cuvânt (un nume de familie ca „Șelaru”) nu e lăsat fără context
        if re.search(r"\n    requires_context: \[\]", block):
            name = (re.search(r"\n    display_name: '([^']*)'", block) or re.search(r"- id: (\S+)", block)).group(1).lower()
            handle = (re.search(r"\n    handle: '([^']+)'", block) or re.search(r"- id: (\S+)", block)).group(1).lower()
            def keep(alias):
                a = alias.strip("'").lower().lstrip("@")
                return " " in a or a in (name, handle)
            block = re.sub(r"\n    aliases: \[(.*)\]", lambda m: "\n    aliases: [" + ", ".join(x for x in re.findall(r"'[^']*'", m.group(1)) if keep(x)) + "]", block)
        return block
    handle = (re.search(r"\n    handle: '([^']+)'", block) or re.search(r"- id: (\S+)", block)).group(1)
    block = re.sub(r"\n    aliases: .*", f"\n    aliases: ['{handle}', '@{handle}']", block)
    block = re.sub(r"\n    query_terms: .*", f"\n    query_terms: ['\"{handle}\"']", block)
    block = re.sub(r"\n    requires_context: .*", f"\n    requires_context: {CONTEXT}", block)
    return block
open(f"{out}/config/entities.yaml", "w", encoding="utf-8", newline="\n").write(head + "\nentities:\n" + "\n\n".join(map(guarded, blocks)) + "\n")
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
