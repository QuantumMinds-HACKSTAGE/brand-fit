#!/usr/bin/env bash
# Rulează PE SERVER, din 3 în 3 ore (brandfit-news-update.timer): caută știrile noi din ultimele 7 zile pentru fiecare
# creator, prin serverul de știri care rulează deja (același drum ca butonul „Colectează”), deci un singur proces
# scrie articolele. La final reface analiza de ton și reîncălzește lista din API.
set -u
NEWS=http://127.0.0.1:4321
ENTITIES=/srv/brandfit/site/news/config/entities.yaml
total=0
for id in $(sed -n 's/^  - id: //p' "$ENTITIES"); do
  out=$(curl -sN --max-time 900 "$NEWS/api/search?entity=$id&days=7&rss=1" | tr -d '\r')
  stored=$(printf '%s\n' "$out" | sed -n '/^event: done/{n;s/^data: //p}' | python3 -c 'import json,sys
d=sys.stdin.read().strip()
print(json.loads(d).get("stored",0) if d else 0)' 2>/dev/null || echo 0)
  [ -z "$stored" ] && stored=0
  echo "$id: $stored noi"
  total=$((total + stored))
done
if [ "$total" -gt 0 ]; then
  curl -s -m 600 -o /dev/null -w "ton refăcut: %{http_code}\n" -X POST "$NEWS/api/signals"
fi
curl -s -m 120 -o /dev/null -w "lista din API: %{http_code}\n" http://127.0.0.1:4010/graphql -H 'content-type: application/json' -d '{"query":"{press{id}}"}'
echo "gata: $total articole noi"
