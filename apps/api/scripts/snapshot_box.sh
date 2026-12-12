#!/usr/bin/env bash
# Aduce local toate datele prototipului de pe computebox: export_app.py (baza brandfit_app, pachetele, transcrierile)
# și export_clips.py (detalii per clip). Scripturile se trimit prin stdin, deci nu se instalează nimic pe server; singurul
# lucru scris acolo e un folder temporar, șters la final. Merge și din Git Bash pe Windows (fără rsync).
# Campaniile și căutările create local (.data/state.json) rămân neatinse.
#
#   bash apps/api/scripts/snapshot_box.sh          # apoi repornește `pnpm --filter @brand-fit/api proto`
#   KEY=~/.ssh/alta_cheie bash apps/api/scripts/snapshot_box.sh

set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="${OUT:-$HERE/../.data}"
HOST="${HOST:-root@195.201.29.65}"
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=20 ${KEY:+-i "$KEY"} "$HOST")

mkdir -p "$OUT"
"${SSH[@]}" 'T=$(mktemp -d) && trap "rm -rf $T" EXIT && python3 - "$T" >&2 && tar cz -C "$T" .' < "$HERE/export_app.py" | tar xz -C "$OUT"
"${SSH[@]}" 'python3 - | gzip' < "$HERE/export_clips.py" | gunzip > "$OUT/clips.json.part"
mv "$OUT/clips.json.part" "$OUT/clips.json"

# Verdictele modelului de pe server, ca un API local cu PROTO_LLM=off să arate confirmările, nu doar cuvinte-cheie.
# Cele locale, dacă există, se păstrează și au întâietate.
"${SSH[@]}" 'cat /srv/brandfit/app/apps/api/.data/verdicts.json 2>/dev/null || echo "{}"' > "$OUT/verdicts.json.part"
node -e 'const fs=require("fs"),[f]=process.argv.slice(1),r=(p)=>fs.existsSync(p)?JSON.parse(fs.readFileSync(p,"utf8")):{};fs.writeFileSync(f,JSON.stringify({...r(f+".part"),...r(f)}));fs.unlinkSync(f+".part")' "$OUT/verdicts.json"
echo "Gata: $OUT"
