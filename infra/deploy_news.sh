#!/usr/bin/env bash
# Publică serverul de știri (news-ingestion) pe computebox, ca serviciul brandfit-news.
#
#   bash infra/deploy_news.sh          # codul și config-ul; articolele colectate pe server rămân
#   bash infra/deploy_news.sh data     # înlocuiește și articolele de pe server cu cele locale (doar nume confirmate)
#
# Instalează și brandfit-news-update.timer: din 3 în 3 ore, știrile noi pentru toți creatorii (infra/news_update.sh).
#   journalctl -u brandfit-news-update      # ce a găsit fiecare rundă
#   systemctl start brandfit-news-update    # o rundă acum
#
# Pe server: /srv/brandfit/site/news-app (codul, cu `npm ci` acolo), /srv/brandfit/site/news/{config,data} (config și
# articole, comune cu API-ul), /srv/brandfit/site/tools (lista de conturi și stopwords, citite de news-ingestion).

set -euo pipefail
cd "$(dirname "$0")/.."
HOST="${HOST:-root@195.201.29.65}"
SITE=/srv/brandfit/site
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST")
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT

FIRST=$("${SSH[@]}" "test -d $SITE/news/data/articles && echo no || echo yes")
if [ "${1:-}" = data ] || [ "$FIRST" = yes ]; then
  PYTHONIOENCODING=utf-8 python infra/pack_news.py "$OUT/news"
else
  PYTHONIOENCODING=utf-8 python infra/pack_news.py "$OUT/news" --config-only
fi

# codul: doar sursele și lockfile-ul; dependențele se instalează pe server, pentru Linux
mkdir -p "$OUT/app" "$OUT/tools/download" "$OUT/tools/dataset"
cp -r news-ingestion/src news-ingestion/package.json news-ingestion/package-lock.json news-ingestion/tsconfig.json "$OUT/app/"
cp tools/download/accounts.txt "$OUT/tools/download/"
cp tools/dataset/stopwords.txt "$OUT/tools/dataset/"
cp infra/brandfit-news.service infra/brandfit-news-update.service infra/brandfit-news-update.timer infra/news_update.sh "$OUT/"

tar cz -C "$OUT" . | "${SSH[@]}" "set -e
  T=\$(mktemp -d); trap 'rm -rf \$T' EXIT; tar xz --no-same-owner -C \$T
  mkdir -p $SITE/news $SITE/tools
  if [ -d \$T/news/data ]; then rm -rf $SITE/news/data.new && mv \$T/news/data $SITE/news/data.new && rm -rf $SITE/news/data && mv $SITE/news/data.new $SITE/news/data; fi
  rm -rf $SITE/news/config && mv \$T/news/config $SITE/news/config
  cp -r \$T/tools/. $SITE/tools/
  chown -R www-data: $SITE/news
  # codul nou se instalează alături și se mută în loc doar dacă npm ci a reușit
  rm -rf $SITE/news-app.new && mv \$T/app $SITE/news-app.new
  if [ -f $SITE/news-app/package-lock.json ] && cmp -s $SITE/news-app/package-lock.json $SITE/news-app.new/package-lock.json; then
    cp -a $SITE/news-app/node_modules $SITE/news-app.new/
  else
    (cd $SITE/news-app.new && npm ci --no-audit --no-fund --loglevel=error >&2)
  fi
  ln -sfn ../news/config $SITE/news-app.new/config
  ln -sfn ../news/data $SITE/news-app.new/data
  chmod -R a+rX $SITE/news-app.new $SITE/tools
  rm -rf $SITE/news-app.old; [ -d $SITE/news-app ] && mv $SITE/news-app $SITE/news-app.old; mv $SITE/news-app.new $SITE/news-app; rm -rf $SITE/news-app.old
  cp \$T/brandfit-news.service \$T/brandfit-news-update.service \$T/brandfit-news-update.timer /etc/systemd/system/
  install -m 755 \$T/news_update.sh $SITE/news-update.sh
  systemctl daemon-reload && systemctl enable -q brandfit-news && systemctl restart brandfit-news && systemctl enable -q --now brandfit-news-update.timer
  systemctl restart brandfit-api
  for i in \$(seq 40); do curl -fs -m 3 -o /dev/null 127.0.0.1:4321/ && { echo 'news ok'; exit 0; }; sleep 1; done
  journalctl -u brandfit-news -n 30 --no-pager; exit 1"
