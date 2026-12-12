/**
 * The adapter boundary.
 *
 * Backfill and live ingestion differ ONLY in how a URL is discovered.
 * Everything after discovery is the same code path (see pipeline/stages.ts),
 * called once per candidate.
 *
 * This boundary is also the insurance policy on the vendor question. If the
 * discovery API caps free history at 30 days instead of 60, or the key dies
 * mid-demo, you write one new adapter and the store, the schema and both
 * consumer modules are untouched.
 */
import type { Entity } from '../schema.js';

/**
 * A discovery result. Deliberately thin: an adapter finds URLs, it never
 * fetches article bodies. That job belongs to the shared pipeline so that
 * fetching, politeness and extraction behave identically on both paths.
 */
export interface RawItem {
  url: string;
  /** Feed/API title, used only for logging and cheap pre-filters. */
  title: string | null;
  /** What the source claims. The pipeline re-derives this from the page. */
  published_at_hint: string | null;
  /**
   * Which entity's query surfaced this, when discovery was per-creator.
   * null for RSS: feeds are generic, so the creator is decided by the alias
   * match in pipeline stage 07, not at discovery.
   */
  entity_id: string | null;
  /** Which source it came from, when the adapter already knows. */
  source_id: string | null;
  adapter: string;
}

export interface SourceAdapter {
  readonly id: string;

  /**
   * Yield candidates for one entity in one time window.
   *
   * Async iterable rather than an array on purpose: the backfill walks ~1000
   * (entity x window) cells and must be able to checkpoint and stop between
   * any two items without holding the whole run in memory.
   */
  discover(entity: Entity, since: Date, until: Date): AsyncIterable<RawItem>;
}

/* ------------------------------------------------------------------ *
 * Planned implementations
 * ------------------------------------------------------------------ */

/**
 * gnews.ts - HISTORICAL BACKFILL (run once)
 *
 * Slides 7-DAY WINDOWS rather than asking for 60 days at once. Every news
 * API caps results per query, often at 100. A single 60-day request for a
 * busy artist silently truncates and you never learn what you lost. Narrow
 * windows keep each response under the cap, and a window that comes back AT
 * the cap is the signal to split it in half and retry.
 */
export type GNewsAdapter = SourceAdapter;

/**
 * rss.ts - LIVE FEED (runs forever)
 *
 * Polls every enabled source at its tier interval with jitter, sending the
 * stored ETag / If-Modified-Since so an unchanged feed costs a 304 and
 * almost no bandwidth. That is what makes 2-minute polling of 50 sources
 * reasonable rather than abusive.
 *
 * Note it discovers by SOURCE, not by entity: feeds are generic, so most
 * items concern nobody we track and are dropped after the cheap alias match
 * in pipeline stage 07.
 */
export type RssAdapter = SourceAdapter;

/**
 * sitemap.ts - BACKFILL FALLBACK
 *
 * Walks a publisher's news-sitemap.xml and archive pages. This exists for
 * two concrete cases: an API whose free tier will not reach day 59, and
 * Romanian-language tier-1 outlets that international APIs index thinly.
 * Not a backlog item - plan for needing it.
 */
export type SitemapAdapter = SourceAdapter;
