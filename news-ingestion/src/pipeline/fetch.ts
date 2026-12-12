/**
 * Stage 04 - fetch.
 *
 * Politeness is a feature here, not a nicety. A crawler that gets the team
 * IP-banned from a tier-1 source on day one is a worse outcome than a slow
 * backfill, and the ban arrives without warning.
 *
 * Budget, all configurable in .env:
 *   - identifying User-Agent with a contact URL
 *   - robots.txt checked and cached per host
 *   - max 2 concurrent requests per domain, >= 250ms apart
 *   - exponential backoff on 429/5xx, honoring Retry-After
 *   - hard timeout so one hung host cannot stall a run
 */
import PQueue from 'p-queue';

import {
  HostUnavailable, NetworkOffline,
  assertHostAvailable, classifyError, classifyStatus, isTransient,
  recordFailure, recordSuccess, wasOffline, whenOnline,
} from './net.js';

const USER_AGENT =
  process.env.FETCH_USER_AGENT ??
  'BrandFitBot/0.1 (+https://example.org/brandfit; research prototype)';
const PER_DOMAIN = Number(process.env.MAX_CONCURRENCY_PER_DOMAIN ?? 2);
const SPACING_MS = Number(process.env.MIN_DOMAIN_SPACING_MS ?? 250);
const TIMEOUT_MS = Number(process.env.FETCH_TIMEOUT_MS ?? 15_000);
const MAX_ATTEMPTS = 3;

/** One queue per host enforces concurrency and spacing at the same time. */
const queues = new Map<string, PQueue>();

function queueFor(host: string): PQueue {
  let q = queues.get(host);
  if (!q) {
    q = new PQueue({ concurrency: PER_DOMAIN, interval: SPACING_MS, intervalCap: PER_DOMAIN });
    queues.set(host, q);
  }
  return q;
}

/* ------------------------------------------------------------------ *
 * robots.txt
 * ------------------------------------------------------------------ */

interface Robots {
  /** Disallow prefixes that apply to us. */
  rules: string[];
  /** `Sitemap:` lines. These are global to the file, not per user-agent. */
  sitemaps: string[];
}

const robotsCache = new Map<string, Robots>();

/**
 * Deliberately minimal: collects Disallow prefixes that apply to us
 * (our UA or `*`) and prefix-matches the path. It does not implement
 * Allow-precedence or wildcards.
 *
 * The bias is to over-respect: an unparseable or unreachable robots.txt is
 * treated as "no rules", but any matching Disallow prefix blocks the fetch.
 */
async function robotsFor(origin: string): Promise<Robots> {
  const cached = robotsCache.get(origin);
  if (cached) return cached;

  let rules: string[] = [];
  const sitemaps: string[] = [];
  try {
    const res = await fetch(`${origin}/robots.txt`, {
      headers: { 'user-agent': USER_AGENT },
      signal: AbortSignal.timeout(8_000),
    });
    if (res.ok) {
      const text = await res.text();
      let applies = false;
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.replace(/#.*$/, '').trim();
        if (!line) continue;
        const [rawKey, ...rest] = line.split(':');
        const key = rawKey?.trim().toLowerCase();
        const value = rest.join(':').trim();
        if (key === 'user-agent') {
          applies = value === '*' || USER_AGENT.toLowerCase().includes(value.toLowerCase());
        } else if (key === 'disallow' && applies && value) {
          rules.push(value);
        } else if (key === 'sitemap' && /^https?:\/\//i.test(value)) {
          sitemaps.push(value);
        }
      }
    }
  } catch (error) {
    // Our connection dropped: do not cache "no rules" for the whole run -
    // that would crawl a site we never checked. Let the caller retry.
    const kind = classifyError(error);
    if (kind === 'network' || kind === 'timeout') throw error;
    rules = []; // unreachable robots.txt is not a licence, but it is not a block either
  }

  const robots = { rules, sitemaps };
  robotsCache.set(origin, robots);
  return robots;
}

/** Sitemaps a publisher declares in robots.txt - the honest place to start. */
export async function robotsSitemaps(origin: string): Promise<string[]> {
  return (await robotsFor(origin)).sitemaps;
}

export async function isAllowed(url: string): Promise<boolean> {
  const u = new URL(url);
  const { rules } = await robotsFor(u.origin);
  const path = u.pathname + u.search;
  return !rules.some((rule) => robotsRuleMatches(rule, path));
}

/**
 * Does a robots.txt Disallow value cover this path?
 *
 * Plain values are prefixes. `*` matches any run of characters and a
 * trailing `$` anchors the end - the two extensions every major crawler
 * honours, and the ones outlets use to fence off their search
 * (`Disallow: /*?s=`). Treating those as literal prefixes made them match
 * nothing, which read as permission.
 */
export function robotsRuleMatches(rule: string, path: string): boolean {
  const value = rule.trim();
  if (value === '') return false;
  if (!value.includes('*') && !value.endsWith('$')) return path.startsWith(value);
  const anchored = value.endsWith('$');
  const body = anchored ? value.slice(0, -1) : value;
  const pattern = body
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${pattern}${anchored ? '$' : ''}`).test(path);
}

/* ------------------------------------------------------------------ *
 * the fetch itself
 * ------------------------------------------------------------------ */

export interface FetchResult {
  html: string;
  status: number;
  finalUrl: string;
}

export class RobotsDisallowed extends Error {
  constructor(url: string) {
    super(`robots.txt disallows ${url}`);
    this.name = 'RobotsDisallowed';
  }
}

export interface RawFetchResult {
  body: Buffer;
  status: number;
  finalUrl: string;
}

/**
 * The one polite GET. Articles and sitemaps both go through here, so a
 * sitemap walk spends from the same per-host budget as article fetches and
 * cannot hammer a publisher just because XML is cheap to parse.
 *
 * Returns bytes, not text: `.xml.gz` sitemaps arrive as application/gzip
 * with no Content-Encoding, so the caller has to see the raw body.
 */
export async function politeGet(
  url: string,
  opts: { accept?: string; timeoutMs?: number } = {},
): Promise<RawFetchResult> {
  const host = new URL(url).host;
  assertHostAvailable(host); // fail fast while a site is cooling down

  return queueFor(host).add(async () => {
    let lastError: unknown;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        await whenOnline(); // during an outage every request waits here
        assertHostAvailable(host);
        if (!(await isAllowed(url))) throw new RobotsDisallowed(url);

        const res = await fetch(url, {
          headers: {
            'user-agent': USER_AGENT,
            accept: opts.accept ?? 'text/html,application/xhtml+xml',
            'accept-language': 'ro,en;q=0.8',
          },
          redirect: 'follow',
          signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS),
        });

        if (res.status === 429 || res.status >= 500) {
          recordFailure(host, classifyStatus(res.status)!, `HTTP ${res.status}`);
          const retryAfter = Number(res.headers.get('retry-after'));
          const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, 30_000)
            : 2 ** attempt * 500;
          if (attempt < MAX_ATTEMPTS) {
            await new Promise((r) => setTimeout(r, waitMs));
            continue;
          }
        }

        if (!res.ok) {
          const kind = classifyStatus(res.status);
          if (kind && kind !== 'server' && kind !== 'rate_limited') recordFailure(host, kind, `HTTP ${res.status}`);
          throw new Error(`HTTP ${res.status} for ${url}`);
        }

        recordSuccess(host);
        return {
          body: Buffer.from(await res.arrayBuffer()),
          status: res.status,
          finalUrl: res.url || url,
        };
      } catch (error) {
        lastError = error;
        if (error instanceof RobotsDisallowed || error instanceof HostUnavailable
          || error instanceof NetworkOffline) throw error;
        const kind = classifyError(error);
        // A 4xx (or a host already cooling down) will not get better on retry.
        if (!isTransient(kind)) break;
        if (kind === 'network' || kind === 'timeout') {
          // Is it the site or us? If it was us, this attempt does not count
          // and the host is not blamed - the request simply runs again.
          if (await wasOffline()) { attempt--; continue; }
          recordFailure(host, kind, error instanceof Error ? error.message : String(error));
        }
        if (attempt < MAX_ATTEMPTS) {
          await new Promise((r) => setTimeout(r, 2 ** attempt * 500));
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }) as Promise<RawFetchResult>;
}

export async function fetchArticle(url: string): Promise<FetchResult> {
  const res = await politeGet(url);
  return { html: res.body.toString('utf8'), status: res.status, finalUrl: res.finalUrl };
}
