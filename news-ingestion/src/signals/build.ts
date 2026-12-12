/**
 * Build data/analysis/article_signals.jsonl from everything in articles/.
 *
 * Cheap (about a second per thousand articles), deterministic, and fully
 * local. Rebuilt whole every time, because IDF depends on the whole corpus.
 */
import { loadConfig, type LoadedConfig } from '../config.js';
import { analysisFile } from '../paths.js';
import { articlesFor, knownEntityDirs } from '../read.js';
import { ArticleSignals, SIGNALS_VERSION, type Article } from '../schema.js';
import { writeCache } from '../store.js';
import { SENTIMENT_PARAMS, loadLexicon, sentiment, type Lexicon } from './sentiment.js';
import { Corpus, TFIDF_PARAMS, nameTerms, salience, terms, topTerms } from './tfidf.js';
import { TEAM_STOPWORDS } from './text.js';

const ALL_TIME_DAYS = 36_500;
/** README: "window = body_text[max(0, start - 300): end + 300]". */
export const WINDOW_CHARS = 300;

export const SIGNALS_NOTE =
  'Local word statistics, not judgments. TF-IDF salience says how much of an article is about a name, ' +
  'not who the person is. Sentiment is the tone of the words (config/sentiment.txt), with no context: ' +
  'a crime report is negative whoever it is about. Use both to sort and to choose what a person reads.';

/** Text within WINDOW_CHARS of each mention of one creator, merged. */
export function aroundText(article: Article, entityId: string): string | null {
  const spans: [number, number][] = [];
  let inHeadline = false;
  for (const m of article.mentions) {
    if (m.entity_id !== entityId) continue;
    inHeadline ||= m.in_headline;
    for (const [start, end] of m.offsets) {
      spans.push([Math.max(0, start - WINDOW_CHARS), Math.min(article.body_text.length, end + WINDOW_CHARS)]);
    }
  }
  spans.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const s of spans) {
    const last = merged.at(-1);
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
    else merged.push([...s]);
  }
  const parts = merged.map(([a, b]) => article.body_text.slice(a, b));
  if (inHeadline) parts.unshift(article.title);
  // "." between windows: a negation never reaches across a gap.
  return parts.length ? parts.join(' . ') : null;
}

export function signalsFor(
  article: Article,
  corpus: Corpus,
  names: Map<string, Set<string>>,
  lex: Lexicon,
  now: string,
): ArticleSignals {
  const docTerms = terms(`${article.title}\n${article.body_text}`);
  const full = corpus.vector(docTerms);
  const pruned = corpus.vector(docTerms, (t) => corpus.inVocab(t));

  const sal: Record<string, number> = {};
  const around: Record<string, ReturnType<typeof sentiment>> = {};
  for (const id of article.entity_ids) {
    sal[id] = salience(full, names.get(id) ?? new Set());
    const text = aroundText(article, id);
    if (text) around[id] = sentiment(text, lex);
  }

  return ArticleSignals.parse({
    signals_version: SIGNALS_VERSION,
    article_id: article.id,
    cluster_id: article.dedup.cluster_id,
    entity_ids: article.entity_ids,
    published_at: article.published_at,
    tfidf: { top_terms: topTerms(pruned), salience: sal },
    sentiment: { article: sentiment(`${article.title}. ${article.body_text}`, lex), around },
    computed_at: now,
  });
}

/** Every stored article once (an article about two creators is in both dirs). */
export async function allArticles(): Promise<Article[]> {
  const byId = new Map<string, Article>();
  for (const dir of await knownEntityDirs()) {
    for (const a of await articlesFor(dir, ALL_TIME_DAYS)) byId.set(a.id, a);
  }
  return [...byId.values()].sort((a, b) => a.published_at.localeCompare(b.published_at) || a.id.localeCompare(b.id));
}

export async function buildSignals(config?: LoadedConfig): Promise<{ articles: number; documents: number; ms: number }> {
  const t0 = Date.now();
  const cfg = config ?? (await loadConfig());
  const lex = loadLexicon();
  const articles = await allArticles();

  // One document per syndication cluster for document frequency.
  const perCluster = new Map<string, string[]>();
  const termsById = new Map<string, string[]>();
  for (const a of articles) {
    const t = terms(`${a.title}\n${a.body_text}`);
    termsById.set(a.id, t);
    if (!perCluster.has(a.dedup.cluster_id) || a.dedup.is_canonical_in_cluster) perCluster.set(a.dedup.cluster_id, t);
  }
  const corpus = new Corpus(perCluster.values());

  const names = new Map<string, Set<string>>();
  for (const e of cfg.entities) names.set(e.id, nameTerms([e.display_name, ...e.aliases]));

  const now = new Date().toISOString();
  const lines = articles.map((a) => JSON.stringify(signalsFor(a, corpus, names, lex, now)));
  await writeCache(analysisFile.signals, lines.length ? `${lines.join('\n')}\n` : '');
  await writeCache(analysisFile.signalsInfo, `${JSON.stringify({
    signals_version: SIGNALS_VERSION,
    computed_at: now,
    articles: articles.length,
    documents_for_idf: corpus.n,
    tfidf: TFIDF_PARAMS,
    sentiment: { ...SENTIMENT_PARAMS, lexicon: 'config/sentiment.txt', lexicon_entries: lex.size },
    window_chars: WINDOW_CHARS,
    stopwords: ['config/stopwords-en.txt (scikit-learn)', TEAM_STOPWORDS.replace(/\\/g, '/').replace(/^.*\/tools\//, 'tools/')],
    note: SIGNALS_NOTE,
  }, null, 2)}\n`);
  return { articles: articles.length, documents: corpus.n, ms: Date.now() - t0 };
}
