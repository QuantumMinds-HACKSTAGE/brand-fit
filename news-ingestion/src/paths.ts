/**
 * The on-disk layout, expressed once as code.
 *
 * Nothing else in the codebase builds a path by string concatenation. If the
 * layout has to change, it changes here and the consumers' documented paths
 * change with it in one commit.
 *
 * Paths stored INSIDE records are always store-relative with forward slashes,
 * so a data/ directory can be zipped and handed to a teammate on another OS.
 */
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MODULE_ROOT = fileURLToPath(new URL('..', import.meta.url));
export const STORE_ROOT = join(MODULE_ROOT, 'data');
export const CONFIG_ROOT = join(MODULE_ROOT, 'config');

/** Every directory the store needs. `npm run layout` creates these. */
export const STORE_DIRS = [
  'articles',
  'media',
  'raw',
  'index',
  'state',
  'quarantine',
  'dlq',
  'analysis',
] as const;

export const configFile = {
  sources: join(CONFIG_ROOT, 'sources.yaml'),
  entities: join(CONFIG_ROOT, 'entities.yaml'),
};

/** Absolute path from a store-relative one. */
export const abs = (relative: string): string => join(STORE_ROOT, relative);

/**
 * Articles are partitioned by PUBLISH month, not ingest date, so the query
 * Data Processing actually issues - "the last 2 months" - is a two-file read
 * instead of a full-store scan.
 */
export function articlesPath(entityId: string, publishedAtIso: string): string {
  const month = publishedAtIso.slice(0, 7); // YYYY-MM
  return `articles/${entityId}/${month}.jsonl`;
}

/** All month partitions an entity could have in a window, newest first. */
export function articleMonths(from: Date, to: Date): string[] {
  const months: string[] = [];
  const cursor = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1));
  const floor = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1);
  while (cursor.getTime() >= floor) {
    months.push(cursor.toISOString().slice(0, 7));
    cursor.setUTCMonth(cursor.getUTCMonth() - 1);
  }
  return months;
}

/**
 * Content-addressed media. The same promo photo shows up across every
 * syndicated copy of a story; hashing the bytes deduplicates it for free and
 * makes re-running the backfill write zero new image data.
 *
 * The two-character shard keeps any single directory small enough that
 * Windows directory enumeration stays fast.
 */
export function mediaPath(sha256: string, ext: string): string {
  return `media/${sha256.slice(0, 2)}/${sha256}${ext}`;
}

export function mediaSidecarPath(sha256: string): string {
  return `media/${sha256.slice(0, 2)}/${sha256}.json`;
}

/**
 * Gzipped original HTML, keyed by the same id as the article.
 * This is what lets us improve extraction later without re-crawling 60 days
 * of news - which would be both rude to publishers and partly impossible,
 * since some URLs will have moved or gone.
 */
export function rawPath(articleId: string): string {
  return `raw/${articleId.slice(0, 2)}/${articleId}.html.gz`;
}

/** Append-only side channels, partitioned by the month they were written. */
export const monthStamped = (dir: 'quarantine' | 'dlq', now = new Date()): string =>
  `${dir}/${now.toISOString().slice(0, 7)}.jsonl`;

export const indexFile = {
  /** CACHE ONLY. Deletable. Rebuilt by `npm run reindex`. */
  seen: 'index/seen.sqlite',
  /** Global reverse-chronological tail. The UI tails this file. */
  feed: 'index/feed.jsonl',
};

/**
 * CACHE ONLY. Every article URL a publisher's sitemaps list for the backfill
 * window, one JSONL line each. Walking sitemaps costs minutes; matching a
 * creator's name against this file costs milliseconds - so the walk happens
 * once and every later search (a new creator added in the UI, a re-run with
 * a corrected name) reuses it. Deletable; the next backfill rebuilds it.
 */
export const urlIndexPath = (sourceId: string): string => `index/urls/${sourceId}.jsonl`;

export const stateFile = {
  /** Per-source ETag / Last-Modified / last_seen for the live poller. */
  cursors: 'state/cursors.json',
  /** Per (entity x window) checkpoints that make the backfill resumable. */
  backfill: 'state/backfill.json',
  /** When each source's sitemaps were last walked, and what the walk found. */
  sitemaps: 'state/sitemaps.json',
  /** Which pagination shape each source's search page uses. */
  searchPages: 'state/searchpages.json',
  /** Sites that failed in the last run: how, when, and when to retry. */
  hosts: 'state/hosts.json',
};

/**
 * Derived analysis, rebuilt from articles/ by `npm run signals`. Same idea as
 * the team's `dataset/analysis/` layer: deletable, never the source of truth.
 */
export const analysisFile = {
  /** One line per stored article: TF-IDF terms, salience, sentiment. */
  signals: 'analysis/article_signals.jsonl',
  /** When it was built, with which parameters and over how many documents. */
  signalsInfo: 'analysis/signals_info.json',
};

export const runManifest = (runId: string): string => `state/runs/${runId}.json`;
