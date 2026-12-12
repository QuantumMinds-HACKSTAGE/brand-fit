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

const robotsCache = new Map<string, string[]>();

/**
 * Deliberately minimal: collects Disallow prefixes that apply to us
 * (our UA or `*`) and prefix-matches the path. It does not implement
 * Allow-precedence or wildcards.
 *
 * The bias is to over-respect: an unparseable or unreachable robots.txt is
 * treated as "no rules", but any matching Disallow prefix blocks the fetch.
 */
async function disallowedPrefixes(origin: string): Promise<string[]> {
  const cached = robotsCache.get(origin);
  if (cached) return cached;

  let rules: string[] = [];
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
        }
      }
    }
  } catch {
    rules = []; // unreachable robots.txt is not a licence, but it is not a block either
  }

  robotsCache.set(origin, rules);
  return rules;
}

export async function isAllowed(url: string): Promise<boolean> {
  const u = new URL(url);
  const rules = await disallowedPrefixes(u.origin);
  const path = u.pathname + u.search;
  return !rules.some((prefix) => prefix === '/' || path.startsWith(prefix));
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

export async function fetchArticle(url: string): Promise<FetchResult> {
  if (!(await isAllowed(url))) throw new RobotsDisallowed(url);

  const host = new URL(url).host;

  return queueFor(host).add(async () => {
    let lastError: unknown;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const res = await fetch(url, {
          headers: {
            'user-agent': USER_AGENT,
            accept: 'text/html,application/xhtml+xml',
            'accept-language': 'ro,en;q=0.8',
          },
          redirect: 'follow',
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });

        if (res.status === 429 || res.status >= 500) {
          const retryAfter = Number(res.headers.get('retry-after'));
          const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
            ? retryAfter * 1000
            : 2 ** attempt * 500;
          if (attempt < MAX_ATTEMPTS) {
            await new Promise((r) => setTimeout(r, waitMs));
            continue;
          }
        }

        if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);

        return { html: await res.text(), status: res.status, finalUrl: res.url || url };
      } catch (error) {
        lastError = error;
        if (attempt < MAX_ATTEMPTS) {
          await new Promise((r) => setTimeout(r, 2 ** attempt * 500));
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }) as Promise<FetchResult>;
}
