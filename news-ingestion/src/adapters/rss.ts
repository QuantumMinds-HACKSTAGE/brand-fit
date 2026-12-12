/**
 * The live feed adapter.
 *
 * Polls every enabled source's RSS feeds at its tier interval and yields the
 * URLs it has not seen before. It does NOT fetch article bodies - that is
 * the shared pipeline's job, so both discovery paths behave identically.
 *
 * ---------------------------------------------------------------------
 * CONDITIONAL REQUESTS ARE THE WHOLE TRICK
 *
 * We store each feed's ETag and Last-Modified and send them back as
 * If-None-Match / If-Modified-Since. An unchanged feed then answers 304
 * with no body, costing a few hundred bytes. That is what makes polling 10
 * sources every 2 minutes reasonable rather than abusive - without it we
 * would re-download every feed in full, forever, to learn nothing.
 * ---------------------------------------------------------------------
 *
 * Note this adapter discovers by SOURCE, not by entity, so it does not
 * implement SourceAdapter.discover(entity, ...). Feeds are generic: most
 * items concern nobody we track and get dropped at pipeline stage 07. The
 * API and sitemap adapters, which query per creator, keep that interface.
 */
import Parser from 'rss-parser';

import { TIER_POLL_MS, type SourceConfig } from '../schema.js';
import type { RawItem } from './types.js';
import { classifyError, wasOffline, whenOnline } from '../pipeline/net.js';

const USER_AGENT =
  process.env.FETCH_USER_AGENT ??
  'BrandFitBot/0.1 (+https://example.org/brandfit; research prototype)';

const FEED_TIMEOUT_MS = Number(process.env.FEED_TIMEOUT_MS ?? 12_000);

/** Hard cap per poll, so a feed that republishes everything cannot flood us. */
const MAX_ITEMS_PER_POLL = 40;

const parser = new Parser({
  customFields: { item: [['content:encoded', 'contentEncoded']] },
});

/** Per-feed state, persisted so a restart does not re-ingest the backlog. */
export interface FeedCursor {
  etag: string | null;
  last_modified: string | null;
  /** Links already yielded, newest first. Bounded - see MAX_SEEN_LINKS. */
  seen_links: string[];
  last_polled_at: string | null;
  last_status: number | null;
  /** Consecutive failures, for the backoff in the scheduler. */
  consecutive_failures: number;
}

const MAX_SEEN_LINKS = 200;

export const emptyCursor = (): FeedCursor => ({
  etag: null,
  last_modified: null,
  seen_links: [],
  last_polled_at: null,
  last_status: null,
  consecutive_failures: 0,
});

/** Stable key for the cursor map. One cursor per feed URL, not per source. */
export const cursorKey = (sourceId: string, feedUrl: string): string =>
  `${sourceId}|${feedUrl}`;

export interface PollResult {
  status: number;
  /** 304, or 200 with nothing new. */
  unchanged: boolean;
  items: RawItem[];
  cursor: FeedCursor;
  error?: string;
  /** Items the feed carried, before the seen-links filter. */
  totalInFeed: number;
}

/**
 * Poll one feed once.
 *
 * Never throws: a dead feed is an operational fact, not an exception, and
 * one broken source must not stop the loop. Failures come back as a result
 * with `error` set and `consecutive_failures` incremented.
 */
export async function pollFeed(
  source: SourceConfig,
  feedUrl: string,
  cursor: FeedCursor,
): Promise<PollResult> {
  const headers: Record<string, string> = {
    'user-agent': USER_AGENT,
    accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
  };
  if (cursor.etag) headers['if-none-match'] = cursor.etag;
  if (cursor.last_modified) headers['if-modified-since'] = cursor.last_modified;

  // During an outage, wait here instead of failing - then spread the
  // catch-up polls over a few seconds rather than firing all at once.
  const before = Date.now();
  await whenOnline();
  if (Date.now() - before > 1_000) await new Promise((r) => setTimeout(r, Math.random() * 5_000));

  const now = new Date().toISOString();

  let res: Response;
  try {
    res = await fetch(feedUrl, { headers, signal: AbortSignal.timeout(FEED_TIMEOUT_MS) });
  } catch (error) {
    // Our connection, not the feed: do not count it against the feed (its
    // backoff would delay catching up by up to an hour). Wait, then retry.
    const kind = classifyError(error);
    if ((kind === 'network' || kind === 'timeout') && (await wasOffline())) {
      return pollFeed(source, feedUrl, cursor);
    }
    return {
      status: 0,
      unchanged: false,
      items: [],
      totalInFeed: 0,
      error: error instanceof Error ? error.message : String(error),
      cursor: {
        ...cursor,
        last_polled_at: now,
        last_status: 0,
        consecutive_failures: cursor.consecutive_failures + 1,
      },
    };
  }

  // The payoff: no body to download, no XML to parse.
  if (res.status === 304) {
    return {
      status: 304,
      unchanged: true,
      items: [],
      totalInFeed: 0,
      cursor: { ...cursor, last_polled_at: now, last_status: 304, consecutive_failures: 0 },
    };
  }

  if (!res.ok) {
    return {
      status: res.status,
      unchanged: false,
      items: [],
      totalInFeed: 0,
      error: `HTTP ${res.status}`,
      cursor: {
        ...cursor,
        last_polled_at: now,
        last_status: res.status,
        consecutive_failures: cursor.consecutive_failures + 1,
      },
    };
  }

  let feed: Awaited<ReturnType<typeof parser.parseString>>;
  try {
    feed = await parser.parseString(await res.text());
  } catch (error) {
    return {
      status: res.status,
      unchanged: false,
      items: [],
      totalInFeed: 0,
      error: `unparseable feed: ${error instanceof Error ? error.message : String(error)}`,
      cursor: {
        ...cursor,
        last_polled_at: now,
        last_status: res.status,
        consecutive_failures: cursor.consecutive_failures + 1,
      },
    };
  }

  const seen = new Set(cursor.seen_links);
  const fresh: RawItem[] = [];
  const allLinks: string[] = [];

  for (const item of feed.items ?? []) {
    const link = item.link?.trim();
    if (!link) continue;
    allLinks.push(link);
    if (seen.has(link)) continue;

    fresh.push({
      url: link,
      title: item.title?.trim() ?? null,
      published_at_hint: item.isoDate ?? item.pubDate ?? null,
      // Feeds are generic - which creator this concerns is decided by the
      // alias match in pipeline stage 07, not here.
      entity_id: null,
      source_id: source.id,
      adapter: 'rss',
    });
    if (fresh.length >= MAX_ITEMS_PER_POLL) break;
  }

  return {
    status: res.status,
    unchanged: fresh.length === 0,
    items: fresh,
    totalInFeed: allLinks.length,
    cursor: {
      etag: res.headers.get('etag'),
      last_modified: res.headers.get('last-modified'),
      // Keep the feed's own links plus recent history, bounded.
      seen_links: [...new Set([...allLinks, ...cursor.seen_links])].slice(0, MAX_SEEN_LINKS),
      last_polled_at: now,
      last_status: res.status,
      consecutive_failures: 0,
    },
  };
}

/* ------------------------------------------------------------------ *
 * scheduling
 * ------------------------------------------------------------------ */

export interface FeedJob {
  source: SourceConfig;
  feedUrl: string;
  key: string;
  intervalMs: number;
}

/** Every feed across every enabled source, with its tier interval. */
export function feedJobs(sources: SourceConfig[]): FeedJob[] {
  const jobs: FeedJob[] = [];
  for (const source of sources) {
    for (const feedUrl of source.rss) {
      jobs.push({
        source,
        feedUrl,
        key: cursorKey(source.id, feedUrl),
        intervalMs: TIER_POLL_MS[source.tier],
      });
    }
  }
  return jobs;
}

/**
 * Jitter, so we do not hit every source on the same second after a restart -
 * which is both rude and the fastest way to look like a bot.
 */
export const jitter = (ms: number): number => ms * (0.85 + Math.random() * 0.3);

/**
 * Exponential backoff for a failing feed, capped at an hour. A source that
 * has been down for ten polls should not be retried every two minutes.
 */
export function nextDelay(job: FeedJob, cursor: FeedCursor): number {
  const failures = cursor.consecutive_failures;
  if (failures === 0) return jitter(job.intervalMs);
  return Math.min(jitter(job.intervalMs) * 2 ** Math.min(failures, 5), 60 * 60_000);
}
