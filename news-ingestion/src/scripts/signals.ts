/**
 * npm run signals                      rebuild data/analysis/article_signals.jsonl
 * npm run signals -- --show selly      ...then list that creator's articles by salience
 * npm run signals -- --show selly --sort sentiment
 *
 * Local only: no API key, no model, no cost. Backfill and live rebuild the
 * file themselves after storing new articles; run this after editing
 * config/sentiment.txt or tools/dataset/stopwords.txt.
 */
import { loadConfig } from '../config.js';
import { analysisFile, abs } from '../paths.js';
import { ArticleSignals } from '../schema.js';
import { allArticles, buildSignals } from '../signals/build.js';
import { creatorTone } from '../signals/tone.js';
import { articlesFor, toClusters } from '../read.js';
import { readFile } from 'node:fs/promises';

const args = process.argv.slice(2);
const show = args.includes('--show') ? args[args.indexOf('--show') + 1] : null;
const sortBy = args.includes('--sort') ? args[args.indexOf('--sort') + 1] : 'salience';

const config = await loadConfig();
const r = await buildSignals(config);
console.log(`signals: ${r.articles} article(s), IDF over ${r.documents} story cluster(s), ${r.ms} ms -> data/${analysisFile.signals}`);

if (show) {
  if (!config.entityById.has(show)) { console.error(`no creator "${show}"`); process.exit(2); }
  const rows = (await readFile(abs(analysisFile.signals), 'utf8')).split('\n').filter(Boolean)
    .map((l) => ArticleSignals.parse(JSON.parse(l)))
    .filter((s) => s.entity_ids.includes(show));
  const titles = new Map((await allArticles()).map((a) => [a.id, a]));
  const key = (s: ArticleSignals): number =>
    sortBy === 'sentiment' ? (s.sentiment.around[show]?.score ?? s.sentiment.article.score) : -(s.tfidf.salience[show] ?? 0);
  rows.sort((a, b) => key(a) - key(b));

  const counts = { positive: 0, negative: 0, neutral: 0, mixed: 0 };
  for (const s of rows) counts[(s.sentiment.around[show] ?? s.sentiment.article).label]++;
  console.log(`\n${config.entityById.get(show)!.display_name}: ${rows.length} article(s) · around the name: ` +
    `${counts.negative} negative · ${counts.mixed} mixed · ${counts.neutral} neutral · ${counts.positive} positive\n`);
  const tone = creatorTone(toClusters(await articlesFor(show, 36_500)), new Map(rows.map((r) => [r.article_id, r])), show);
  console.log(tone.status === 'scored'
    ? `press tone note: ${tone.note}/10 over ${tone.stories} subject story cluster(s) (5.5 = neutral; tone of the words, not a verdict)\n`
    : `press tone note: none (${tone.stories} subject story cluster(s), 3 needed)\n`);
  console.log('  date        salience  tone (around name)   title / top terms');
  for (const s of rows.slice(0, 40)) {
    const a = titles.get(s.article_id);
    const t = s.sentiment.around[show] ?? s.sentiment.article;
    console.log(
      `  ${s.published_at.slice(0, 10)}  ${(s.tfidf.salience[show] ?? 0).toFixed(3).padStart(7)}   ` +
      `${t.label.padEnd(8)} ${t.score >= 0 ? '+' : ''}${t.score.toFixed(2)}       ${(a?.title ?? '').slice(0, 70)}`,
    );
    const ev = [...Object.keys(t.terms.negative).map((w) => `-${w}`), ...Object.keys(t.terms.positive).map((w) => `+${w}`)];
    console.log(`  ${' '.repeat(38)}${s.tfidf.top_terms.slice(0, 5).map((x) => x.term).join(', ')}` +
      (ev.length ? `   [${ev.slice(0, 6).join(' ')}]` : ''));
  }
  if (rows.length > 40) console.log(`  ... ${rows.length - 40} more`);
}
