#!/usr/bin/env bash
# Rulează PE SERVER: pregătește varianta H.264 a primelor N clipuri (cele mai controversate) ale fiecărui influencer, ca
# browserele fără HEVC să nu aștepte conversia. Un clip odată, cu prioritate minimă; ce există deja se sare.
set -u
N="${1:-6}"; OUT=/srv/brandfit/site/data/media/h264; mkdir -p "$OUT"
curl -s 127.0.0.1:4010/graphql -H 'content-type: application/json' \
  -d "{\"query\":\"{influencers{handle platform videos(limit:$N,order:CONTROVERSY){id videoUrl}}}\"}" |
python3 -c '
import json,sys
inf=json.load(sys.stdin)["data"]["influencers"]
for k in range(max(len(i["videos"]) for i in inf)):
    for i in inf:
        if k<len(i["videos"]) and i["videos"][k]["videoUrl"]: print(i["platform"].lower(), i["handle"], i["videos"][k]["id"])' |
while read -r p h id; do
  f="/srv/brandfit/videos/$p/$h/$id.mp4"; [ -f "$OUT/$id.mp4" ] || [ ! -f "$f" ] && continue
  [ "$(ffprobe -v error -select_streams v:0 -show_entries stream=codec_name -of csv=p=0 "$f" </dev/null)" = h264 ] && continue
  ffmpeg -v error -y -threads 2 -i "$f" -vf scale=480:-2 -c:v libx264 -preset veryfast -crf 27 -pix_fmt yuv420p -c:a aac -b:a 64k -movflags +faststart "$OUT/$id.pre.mp4" </dev/null && mv "$OUT/$id.pre.mp4" "$OUT/$id.mp4" || rm -f "$OUT/$id.pre.mp4"
done
echo "gata: $(ls "$OUT" | wc -l)"
