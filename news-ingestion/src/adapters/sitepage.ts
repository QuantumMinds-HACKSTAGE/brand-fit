/**
 * Site search pages - the full-text discovery path.
 *
 * A sitemap tells us an article exists; only its slug and title are visible,
 * so a creator named in paragraph nine is invisible to it. The outlet's own
 * search engine has read the bodies. Asking it "?s=codrin+bradea" is the
 * cheapest full-text search there is, and it has no date window: it returns
 * what the outlet ever wrote.
 *
 * The page is HTML meant for people, with no schema. Two ideas make it
 * usable without a parser per site:
 *
 *   1. RESULT = LINKS(query) - LINKS(nonsense). Whatever the page shows for
 *      a query nobody could match is navigation, footer and "most read";
 *      subtracting it leaves the results. The same subtraction proves the
 *      search filters at all: if a real query adds nothing over nonsense,
 *      the site ignored the parameter and we refuse to use it.
 *   2. Pagination is discovered, not configured: the five URL shapes sites
 *      actually use are tried once, and the one that returns new links is
 *      remembered in state/searchpages.json.
 *
 * Everything goes through politeGet, so robots.txt is honoured (several
 * outlets disallow their search to crawlers - that is their call, and such
 * a source simply reports it) and requests to one host stay spaced.
 *
 * A search result is a CANDIDATE. Whether the creator is really in the
 * article, and whether the article is about them, is still decided by the
 * match stage and the relevance gate after the page is fetched.
 */
import { getDomain } from 'tldts';

import { politeGet } from '../pipeline/fetch.js';
import { stateFile } from '../paths.js';
import type { SourceConfig } from '../schema.js';
import { readState, writeState } from '../store.js';

/** A query no outlet has an article for. */
const NONSENSE = 'qzxvkwjplrt';
/** Fewer new links than this over the baseline is "the search ignored us". */
const MIN_RESULT_LINKS = 3;
const TIMEOUT_MS = 25_000;

/** Listing, taxonomy and utility paths - never an article. */
const NOT_AN_ARTICLE =
  /\/(tag|tags|eticheta|etichete|categor[a-z]*|category|author|autor|autori|page|pagina|search|cautare|cauta|feed|wp-|cdn-cgi|login|cont|abonare|newsletter|contact|despre|termeni|politica|gdpr|cookies?|rss|video\/?$|foto\/?$|galerie-foto\/?$)(\/|$)/i;
const ASSET = /\.(jpe?g|png|gif|webp|svg|css|js|ico|pdf|xml|mp4|mp3|woff2?)$/i;

type PagerShape = 'wp' | 'page' | 'paged' | 'p' | 'pagina' | 'none';
type PagerState = Record<string, PagerShape>;

const baselines = new Map<string, Promise<Set<string>>>();
let pagers: PagerState | null = null;

function fill(template: string, query: string): string {
  return template.replace('{{q}}', encodeURIComponent(query).replace(/%20/g, '+'));
}

/** The URL of result page `n` under a given pagination shape. */
function pageUrl(first: string, shape: PagerShape, n: number): string {
  if (n <= 1 || shape === 'none') return first;
  const u = new URL(first);
  if (shape === 'wp') {
    u.pathname = `${u.pathname.replace(/\/$/, '')}/page/${n}/`;
    return u.toString();
  }
  u.searchParams.set(shape, String(n));
  return u.toString();
}

async function linksOn(url: string, source: SourceConfig): Promise<Set<string>> {
  const res = await politeGet(url, { accept: 'text/html,application/xhtml+xml', timeoutMs: TIMEOUT_MS });
  const html = res.body.toString('utf8');
  const own = new Set(source.domains.map((d) => getDomain(d) ?? d));
  const out = new Set<string>();

  for (const match of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"'#]+)["']/gi)) {
    let u: URL;
    try {
      u = new URL(match[1]!.replace(/&amp;/g, '&'), res.finalUrl);
    } catch {
      continue;
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') continue;
    const registrable = getDomain(u.hostname);
    if (!registrable || !own.has(registrable)) continue;
    // An article path is long and specific; "/sport/" and "/" are sections.
    if (u.pathname.length < 16 || ASSET.test(u.pathname) || NOT_AN_ARTICLE.test(u.pathname)) continue;
    // Search-result links sometimes carry the query back as a parameter.
    out.add(u.origin + u.pathname);
  }
  return out;
}

function baselineFor(source: SourceConfig): Promise<Set<string>> {
  let pending = baselines.get(source.id);
  if (!pending) {
    pending = linksOn(fill(source.search_page!, NONSENSE), source);
    baselines.set(source.id, pending);
    // A failed baseline must not poison every later query for this source.
    pending.catch(() => baselines.delete(source.id));
  }
  return pending;
}

export interface SearchPage {
  /** Article URLs on this result page that the baseline does not have. */
  urls: string[];
  /** False when there is no further page to ask for. */
  hasMore: boolean;
}

/**
 * One page of an outlet's search results for `query`.
 *
 * `seen` carries the URLs earlier pages returned, so a pager that loops back
 * to page 1 (many do, past the last page) ends the walk instead of
 * repeating it.
 */
export async function searchPage(
  source: SourceConfig,
  query: string,
  page: number,
  seen: Set<string>,
): Promise<SearchPage> {
  if (!source.search_page) return { urls: [], hasMore: false };
  const first = fill(source.search_page, query);
  const baseline = await baselineFor(source);

  const fresh = (links: Set<string>): string[] =>
    [...links].filter((u) => !baseline.has(u) && !seen.has(u));

  if (page <= 1) {
    const urls = fresh(await linksOn(first, source));
    return { urls, hasMore: urls.length >= MIN_RESULT_LINKS };
  }

  pagers ??= await readState<PagerState>(stateFile.searchPages, {});
  let shape = pagers[source.id];

  if (!shape) {
    // Discover the pager on a query that is known to have results (we are
    // only asked for page 2 when page 1 had some).
    for (const candidate of ['wp', 'page', 'paged', 'p', 'pagina'] as const) {
      try {
        const urls = fresh(await linksOn(pageUrl(first, candidate, page), source));
        if (urls.length >= MIN_RESULT_LINKS) {
          pagers[source.id] = candidate;
          await writeState(stateFile.searchPages, pagers);
          return { urls, hasMore: true };
        }
      } catch {
        /* a 404 on a shape the site does not use is the expected answer */
      }
    }
    // Not remembered as 'none': this query may simply have had one page.
    return { urls: [], hasMore: false };
  }

  if (shape === 'none') return { urls: [], hasMore: false };
  const urls = fresh(await linksOn(pageUrl(first, shape, page), source));
  return { urls, hasMore: urls.length >= MIN_RESULT_LINKS };
}

export interface SearchPageProbe {
  works: boolean;
  results: number;
  detail: string;
}

/** Does this source's search page filter by query? Used by `--probe`. */
export async function probeSearchPage(source: SourceConfig, query: string): Promise<SearchPageProbe> {
  if (!source.search_page) return { works: false, results: 0, detail: 'none configured' };
  try {
    const { urls } = await searchPage(source, query, 1, new Set());
    return {
      works: urls.length >= MIN_RESULT_LINKS,
      results: urls.length,
      detail: urls.length >= MIN_RESULT_LINKS
        ? `${urls.length} result link(s) beyond the nonsense baseline`
        : `only ${urls.length} link(s) beyond the baseline - ignores the query, or renders results in JavaScript`,
    };
  } catch (error) {
    return { works: false, results: 0, detail: error instanceof Error ? error.message.slice(0, 90) : String(error) };
  }
}

/**
 * The search strings worth sending for one creator: each distinct written
 * name, without quotes or "@". A site search ANDs the words, which is what
 * we want; the handle goes too, because outlets do quote it.
 */
export function searchTermsFor(entity: { aliases: string[]; display_name: string }): string[] {
  const key = (t: string): string =>
    t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/\s+/).sort().join(' ');
  const seen = new Set<string>();
  const out: string[] = [];
  for (const alias of [entity.display_name, ...entity.aliases]) {
    const term = alias.replace(/^@/, '').replace(/["']/g, '').trim();
    // "Rareș Lică" and "Lica Rareş" are one search: same words, any order.
    if (term.length < 3 || seen.has(key(term))) continue;
    seen.add(key(term));
    out.push(term);
  }
  return out;
}
