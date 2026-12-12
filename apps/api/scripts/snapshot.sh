#!/usr/bin/env bash
# Copiază local, doar prin citire, datele de pe computebox de care are nevoie prototipul:
# conturile, clipurile (cu cifre și comentarii), istoricul followerilor, interacțiunile clasificate,
# transcrierile, detecțiile confirmate și etichetele de reclamă din paginile clipurilor.
# Nu modifică nimic pe server. Rezultatul: apps/api/.data/ (nu intră în git).
#
#   bash apps/api/scripts/snapshot.sh

set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="${OUT:-$HERE/../.data}"
KEY="${KEY:-$HOME/.ssh/id_ed25519_brandfit}"
HOST="${HOST:-root@195.201.29.65}"
SSH=(ssh -i "$KEY" -o BatchMode=yes -o ConnectTimeout=20 "$HOST")

mkdir -p "$OUT"

# Un tabel din baza brandfit, ca listă JSON, într-un fișier local.
q() {
  local name="$1" sql="$2"
  printf '%s\n' "SELECT coalesce(json_agg(t), '[]') FROM ($sql) t;" | "${SSH[@]}" 'psql -d brandfit -At -f -' > "$OUT/$name.json"
  echo "  $name: $(wc -c < "$OUT/$name.json") bytes"
}

echo "Baza de date:"
q influencers "SELECT id, handle, platform, display_name, bio, verified, in_roster, followers, aliases FROM influencers"
q videos "SELECT id, influencer_id, url, posted_at, duration_s, caption, hashtags, sound_title, sound_author, metrics, top_comments, comments_total, deleted_at FROM videos"
q influencer_snapshots "SELECT influencer_id, taken_at, followers, following, total_likes, video_count FROM influencer_snapshots ORDER BY taken_at"
q interactions "SELECT id, video_id, src_id, dst_id, type, source, match_method, ts, evidence_text FROM interactions"

echo "Detecții confirmate și etichete de reclamă:"
"${SSH[@]}" 'python3 - <<"PY"
import json, glob, os
det = {}
for p in glob.glob("/srv/brandfit/detections/tiktok/*/*.json"):
    try:
        d = json.load(open(p))
    except Exception:
        continue
    ok = [{"category": x.get("category"), "label": x.get("label"), "description": x.get("description"), "start": x.get("start")}
          for x in d.get("detections") or [] if x.get("status") == "confirmed"]
    if ok:
        det[d.get("video_id") or os.path.basename(p)[:-5]] = ok
ads = {}
for p in glob.glob("/srv/brandfit/details/tiktok/*/*.json"):
    try:
        d = json.load(open(p))
    except Exception:
        continue
    ad = d.get("ad") or {}
    stickers = [s for s in d.get("sticker_texts") or [] if s]
    if ad.get("is_ad") or ad.get("ad_authorization") or ad.get("brand_organic_type") or stickers:
        ads[d.get("video_id") or os.path.basename(p)[:-5]] = {"ad": ad, "sticker_texts": stickers}
print(json.dumps({"detections": det, "details": ads}))
PY' > "$OUT/extras.json"
echo "  extras: $(wc -c < "$OUT/extras.json") bytes"

echo "Transcrieri:"
rsync -a --delete -e "ssh -i $KEY -o BatchMode=yes" "$HOST:/srv/brandfit/transcripts/tiktok/" "$OUT/transcripts/"
echo "  $(find "$OUT/transcripts" -name '*.json' | wc -l | tr -d ' ') fișiere"

date -u +%Y-%m-%dT%H:%M:%SZ > "$OUT/snapshot_at.txt"
echo "Gata: $OUT"
