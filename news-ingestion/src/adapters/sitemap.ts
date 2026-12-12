/**
 * Sitemap discovery - the key-free historical backfill.
 *
 * A publisher's sitemap is its own complete, dated list of what it has
 * published. Walking it reaches back 60 days (or 20 years) with no API key,
 * no quota and no result cap, which is why this - not a paid news API - is
 * the primary historical path.
 *
 * The obvious way to use one is wrong, though. A busy outlet lists 300-400
 * articles a day; fetching all ~20,000 from a 60-day window to see which
 * mention a creator would hammer the publisher and take hours. So the walk
 * is split in two:
 *
 *   1. WALK   list every article URL in the window. Only sitemap XML is
 *             fetched - a few dozen requests per source - and the result is
 *             cached on disk as the "URL index".
 *   2. MATCH  keep the URLs whose slug or news title names a tracked
 *             creator. Only those are handed to the pipeline to be fetched.
 *
 * Step 2 is a deliberate trade. A creator named only deep in a body, never
 * in the slug or title, is not found this way. That is exactly the "passing
 * mention" the relevance gate would label as not-their-story anyway, so the
 * cheap filter and the expensive gate agree on what matters. The site-search
 * and API adapters remain as the complement for full-text reach.
 *
 * Sitemap shapes seen in the wild, all handled below (measured on the
 * configured sources, 2026-12-12):
 *
 *   month-named     sitemap-articles-2026-11.xml            digi24, libertatea, viva
 *   day-query       sitemap.xml?yyyy=2026&mm=12&dd=11       hotnews (8,324 children)
 *   quarter-named   sitemap-posts-2026-Q4.xml               playtech
 *   numbered        posts-17.xml + <lastmod>                g4media, mediafax, cancan, gandul
 *   news sitemap    <news:publication_date>, ~2 days deep   almost everyone
 *   undated, huge   7,121 category children, no dates       adevarul (only its news sitemap is usable)
 */
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { getDomain } from 'tldts';

import type { Entity, SourceConfig } from '../schema.js';
import { politeGet, robotsSitemaps } from '../pipeline/fetch.js';
import { readCache, readState, writeCache, writeState } from '../store.js';
import { stateFile, urlIndexPath } from '../paths.js';
import type { Window } from './search.js';

/* ------------------------------------------------------------------ *
 * types
 * ------------------------------------------------------------------ */

export interface SitemapEntry {
  url: string;
  /** Best available date: news:publication_date, else lastmod, else from the URL. */
  date: string | null;
  /** news:title when the sitemap carries one. */
  title: string | null;
}

export interface WalkReport {
  source_id: string;
  roots: string[];
  sitemaps_fetched: number;
  children_skipped_old: number;
  children_skipped_kind: number;
  children_skipped_undated: number;
  /** True when the per-source sitemap budget ran out before the walk finished. */
  hit_cap: boolean;
  urls_seen: number;
  urls_in_window: number;
  errors: string[];
}

/* ------------------------------------------------------------------ *
 * budgets
 * ------------------------------------------------------------------ */

/** Hard ceiling on sitemap files fetched per source per walk. */
const MAX_SITEMAPS_PER_SOURCE = 160;
const MAX_DEPTH = 3;
/**
 * An index whose children carry neither a date in the name nor a lastmod
 * gives no way to pick the recent ones. Take the first few (small sites keep
 * everything in one or two files) and skip the rest rather than crawl an
 * archive blind.
 */
const UNDATED_CHILD_CAP = 2;
const SITEMAP_TIMEOUT_MS = 30_000;

/** Sitemaps that list things other than articles. */
const NON_ARTICLE =
  /(author|categor|section|tag|video|image|page|user|taxonom|location|event|eveniment|label|product|galer|actor|people|person|topic|album|fotograf|\bloc-)/i;

export const CONVENTIONAL_PATHS = [
  '/sitemap.xml',
  '/sitemap_index.xml',
  '/news-sitemap.xml',
  '/sitemap-news.xml',
];

/* ------------------------------------------------------------------ *
 * xml - small and regex-based on purpose
 * ------------------------------------------------------------------ */

/**
 * Sitemaps are flat, machine-generated and use four tags. A real XML parser
 * would be a dependency bought for nothing; the two things that do bite -
 * entity-escaped URLs (`&amp;` in hotnews's day links) and CDATA - are
 * handled here.
 */
function decodeXml(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, code: string) => String.fromCodePoint(Number(code)))
    .trim();
}

function tagText(block: string, tag: string): string | null {
  const match = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(block);
  if (!match?.[1]) return null;
  const value = decodeXml(match[1]);
  return value.length > 0 ? value : null;
}

const blocks = (xml: string, tag: string): string[] =>
  [...xml.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'gi'))].map(
    (m) => m[1] ?? '',
  );

function toIso(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

async function fetchXml(url: string): Promise<string> {
  const res = await politeGet(url, {
    accept: 'application/xml,text/xml,*/*;q=0.5',
    timeoutMs: SITEMAP_TIMEOUT_MS,
  });
  // `.xml.gz` is served as a gzip FILE (no Content-Encoding), so fetch does
  // not unpack it for us. Sniff the magic bytes instead of trusting the name.
  const body = res.body[0] === 0x1f && res.body[1] === 0x8b ? gunzipSync(res.body) : res.body;
  return body.toString('utf8');
}

/* ------------------------------------------------------------------ *
 * dates hidden in sitemap urls
 * ------------------------------------------------------------------ */

interface Span {
  start: Date;
  end: Date;
}

const utc = (y: number, m: number, d: number): Date => new Date(Date.UTC(y, m, d));

/**
 * The period a child sitemap covers, read from its own URL.
 *
 * This is what makes a 20-year archive cheap to walk: of hotnews's 8,324
 * daily sitemaps, exactly the 61 inside the window are fetched and the other
 * 8,263 are skipped without a request.
 */
export function spanFromUrl(url: string): Span | null {
  // ?yyyy=2026&mm=12&dd=11   (dd optional)
  const query = /yyyy=((?:19|20)\d{2})&mm=(\d{1,2})(?:&dd=(\d{1,2}))?/i.exec(url);
  if (query) {
    const y = Number(query[1]);
    const m = Number(query[2]) - 1;
    if (query[3]) {
      const d = Number(query[3]);
      return { start: utc(y, m, d), end: utc(y, m, d + 1) };
    }
    return { start: utc(y, m, 1), end: utc(y, m + 1, 1) };
  }

  const tail = url.replace(/^https?:\/\/[^/]+/, '');

  // 2026-11-05, 2026/11/05, 2026_11_05
  const day = /((?:19|20)\d{2})[-_/](\d{2})[-_/](\d{2})(?!\d)/.exec(tail);
  if (day) {
    const y = Number(day[1]);
    const m = Number(day[2]) - 1;
    const d = Number(day[3]);
    if (m <= 11 && d >= 1 && d <= 31) return { start: utc(y, m, d), end: utc(y, m, d + 1) };
  }

  // 2026-Q4
  const quarter = /((?:19|20)\d{2})[-_]?Q([1-4])(?!\d)/i.exec(tail);
  if (quarter) {
    const y = Number(quarter[1]);
    const q = Number(quarter[2]) - 1;
    return { start: utc(y, q * 3, 1), end: utc(y, q * 3 + 3, 1) };
  }

  // 2026-11, 2026/11, 2026_11
  const month = /((?:19|20)\d{2})[-_/](\d{2})(?!\d)/.exec(tail);
  if (month) {
    const y = Number(month[1]);
    const m = Number(month[2]) - 1;
    if (m <= 11) return { start: utc(y, m, 1), end: utc(y, m + 1, 1) };
  }

  return null;
}

const overlaps = (span: Span, window: Window): boolean =>
  span.end.getTime() > window.since.getTime() && span.start.getTime() <= window.until.getTime();

/* ------------------------------------------------------------------ *
 * discovery of sitemap roots
 * ------------------------------------------------------------------ */

function ownDomains(source: SourceConfig): Set<string> {
  return new Set(source.domains.map((d) => getDomain(d) ?? d));
}

function belongsTo(url: string, own: Set<string>): boolean {
  try {
    const registrable = getDomain(new URL(url).hostname);
    return registrable !== null && own.has(registrable);
  } catch {
    return false;
  }
}

/** Places a source's robots.txt might live, most specific first. */
function candidateOrigins(source: SourceConfig): string[] {
  const origins: string[] = [];
  const add = (origin: string): void => {
    if (!origins.includes(origin)) origins.push(origin);
  };
  for (const feed of [...source.rss, ...(source.sitemap ? [source.sitemap] : [])]) {
    try {
      const u = new URL(feed);
      // Feed CDNs (feeds.bbci.co.uk) are not where the site's robots.txt is.
      if (!/^feeds?\./i.test(u.hostname)) add(u.origin);
    } catch {
      /* a malformed feed url is the validator's problem, not ours */
    }
  }
  for (const domain of source.domains) {
    add(`https://www.${domain}`);
    add(`https://${domain}`);
  }
  return origins;
}

const isArticleSitemap = (url: string): boolean => {
  try {
    const u = new URL(url);
    const name = (u.pathname.split('/').filter(Boolean).pop() ?? '') + u.search;
    return !NON_ARTICLE.test(name);
  } catch {
    return false;
  }
};

/**
 * Where to start: what the publisher declares in robots.txt, plus anything
 * configured by hand. Conventional paths are a last resort for sites that
 * declare nothing.
 */
export async function discoverRoots(source: SourceConfig): Promise<string[]> {
  const own = ownDomains(source);
  const roots = new Set<string>();
  if (source.sitemap) roots.add(source.sitemap);

  const origins = candidateOrigins(source);
  for (const origin of origins) {
    const declared = (await robotsSitemaps(origin)).filter((u) => belongsTo(u, own));
    for (const url of declared) roots.add(url);
    if (declared.length > 0) break;
  }

  if (roots.size === 0 && origins[0]) {
    for (const path of CONVENTIONAL_PATHS) roots.add(`${origins[0]}${path}`);
  }

  return [...roots].filter(isArticleSitemap);
}

/* ------------------------------------------------------------------ *
 * the walk
 * ------------------------------------------------------------------ */

export async function walkSource(
  source: SourceConfig,
  window: Window,
  onProgress?: (line: string) => void,
): Promise<{ entries: SitemapEntry[]; report: WalkReport }> {
  const own = ownDomains(source);
  const report: WalkReport = {
    source_id: source.id,
    roots: [],
    sitemaps_fetched: 0,
    children_skipped_old: 0,
    children_skipped_kind: 0,
    children_skipped_undated: 0,
    hit_cap: false,
    urls_seen: 0,
    urls_in_window: 0,
    errors: [],
  };

  const entries = new Map<string, SitemapEntry>();
  const visited = new Set<string>();
  let frontier: { url: string; depth: number }[] = [];

  try {
    report.roots = await discoverRoots(source);
  } catch (error) {
    report.errors.push(`roots: ${error instanceof Error ? error.message : String(error)}`);
  }
  for (const url of report.roots) frontier.push({ url, depth: 0 });

  const sinceMs = window.since.getTime();
  // A day of slack: publishers stamp in local time and we compare in UTC.
  const untilMs = window.until.getTime() + 864e5;

  const visit = async (item: { url: string; depth: number }): Promise<{ url: string; depth: number }[]> => {
    let xml: string;
    try {
      xml = await fetchXml(item.url);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Conventional-path guesses are expected to 404; do not report those.
      if (!(item.depth === 0 && /HTTP 404/.test(message))) {
        report.errors.push(`${item.url.replace(/^https?:\/\//, '').slice(0, 70)}: ${message.slice(0, 60)}`);
      }
      return [];
    }
    report.sitemaps_fetched++;

    const next: { url: string; depth: number }[] = [];

    // ---- a sitemap index: choose which children are worth a request ----
    const children = blocks(xml, 'sitemap');
    if (children.length > 0) {
      let undatedTaken = 0;
      for (const child of children) {
        const loc = tagText(child, 'loc');
        if (!loc || !belongsTo(loc, own)) continue;
        if (!isArticleSitemap(loc)) { report.children_skipped_kind++; continue; }
        if (item.depth + 1 > MAX_DEPTH) continue;

        const span = spanFromUrl(loc);
        const lastmod = toIso(tagText(child, 'lastmod'));

        if (span) {
          // The name says which period it covers - the most reliable signal.
          if (!overlaps(span, window)) { report.children_skipped_old++; continue; }
        } else if (lastmod) {
          // Numbered archives: a file untouched since before the window
          // cannot contain an article published inside it.
          if (new Date(lastmod).getTime() < sinceMs) { report.children_skipped_old++; continue; }
        } else {
          if (undatedTaken >= UNDATED_CHILD_CAP) { report.children_skipped_undated++; continue; }
          undatedTaken++;
        }
        next.push({ url: loc, depth: item.depth + 1 });
      }
      return next;
    }

    // ---- a urlset: the article list itself ----
    for (const block of blocks(xml, 'url')) {
      const loc = tagText(block, 'loc');
      if (!loc || !belongsTo(loc, own)) continue;
      report.urls_seen++;

      const date =
        toIso(tagText(block, 'news:publication_date')) ??
        toIso(tagText(block, 'lastmod')) ??
        (() => {
          const span = spanFromUrl(loc);
          // Only trust a full day in an article url; a bare /2026/11/ is
          // too often a category path.
          return span && span.end.getTime() - span.start.getTime() <= 864e5
            ? span.start.toISOString()
            : null;
        })();

      if (date) {
        const ms = new Date(date).getTime();
        if (ms < sinceMs || ms > untilMs) continue;
      }
      if (!entries.has(loc)) {
        entries.set(loc, { url: loc, date, title: tagText(block, 'news:title') });
      }
    }
    return next;
  };

  while (frontier.length > 0) {
    const budget = MAX_SITEMAPS_PER_SOURCE - visited.size;
    if (budget <= 0) { report.hit_cap = true; break; }

    // Small batches: the per-host queue in fetch.ts still enforces the real
    // politeness budget; this only stops us holding one request at a time.
    const batch: { url: string; depth: number }[] = [];
    while (frontier.length > 0 && batch.length < Math.min(4, budget)) {
      const item = frontier.shift()!;
      if (visited.has(item.url)) continue;
      visited.add(item.url);
      batch.push(item);
    }
    const discovered = await Promise.all(batch.map(visit));
    frontier = frontier.concat(discovered.flat());
    onProgress?.(
      `${source.id}: ${report.sitemaps_fetched} sitemap(s), ${entries.size} url(s) in window`,
    );
  }

  report.urls_in_window = entries.size;
  return { entries: [...entries.values()], report };
}

/* ------------------------------------------------------------------ *
 * the URL index - walk once, match many
 * ------------------------------------------------------------------ */

interface IndexState {
  walked_at: string;
  days: number;
  entries: number;
  report: WalkReport;
}
type SitemapState = Record<string, IndexState>;

const DEFAULT_MAX_AGE_MS = 6 * 60 * 60 * 1000;

/**
 * Sources are walked concurrently and each one finishes with a
 * read-modify-write of the shared state file. Unserialized, two finishing
 * together both read the old file and the second write erases the first
 * source's entry. This chain makes the updates take turns.
 */
let stateTurn: Promise<void> = Promise.resolve();

function updateSitemapState(apply: (state: SitemapState) => void): Promise<void> {
  const run = stateTurn.then(async () => {
    const state = await readState<SitemapState>(stateFile.sitemaps, {});
    apply(state);
    await writeState(stateFile.sitemaps, state);
  });
  // Keep the chain alive even if one update fails.
  stateTurn = run.catch(() => undefined);
  return run;
}

/**
 * The article URLs one source published in the window - from the on-disk
 * cache when it is fresh and deep enough, from a new walk otherwise.
 *
 * This is why adding a creator in the UI answers in seconds: the walk that
 * listed 60 days of URLs already happened, and a new name is just another
 * filter over the same list.
 */
export async function urlIndexFor(
  source: SourceConfig,
  days: number,
  opts: { refresh?: boolean; maxAgeMs?: number; onProgress?: (line: string) => void } = {},
): Promise<{ entries: SitemapEntry[]; report: WalkReport; fromCache: boolean; walkedAt: string }> {
  const state = await readState<SitemapState>(stateFile.sitemaps, {});
  const known = state[source.id];

  if (!opts.refresh && known && known.days >= days) {
    const age = Date.now() - new Date(known.walked_at).getTime();
    if (age <= (opts.maxAgeMs ?? DEFAULT_MAX_AGE_MS)) {
      const cached = await readCache(urlIndexPath(source.id));
      if (cached !== null) {
        const entries = cached
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line) as SitemapEntry);
        return { entries, report: known.report, fromCache: true, walkedAt: known.walked_at };
      }
    }
  }

  const window: Window = { since: new Date(Date.now() - days * 864e5), until: new Date() };
  const { entries, report } = await walkSource(source, window, opts.onProgress);
  const walkedAt = new Date().toISOString();

  await writeCache(
    urlIndexPath(source.id),
    entries.map((e) => JSON.stringify(e)).join('\n') + (entries.length ? '\n' : ''),
  );
  await updateSitemapState((state) => {
    state[source.id] = { walked_at: walkedAt, days, entries: entries.length, report };
  });

  return { entries, report, fromCache: false, walkedAt };
}

export async function urlIndexSummary(): Promise<{ sources: number; urls: number }> {
  const state = await readState<SitemapState>(stateFile.sitemaps, {});
  const values = Object.values(state);
  return { sources: values.filter((v) => v.entries > 0).length, urls: values.reduce((n, v) => n + v.entries, 0) };
}

/* ------------------------------------------------------------------ *
 * the cheap match - slug and title, never a fetch
 * ------------------------------------------------------------------ */

/** Diacritic-folded, lowercase, every non-alphanumeric run collapsed to `-`. */
export function slugify(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export interface Needle {
  entity_id: string;
  needle: string;
}

/** Shorter than this and a slug token is noise, not a name. */
const MIN_NEEDLE = 4;

/**
 * Every alias in slug form. "Andrei Șelaru" becomes `andrei-selaru`, which
 * is exactly how a Romanian newsroom CMS writes him into a URL, and
 * "rares.lica" becomes `rares-lica`, so a handle shaped like a name finds
 * the name too.
 */
export function needlesFor(entities: Iterable<Entity>): Needle[] {
  const out: Needle[] = [];
  for (const entity of entities) {
    const seen = new Set<string>();
    for (const alias of [entity.display_name, ...entity.aliases]) {
      const needle = slugify(alias);
      if (needle.length < MIN_NEEDLE || /^\d+$/.test(needle) || seen.has(needle)) continue;
      seen.add(needle);
      out.push({ entity_id: entity.id, needle });
    }
  }
  return out;
}

/** Stable fingerprint of a needle set, so a changed roster re-runs the match. */
export function needleHash(needles: Needle[]): string {
  const canonical = needles.map((n) => `${n.entity_id}=${n.needle}`).sort().join('|');
  return createHash('sha1').update(canonical).digest('hex').slice(0, 10);
}

/**
 * Which tracked creators a sitemap entry names, judged from the URL slug
 * and the news title alone. Whole tokens only: `selly` matches
 * `/selly-a-anuntat-...` and never `/miselly-...`.
 */
export function matchEntry(entry: SitemapEntry, needles: Needle[]): string[] {
  let path = entry.url;
  try {
    path = decodeURIComponent(new URL(entry.url).pathname);
  } catch {
    /* fall back to the raw string */
  }
  const hay = `-${slugify(path)}-${entry.title ? `-${slugify(entry.title)}-` : ''}`;

  const hits = new Set<string>();
  for (const { entity_id, needle } of needles) {
    if (hay.includes(`-${needle}-`)) hits.add(entity_id);
  }
  return [...hits];
}
