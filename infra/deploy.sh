#!/usr/bin/env bash
# Publică site-ul pe brandfit.algoritmus.ro. Totul se construiește local și se trimite gata făcut: pe server nu se
# instalează pachete. Fiecare publicare e un folder nou în /srv/brandfit/site/releases; `current` arată spre cea activă.
#
#   bash infra/deploy.sh            # API + site
#   bash infra/deploy.sh api        # doar API-ul (site-ul rămâne cel activ)
#   bash infra/deploy.sh data       # doar datele: export nou din baza de pe server
#   bash infra/deploy.sh news       # știrile din news-ingestion (doar numele confirmate; infra/pack_news.py)
#   bash infra/deploy.sh rollback   # înapoi la publicarea de dinainte

set -euo pipefail
cd "$(dirname "$0")/.."
HOST="${HOST:-root@195.201.29.65}"
SITE=/srv/brandfit/site
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST")
WHAT="${1:-all}"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT

check() {
  "${SSH[@]}" 'for i in $(seq 30); do curl -fsS -m 5 127.0.0.1:4010/health && { [ ! -d /srv/brandfit/site/current/web ] || curl -fsS -m 5 -o /dev/null 127.0.0.1:3010/; } && exit 0; sleep 1; done; echo "NU răspunde"; journalctl -u brandfit-api -u brandfit-web -n 30 --no-pager; exit 1'
}

if [ "$WHAT" = rollback ]; then
  "${SSH[@]}" "cd $SITE/releases && prev=\$(ls -1 | grep -v \"^\$(basename \$(readlink ../current))\$\" | tail -1) && [ -n \"\$prev\" ] && ln -sfn releases/\$prev ../current && systemctl restart brandfit-api brandfit-web && echo \"activ: \$prev\""
  check
  exit
fi

if [ "$WHAT" = news ] || ! "${SSH[@]}" "test -d $SITE/news/config"; then
  PYTHONIOENCODING=utf-8 python infra/pack_news.py "$OUT/news"
  tar cz -C "$OUT/news" . | "${SSH[@]}" "rm -rf $SITE/news.new && mkdir -p $SITE/news.new && tar xz --no-same-owner -C $SITE/news.new && chmod -R a+rX $SITE/news.new && rm -rf $SITE/news && mv $SITE/news.new $SITE/news"
  rm -rf "$OUT/news"
  [ "$WHAT" = news ] && { "${SSH[@]}" "systemctl restart brandfit-api"; check; exit; }
fi

if [ "$WHAT" = data ] || ! "${SSH[@]}" "test -f $SITE/data/videos.json"; then
  "${SSH[@]}" "mkdir -p $SITE/data"
  # exporturile doar citesc bazele; rezultatul se mută în loc doar dacă au reușit amândouă
  "${SSH[@]}" "T=\$(mktemp -d) && trap 'rm -rf \$T' EXIT && python3 - \$T >&2 && cp -r \$T/. $SITE/data/" < apps/api/scripts/export_app.py
  "${SSH[@]}" "python3 - > $SITE/data/clips.json.part && mv $SITE/data/clips.json.part $SITE/data/clips.json" < apps/api/scripts/export_clips.py
  "${SSH[@]}" "cp /srv/brandfit/app/apps/api/.data/verdicts.json $SITE/data/ 2>/dev/null; [ -f $SITE/data/state.json ] || cp /srv/brandfit/app/apps/api/.data/state.json $SITE/data/ 2>/dev/null; chown -R www-data: $SITE/data; systemctl restart brandfit-api 2>/dev/null || true"
  [ "$WHAT" = data ] && { check; exit; }
fi

# API: un singur fișier, lângă schema pe care o citește (aceleași căi relative ca în repo)
mkdir -p "$OUT/api/apps/api/src/proto" "$OUT/api/packages/shared/graphql"
node "$(ls -d node_modules/.pnpm/esbuild@0.28*/node_modules/esbuild/bin/esbuild | head -1)" apps/api/src/proto/http.ts \
  --bundle --platform=node --format=esm --target=node22 --external:bufferutil --external:utf-8-validate --log-level=warning \
  --banner:js='import{createRequire as __cr}from"node:module";const require=__cr(import.meta.url);' \
  --outfile="$OUT/api/apps/api/src/proto/http.mjs"
cp packages/shared/graphql/schema.graphql "$OUT/api/packages/shared/graphql/"

if [ "$WHAT" = all ]; then
  # Git Bash pe Windows transformă „/graphql” din variabile în „C:/Program Files/Git/graphql”: oprim conversia
  (cd apps/web && MSYS2_ENV_CONV_EXCL="*" MSYS_NO_PATHCONV=1 NEXT_STANDALONE=1 NEXT_PUBLIC_USE_MOCKS=false NEXT_PUBLIC_DEMO_CACHE=false NEXT_PUBLIC_GRAPHQL_URL=/graphql API_ORIGIN=http://127.0.0.1:4010 node node_modules/next/dist/bin/next build)
  if grep -rqE "Program Files|localhost:4000" apps/web/.next-deploy/static; then echo "build greșit: adresa API-ului e o cale locală"; exit 1; fi
  python infra/pack_standalone.py apps/web/.next-deploy/standalone "$OUT/web"
  mkdir -p "$OUT/web/apps/web/.next-deploy"
  cp -r apps/web/.next-deploy/static "$OUT/web/apps/web/.next-deploy/static"
  cp -r apps/web/public "$OUT/web/apps/web/public"
  rm -f "$OUT"/web/apps/web/.env*
fi

REL="$(date -u +%Y%m%d-%H%M%S)-$(git rev-parse --short HEAD)"
tar cz -C "$OUT" . | "${SSH[@]}" "mkdir -p $SITE/releases/$REL && tar xz --no-same-owner -C $SITE/releases/$REL && python3 -c \"import os,sys;d=sys.argv[1];[os.makedirs(os.path.dirname(os.path.join(d,l)),exist_ok=True) or os.symlink(t,os.path.join(d,l)) for l,t in (x.rstrip(chr(10)).split(chr(9)) for x in open(os.path.join(d,'links.txt')))]\" $SITE/releases/$REL/web 2>/dev/null; true && chmod -R a+rX $SITE/releases/$REL"
[ "$WHAT" = api ] && "${SSH[@]}" "[ ! -d $SITE/current/web ] || cp -r $SITE/current/web $SITE/releases/$REL/web"
tar c -C infra brandfit-api.service brandfit-web.service | "${SSH[@]}" "tar x --no-same-owner -C /etc/systemd/system && systemctl daemon-reload"
"${SSH[@]}" "ln -sfn $SITE/news/config $SITE/releases/$REL/api/apps/api/src/config && ln -sfn $SITE/news/data $SITE/releases/$REL/api/apps/api/src/data && ln -sfn releases/$REL $SITE/current && systemctl enable -q brandfit-api && systemctl restart brandfit-api && if [ -d $SITE/current/web ]; then systemctl enable -q brandfit-web && systemctl restart brandfit-web; fi"
check
# se păstrează ultimele 5 publicări
"${SSH[@]}" "cd $SITE/releases && ls -1 | head -n -5 | xargs -r rm -rf --"
echo "Publicat: $REL"
