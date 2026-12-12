/**
 * Historical discovery, for the 60-day backfill.
 *
 * Two implementations behind one interface, because the key-free path and
 * the paid path have different reach:
 *
 *   siteSearch   - queries an outlet's OWN search feed. No key, works today,
 *                  but only for sources that expose one (of 22 configured
 *                  sources, exactly one does - see sources.yaml).
 *   newsApi      - GNews / NewsAPI. Needs NEWS_API_KEY, covers every source
 *                  at once, and is the real 60-day path.
 *
 * Both yield RawItem and feed the same pipeline, so adding a key later
 * changes reach and nothing else.
 */
import Parser from 'rss-parser';

import type { Entity, SourceConfig } from '../schema.js';
import type { RawItem } from './types.js';

const USER_AGENT =
  process.env.FETCH_USER_AGENT ??
  'BrandFitBot/0.1 (+https://example.org/brandfit; research prototype)';

const parser = new Parser();

export interface Window {
  since: Date;
  until: Date;
}

/**
 * Seven-day windows, newest first.
 *
 * Never one 60-day query: every search endpoint caps results (often at
 * 100), and a single wide query for a heavily-covered creator silently
 * truncates - you get 100 of 400 articles and no indication which 300 are
 * missing. Narrow windows keep each response under the cap, and a window
 * that comes back AT the cap is the signal to split it.
 */
export function windows(days: number, size = 7, now = new Date()): Window[] {
  const out: Window[] = [];
  for (let offset = 0; offset < days; offset += size) {
    const until = new Date(now.getTime() - offset * 864e5);
    const since = new Date(now.getTime() - Math.min(offset + size, days) * 864e5);
    out.push({ since, until });
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * site search - no API key
 * ------------------------------------------------------------------ */

/**
 * A source's search feed is only usable if it actually FILTERS. A site that
 * ignores `?s=` returns its whole front page, and the backfill would then
 * store unrelated news as if it matched the creator. So we prove filtering
 * before trusting it: a nonsense query must return strictly fewer items
 * than a real one.
 *
 * This is what `npm run backfill -- --probe` reports.
 */
export async function probeSearchFeed(
  source: SourceConfig,
): Promise<{ ok: boolean; detail: string }> {
  if (!source.search_feed) return { ok: false, detail: 'no search_feed configured' };

  const count = async (q: string): Promise<number> => {
    const url = source.search_feed!.replace('{{q}}', encodeURIComponent(q));
    const res = await fetch(url, {
      headers: { 'user-agent': USER_AGENT },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    return (text.match(/<item>/g) ?? []).length;
  };

  try {
    const real = await count('muzica');
    const nonsense = await count('xyzzqq-nonsense-probe');
    if (real === 0) return { ok: false, detail: 'search feed returned 0 items for a real query' };
    if (nonsense >= real) {
      return {
        ok: false,
        detail: `DOES NOT FILTER (real=${real}, nonsense=${nonsense}) - would ingest unrelated news`,
      };
    }
    return { ok: true, detail: `filters correctly (real=${real}, nonsense=${nonsense})` };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Query one source's search feed for one term.
 *
 * Search feeds are not date-filterable, so the window is applied client-side
 * against each item's own pubDate. That means one request per (source, term)
 * rather than per window - the windowing still matters for the API adapter,
 * where the server does the filtering.
 */
export async function siteSearch(
  source: SourceConfig,
  entity: Entity,
  term: string,
  window: Window,
): Promise<RawItem[]> {
  if (!source.search_feed) return [];

  const url = source.search_feed.replace('{{q}}', encodeURIComponent(term));
  const res = await fetch(url, {
    headers: { 'user-agent': USER_AGENT },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${source.id} search`);

  const feed = await parser.parseString(await res.text());
  const items: RawItem[] = [];

  for (const item of feed.items ?? []) {
    const link = item.link?.trim();
    if (!link) continue;

    const dateStr = item.isoDate ?? item.pubDate;
    if (dateStr) {
      const published = new Date(dateStr);
      if (!Number.isNaN(published.getTime())) {
        if (published < window.since || published > window.until) continue;
      }
    }

    items.push({
      url: link,
      title: item.title?.trim() ?? null,
      published_at_hint: dateStr ?? null,
      entity_id: entity.id,
      source_id: source.id,
      adapter: 'site-search',
    });
  }
  return items;
}

/* ------------------------------------------------------------------ *
 * news API - needs a key
 * ------------------------------------------------------------------ */

export interface ApiProvider {
  id: string;
  /** Items returned at or above this count mean the window was truncated. */
  pageCap: number;
  build(term: string, window: Window, key: string): string;
  parse(body: unknown): { url: string; title: string | null; published: string | null }[];
}

/** GNews: `from`/`to` are ISO-8601, and the free tier is capped hard. */
const gnews: ApiProvider = {
  id: 'gnews',
  pageCap: 100,
  build(term, w, key) {
    const p = new URLSearchParams({
      q: term,
      lang: 'ro',
      country: 'ro',
      max: '100',
      from: w.since.toISOString(),
      to: w.until.toISOString(),
      apikey: key,
    });
    return `https://gnews.io/api/v4/search?${p}`;
  },
  parse(body) {
    const articles = (body as { articles?: unknown[] })?.articles ?? [];
    return articles.map((a) => {
      const o = a as { url?: string; title?: string; publishedAt?: string };
      return { url: String(o.url ?? ''), title: o.title ?? null, published: o.publishedAt ?? null };
    }).filter((a) => a.url);
  },
};

/** NewsAPI.org: note the free Developer plan is limited to ~30 days. */
const newsapi: ApiProvider = {
  id: 'newsapi',
  pageCap: 100,
  build(term, w, key) {
    const p = new URLSearchParams({
      q: term,
      language: 'ro',
      pageSize: '100',
      from: w.since.toISOString().slice(0, 10),
      to: w.until.toISOString().slice(0, 10),
      apiKey: key,
    });
    return `https://newsapi.org/v2/everything?${p}`;
  },
  parse(body) {
    const articles = (body as { articles?: unknown[] })?.articles ?? [];
    return articles.map((a) => {
      const o = a as { url?: string; title?: string; publishedAt?: string };
      return { url: String(o.url ?? ''), title: o.title ?? null, published: o.publishedAt ?? null };
    }).filter((a) => a.url);
  },
};

export const PROVIDERS: Record<string, ApiProvider> = { gnews, newsapi };

export interface ApiResult {
  items: RawItem[];
  /** True when the response hit the provider's cap - split the window. */
  truncated: boolean;
}

export async function newsApiSearch(
  provider: ApiProvider,
  key: string,
  entity: Entity,
  term: string,
  window: Window,
): Promise<ApiResult> {
  const res = await fetch(provider.build(term, window, key), {
    headers: { 'user-agent': USER_AGENT },
    signal: AbortSignal.timeout(25_000),
  });

  if (res.status === 429) throw new Error('rate limited (429) - slow down or the quota is spent');
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${provider.id}`);

  const parsed = provider.parse(await res.json());

  return {
    truncated: parsed.length >= provider.pageCap,
    items: parsed.map((a) => ({
      url: a.url,
      title: a.title,
      published_at_hint: a.published,
      entity_id: entity.id,
      source_id: null, // the trust gate resolves this from the domain
      adapter: provider.id,
    })),
  };
}
