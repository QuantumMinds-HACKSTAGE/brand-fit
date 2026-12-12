/**
 * Stage 01 - canonicalize.
 *
 * Split in two on purpose:
 *
 *   normalizeUrl()      pure, no network. Strips tracking params and
 *                       normalizes shape. Gives a PROVISIONAL id so stage
 *                       03 can skip a known URL without spending a request.
 *
 *   resolveCanonical()  runs after the fetch, using rel=canonical / og:url
 *                       from the page itself. May change the id.
 *
 * Doing it this way means the cheap duplicate check happens before the
 * network, and the authoritative one happens when we actually have the page.
 * Getting this stage wrong is the root cause of most duplicate rows - the
 * same story arrives with three different query strings from three paths.
 */
import { createHash } from 'node:crypto';

/** Params that identify a campaign, not a document. */
const TRACKING_PARAMS = [
  /^utm_/i, /^fbclid$/i, /^gclid$/i, /^dclid$/i, /^msclkid$/i, /^twclid$/i,
  /^igshid$/i, /^mc_(cid|eid)$/i, /^_ga$/i, /^ref$/i, /^ref_src$/i,
  /^source$/i, /^spm$/i, /^at_(medium|campaign)$/i, /^cmpid$/i, /^ncid$/i,
  /^sh$/i, /^__twitter_impression$/i,
];

const isTracking = (key: string): boolean => TRACKING_PARAMS.some((re) => re.test(key));

export const idFor = (canonicalUrl: string): string =>
  createHash('sha256').update(canonicalUrl).digest('hex');

export function normalizeUrl(input: string): { url: string; id: string } {
  const u = new URL(input.trim());

  // http -> https: publishers redirect anyway, and treating the two as
  // different URLs duplicates every article on a mixed-protocol source.
  if (u.protocol === 'http:') u.protocol = 'https:';

  u.hostname = u.hostname.toLowerCase().replace(/^www\./, '');
  u.hash = '';
  u.username = '';
  u.password = '';

  for (const key of [...u.searchParams.keys()]) {
    if (isTracking(key)) u.searchParams.delete(key);
  }
  u.searchParams.sort(); // param order must not create a second identity

  // Trailing slash: keep it off, except on a bare origin.
  if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
    u.pathname = u.pathname.replace(/\/+$/, '');
  }

  const url = u.toString();
  return { url, id: idFor(url) };
}

/**
 * The publisher's own opinion of the URL, which beats ours.
 * Only accepted when it points at the same registrable host - otherwise a
 * syndication partner's rel=canonical would silently reattribute the article.
 */
export function resolveCanonical(
  html: string,
  fetchedUrl: string,
): { url: string; id: string; changed: boolean } {
  const patterns = [
    /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i,
    /<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i,
    /<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)["']/i,
  ];

  const fallback = normalizeUrl(fetchedUrl);

  for (const re of patterns) {
    const match = re.exec(html);
    if (!match?.[1]) continue;
    try {
      const candidate = new URL(match[1], fetchedUrl);
      if (candidate.hostname.replace(/^www\./, '') !== new URL(fetchedUrl).hostname.replace(/^www\./, '')) {
        continue; // cross-host canonical: ignore, do not reattribute
      }
      const normalized = normalizeUrl(candidate.toString());
      return { ...normalized, changed: normalized.url !== fallback.url };
    } catch {
      continue;
    }
  }
  return { ...fallback, changed: false };
}
