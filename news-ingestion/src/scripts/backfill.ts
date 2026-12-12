/**
 * `npm run backfill -- --days 60`
 *
 * The historical sweep. Resumable and idempotent: a crash costs only the
 * cell in flight, and a re-run spends requests just on cells that never
 * checkpointed.
 *
 * Four discovery paths. None needs a key:
 *
 *   1. SITEMAPS      every source's own dated article list for the window.
 *                    Matched on URL slug and news title, so only articles
 *                    that name a creator are fetched. adapters/sitemap.ts.
 *   2. SEARCH PAGES  each outlet's own search engine, asked for every
 *                    creator by name. Full-text - it finds a creator named
 *                    only in a body - and undated, so it reaches back past
 *                    the window: everything the outlet ever wrote about
 *                    them. Paged for as long as the pages keep producing
 *                    articles that really mention the creator.
 *                    adapters/sitepage.ts.
 *   3. SEARCH FEEDS  the few outlets with an RSS search that filters.
 *   4. NEWS API      only when NEWS_API_KEY is set. Optional.
 *
 * Flags:
 *   --days <n>       how far back to go (default 60)
 *   --entity <id>    one creator only
 *   --source <id>    one source only (sitemap path)
 *   --refresh        re-walk sitemaps even if the cached URL index is fresh
 *   --no-sitemaps    skip path 1
 *   --no-pages       skip path 2
 *   --pages <n>      most result pages to read per creator and outlet
 *                    (default 12; the walk stops earlier on its own)
 *   --no-search      skip path 3
 *   --probe          report what each source exposes (sitemap roots, search
 *                    feeds that actually filter), then exit
 *   --reset          forget checkpoints and start the sweep over
 *   --skip-media     do not download images
 *   --dry-run        discover and report per creator, ingest nothing
 */
import PQueue from 'p-queue';

import { loadConfig } from '../config.js';
import { SeenIndex } from '../index/seen.js';
import { ingestOne, type Stage } from '../pipeline/ingest.js';
import { initStore, readState, writeState } from '../store.js';
import { stateFile } from '../paths.js';
import {
  PROVIDERS,
  newsApiSearch,
  probeSearchFeed,
  siteSearch,
  windows,
  type Window,
} from '../adapters/search.js';
import {
  CONVENTIONAL_PATHS,
  discoverRoots,
  matchEntry,
  needleHash,
  needlesFor,
  urlIndexFor,
} from '../adapters/sitemap.js';
import type { RawItem } from '../adapters/types.js';
import { probeSearchPage, searchPage, searchTermsFor } from '../adapters/sitepage.js';
import {
  HostUnavailable, NetworkOffline, classifyError, hostReport, wasOffline, whenOnline,
  survivePeerDisconnects,
} from '../pipeline/net.js';
import type { SourceConfig } from '../schema.js';
import { buildSignals } from '../signals/build.js';

const args = process.argv.slice(2);
const flag = (name: string): string | null => {
  const i = args.indexOf(name);
  return i === -1 ? null : args[i + 1] ?? null;
};
const days = Number(flag('--days') ?? 60);
const entityFilter = flag('--entity');
const probeOnly = args.includes('--probe');
const reset = args.includes('--reset');
const skipMedia = args.includes('--skip-media');
const dryRun = args.includes('--dry-run');
const sourceFilter = flag('--source');
const refresh = args.includes('--refresh');
const noSitemaps = args.includes('--no-sitemaps');
const noSearch = args.includes('--no-search');
const noPages = args.includes('--no-pages');
const maxPages = Number(flag('--pages') ?? 12);

// Global ceiling across hosts. The per-host limit (2 at a time, 250ms apart)
// lives in pipeline/fetch.ts and is what actually protects a publisher.
const CONCURRENCY = Number(process.env.INGEST_CONCURRENCY ?? 6);
/** Sources whose sitemaps are walked at the same time. Different hosts. */
const SOURCE_CONCURRENCY = Number(process.env.SITEMAP_SOURCE_CONCURRENCY ?? 4);

// Safety net: a stray rejection must not end a two-hour run. Log it; the
// cell it belonged to is not checkpointed, so the next run retries it.
process.on('unhandledRejection', (error) => {
  console.log(`unhandled: ${error instanceof Error ? error.message : String(error)}`.slice(0, 160));
});
survivePeerDisconnects();

await initStore();
const config = await loadConfig();

/* ------------------------------------------------------------------ *
 * --probe : prove search feeds filter before trusting them
 * ------------------------------------------------------------------ */

if (probeOnly) {
  console.log(`\nsitemaps - what each of ${config.sources.length} source(s) declares\n`);
  let withRoots = 0;
  for (const source of config.sources) {
    try {
      const roots = await discoverRoots(source);
      const paths = roots.map((r) => r.replace(/^https?:\/\/[^/]+/, ''));
      // Nothing declared in robots.txt means these are only the usual
      // guesses. Say so - a guess is not evidence the sitemap exists.
      const guessed = paths.length > 0 && paths.every((p) => CONVENTIONAL_PATHS.includes(p));
      if (roots.length > 0 && !guessed) withRoots++;
      console.log(
        `  ${guessed ? '??  ' : roots.length > 0 ? 'OK  ' : '--  '} ${source.id.padEnd(16)} ` +
        (guessed
          ? 'declares none; will try the conventional paths'
          : `${roots.length} declared: ${paths.join('  ').slice(0, 88)}`),
      );
    } catch (error) {
      console.log(`  FAIL ${source.id.padEnd(16)} ${error instanceof Error ? error.message.slice(0, 70) : String(error)}`);
    }
  }
  console.log(`\n${withRoots} of ${config.sources.length} declare sitemaps in robots.txt`);

  const withSearch = config.sources.filter((s) => s.search_feed);
  console.log(`\nsearch feeds - ${withSearch.length} configured\n`);
  let usable = 0;
  for (const source of withSearch) {
    const r = await probeSearchFeed(source);
    if (r.ok) usable++;
    console.log(`  ${r.ok ? 'OK  ' : 'FAIL'} ${source.id.padEnd(16)} ${r.detail}`);
  }
  console.log(`\n${usable} of ${withSearch.length} search feed(s) actually filter`);

  const withPage = config.sources.filter((s) => s.search_page);
  const probeName = config.entities[0]?.display_name ?? 'Selly';
  console.log(`\nsearch pages - ${withPage.length} configured, asked for "${probeName}"\n`);
  const pageResults = await Promise.all(
    withPage.map(async (source) => ({ source, r: await probeSearchPage(source, probeName) })),
  );
  for (const { source, r } of pageResults) {
    console.log(`  ${r.works ? 'OK  ' : 'FAIL'} ${source.id.padEnd(16)} ${r.detail}`);
  }
  console.log(`\n${pageResults.filter((x) => x.r.works).length} of ${withPage.length} search page(s) actually filter\n`);
  process.exit(0);
}

/* ------------------------------------------------------------------ *
 * plan
 * ------------------------------------------------------------------ */

const entities = entityFilter
  ? config.entities.filter((e) => e.id === entityFilter)
  : config.entities;

if (entities.length === 0) {
  console.error(entityFilter ? `no entity "${entityFilter}"` : 'no entities configured');
  process.exit(2);
}

const apiKey = process.env.NEWS_API_KEY?.trim() || null;
const provider = PROVIDERS[process.env.NEWS_API_PROVIDER ?? 'gnews'] ?? PROVIDERS.gnews!;
const searchSources = config.sources.filter((s) => s.search_feed);
const pageSources = config.sources.filter(
  (s) => s.search_page && (!flag('--source') || s.id === flag('--source')),
);

const win = windows(days);
const runId = `backfill-${new Date().toISOString().replace(/[:.]/g, '-')}`;

type Checkpoints = Record<string, { done: true; found: number; at: string }>;
const checkpoints = reset ? {} : await readState<Checkpoints>(stateFile.backfill, {});

const index = new SeenIndex();
const queue = new PQueue({ concurrency: CONCURRENCY });

const tally = {
  cells: 0, skipped: 0, discovered: 0, cellErrors: 0, truncated: 0,
  stored: 0, duplicate: 0, noMatch: 0, quarantined: 0, failed: 0,
};

const sitemapSources = (sourceFilter
  ? config.sources.filter((s) => s.id === sourceFilter)
  : config.sources);
if (sourceFilter && sitemapSources.length === 0) {
  console.error(`no source "${sourceFilter}"`);
  process.exit(2);
}

console.log(`\n${runId}`);
console.log(`${entities.length} creator(s) x ${days} days`);
console.log(
  'discovery: ' +
  [
    noSitemaps ? null : `sitemaps of ${sitemapSources.length} source(s)`,
    noPages ? null : `${pageSources.length} search page(s)`,
    noSearch ? null : `${searchSources.length} search feed(s)`,
    apiKey ? `${provider.id} API` : null,
  ].filter(Boolean).join(' + '),
);
if (dryRun) console.log('DRY RUN - nothing will be ingested');
console.log();

const ts = () => new Date().toISOString().slice(11, 19);

/** Per-creator tally of slug/title candidates, for the closing table. */
const candidatesByEntity = new Map<string, number>();

/** What became of one candidate, as far as the caller needs to know. */
interface Fate {
  /** Creators the stored article mentions; empty unless it was stored. */
  entityIds: string[];
  kind: 'stored' | 'duplicate' | 'no_entity_match' | 'quarantined' | 'failed' | 'repeat';
  /** Failed for a reason that may pass (network, timeout, 5xx, site cooling down). */
  transient?: boolean;
}

/**
 * URLs already handed to the pipeline in this run. Four discovery paths
 * and several names per creator find the same article again and again; a
 * rejected one is not in the seen-index, so without this it is re-fetched
 * every time it is rediscovered.
 */
const tried = new Set<string>();

function enqueue(items: RawItem[]): Promise<Fate>[] {
  if (dryRun) return [];
  return items.map((item) => {
    if (tried.has(item.url)) return Promise.resolve<Fate>({ entityIds: [], kind: 'repeat' });
    tried.add(item.url);
    return queue.add(async (): Promise<Fate> => {
      const onStage = (_s: Stage, _d: string) => undefined;
      const outcome = await ingestOne(item.url, {
        runId, config, index, skipMedia, onStage,
      });
      switch (outcome.kind) {
        case 'stored': {
          tally.stored++;
          const a = outcome.article;
          console.log(
            `${ts()}   + ${a.entity_ids.join(',')} [${a.source.id} t${a.source.tier}] ` +
            `${a.published_at.slice(0, 10)} "${a.title.slice(0, 58)}"` +
            (outcome.clusterMembers > 0 ? `  (copy #${outcome.clusterMembers + 1})` : ''),
          );
          return { entityIds: a.entity_ids, kind: 'stored' };
        }
        case 'duplicate': tally.duplicate++; break;
        case 'no_entity_match': tally.noMatch++; break;
        case 'quarantined': tally.quarantined++; break;
        case 'failed':
          tally.failed++;
          failures.set(outcome.stage, (failures.get(outcome.stage) ?? 0) + 1);
          if (outcome.transient) {
            tried.delete(item.url); // a deferred retry later in this run may fetch it again
            return { entityIds: [], kind: 'failed', transient: true };
          }
          break;
      }
      return { entityIds: [], kind: outcome.kind };
    }) as Promise<Fate>;
  });
}

/** Failures by stage. Thousands of fetches make per-line errors unreadable. */
const failures = new Map<string, number>();

/* ------------------------------------------------------------------ *
 * failing sites and a failing connection
 *
 * A site that keeps failing is skipped (pipeline/net.ts opens its circuit)
 * and its unfinished work is DEFERRED: retried once at the end of the
 * phase, after its cooldown. A cell is checkpointed only when nothing in it
 * failed transiently, so whatever is still missing is picked up by the next
 * run. If our own connection drops, every request pauses until it is back;
 * if it stays down past OFFLINE_MAX_WAIT_MS the run stops cleanly here.
 * ------------------------------------------------------------------ */

let stopReason: string | null = null;
/** Cells left for later in this run: source id -> retry callback. */
const deferred = new Map<string, { until: Date; retry: () => Promise<unknown> }>();
/** Cells that were not checkpointed because something in them may pass. */
let retryNextRun = 0;

/** Retry deferred cells once each, after the site's cooldown (max 10 min wait). */
async function runDeferred(phase: string): Promise<void> {
  if (deferred.size === 0 || stopReason) return;
  const jobs = [...deferred.entries()];
  deferred.clear();
  console.log(`\n${ts()} ${phase}: retrying ${jobs.length} site(s) that were cooling down`);
  await Promise.all(jobs.map(async ([id, job]) => {
    const wait = job.until.getTime() - Date.now();
    if (wait > 10 * 60_000) {
      console.log(`${ts()} ${id.padEnd(14)} still cooling down for ${Math.round(wait / 60_000)} min - left for the next run`);
      return;
    }
    if (wait > 0) await new Promise((r) => setTimeout(r, wait + 1_000));
    await job.retry();
    if (deferred.has(id)) {
      deferred.delete(id);
      console.log(`${ts()} ${id.padEnd(14)} failed again - left for the next run`);
    }
  }));
}

function defer(source: SourceConfig, until: Date, retry: () => Promise<unknown>, why: string): void {
  if (!deferred.has(source.id)) {
    retryNextRun++;
    console.log(`${ts()} ${source.id.padEnd(14)} ${why} - moving on, will retry after ${until.toISOString().slice(11, 16)}`);
  }
  deferred.set(source.id, { until, retry });
}

/** When every host of this source is out of its cooldown (at least 1 min). */
function sourceRetryAt(source: SourceConfig): Date {
  let at = Date.now() + 60_000;
  for (const [host, h] of Object.entries(hostReport())) {
    if (h.retry_at && source.domains.some((d) => host === d || host.endsWith(`.${d}`))) {
      at = Math.max(at, Date.parse(h.retry_at) + 1_000);
    }
  }
  return new Date(at);
}

/** What a cell's catch does with typed network errors. True = handled. */
function handledNetError(source: SourceConfig, error: unknown, retry: () => Promise<unknown>): boolean {
  if (error instanceof NetworkOffline) { stopReason ??= error.message; return true; }
  if (error instanceof HostUnavailable) {
    defer(source, error.until, retry, 'site failing');
    return true;
  }
  return false;
}

/** Search feeds and the API use plain fetch: same outage rule, one retry. */
async function withNet<T>(fn: () => Promise<T>): Promise<T> {
  await whenOnline();
  try {
    return await fn();
  } catch (error) {
    const kind = classifyError(error);
    if ((kind === 'network' || kind === 'timeout') && (await wasOffline())) return fn();
    throw error;
  }
}

const anyTransient = (fates: Fate[]): boolean => fates.some((f) => f.transient);

/** Paths 3-4 do not wait for their articles; checkpoint each cell when they land. */
const settling: Promise<void>[] = [];
function checkpointWhenSettled(key: string, found: number, fates: Promise<Fate>[]): void {
  settling.push(Promise.all(fates).then((list) => {
    if (anyTransient(list)) { retryNextRun++; return; }
    checkpoints[key] = { done: true, found, at: new Date().toISOString() };
  }));
}

/* ------------------------------------------------------------------ *
 * path 1 - sitemaps
 * ------------------------------------------------------------------ */

if (!noSitemaps) {
  const needles = needlesFor(entities);
  // The checkpoint key carries the roster fingerprint: add a creator or fix
  // a name and every source is matched again, without re-walking anything.
  const roster = needleHash(needles);
  const sourceQueue = new PQueue({ concurrency: SOURCE_CONCURRENCY });

  console.log(`── sitemaps: ${needles.length} name form(s) for ${entities.length} creator(s)\n`);

  const sitemapCell = async (source: SourceConfig): Promise<void> => {
    if (stopReason) return;
    const key = `sitemap|${source.id}|${days}|${roster}`;
    if (checkpoints[key]) { tally.skipped++; return; }
    tally.cells++;

    try {
      const { entries, report, fromCache } = await urlIndexFor(source, days, { refresh });

      const items: RawItem[] = [];
      for (const entry of entries) {
        const hits = matchEntry(entry, needles);
        if (hits.length === 0) continue;
        for (const id of hits) candidatesByEntity.set(id, (candidatesByEntity.get(id) ?? 0) + 1);
        items.push({
          url: entry.url,
          title: entry.title,
          published_at_hint: entry.date,
          entity_id: hits[0] ?? null,
          source_id: source.id,
          adapter: 'sitemap',
        });
      }
      tally.discovered += items.length;

      const notes = [
        fromCache ? 'cached' : `${report.sitemaps_fetched} sitemap(s) fetched`,
        report.children_skipped_old ? `${report.children_skipped_old} old skipped` : null,
        report.hit_cap ? 'HIT CAP' : null,
        report.errors.length ? `${report.errors.length} error(s)` : null,
      ].filter(Boolean).join(', ');
      console.log(
        `${ts()} ${source.id.padEnd(14)} ${String(entries.length).padStart(6)} url(s) in window ` +
        `-> ${String(items.length).padStart(3)} name a creator   (${notes})`,
      );
      if (entries.length === 0 && report.errors[0]) {
        console.log(`${ts()}   ${source.id}: ${report.errors[0]}`);
      }

      // Wait for this source's own articles before checkpointing, so a
      // crash mid-ingest re-runs the cell instead of silently skipping it.
      const fates = await Promise.all(enqueue(items));
      if (anyTransient(fates)) {
        // Some fetches hit a passing failure. Stored ones are in the index,
        // so re-running the cell later only fetches what is missing.
        defer(source, sourceRetryAt(source), () => sitemapCell(source), 'some article fetches failed');
        return;
      }
      checkpoints[key] = { done: true, found: items.length, at: new Date().toISOString() };
      if (!dryRun) await writeState(stateFile.backfill, checkpoints);
    } catch (error) {
      if (handledNetError(source, error, () => sitemapCell(source))) return;
      tally.cellErrors++;
      console.log(
        `${ts()} ${source.id.padEnd(14)} SITEMAP ERROR ` +
        `${error instanceof Error ? error.message.slice(0, 70) : String(error)}`,
      );
    }
  };

  for (const source of sitemapSources) void sourceQueue.add(() => sitemapCell(source));
  await sourceQueue.onIdle();
  await runDeferred('sitemaps');
}

/* ------------------------------------------------------------------ *
 * path 2 - search pages (full text, no date window)
 * ------------------------------------------------------------------ */

/** Per-creator tally of what the search pages produced. */
const pageHitsByEntity = new Map<string, number>();

if (!noPages && pageSources.length > 0) {
  console.log(`\n── search pages: ${pageSources.length} outlet(s) x ${entities.length} creator(s), up to ${maxPages} page(s) each\n`);

  // One worker per outlet. Requests to a host are already spaced by the
  // fetcher, so the outlets can be worked side by side. Checkpointed cells
  // are skipped, so calling this again (a deferred retry) resumes the outlet.
  const pageOutlet = async (source: SourceConfig): Promise<void> => {
    let found = 0;
    let kept = 0;
    let refused: string | null = null;
    let paused = false;

    outlet: for (const entity of entities) {
      for (const term of searchTermsFor(entity)) {
        if (stopReason) break outlet;
        const key = `page|${source.id}|${entity.id}|${term.toLowerCase()}`;
        if (checkpoints[key]) { tally.skipped++; continue; }
        tally.cells++;

        const seenUrls = new Set<string>();
        let cellFound = 0;
        let cellKept = 0;
        let cellTransient = false;
        try {
          for (let page = 1; page <= maxPages; page++) {
            const result = await searchPage(source, term, page, seenUrls);
            for (const url of result.urls) seenUrls.add(url);
            cellFound += result.urls.length;
            tally.discovered += result.urls.length;
            if (result.urls.length === 0) break;

            const fates = await Promise.all(enqueue(result.urls.map((url): RawItem => ({
              url, title: null, published_at_hint: null,
              entity_id: entity.id, source_id: source.id, adapter: 'search-page',
            }))));
            if (anyTransient(fates)) cellTransient = true;
            // A hit is an article that turned out to mention THIS creator
            // (or one already in the store). A page with none means the
            // search has drifted into loose matches - stop paying for it.
            const hits = fates.filter(
              (f) => f.kind === 'duplicate' || (f.kind === 'stored' && f.entityIds.includes(entity.id)),
            ).length;
            cellKept += fates.filter((f) => f.kind === 'stored' && f.entityIds.includes(entity.id)).length;
            if (dryRun || (hits === 0 && !cellTransient) || !result.hasMore) break;
          }
          if (cellTransient) {
            defer(source, sourceRetryAt(source), () => pageOutlet(source), 'some article fetches failed');
          } else if (!dryRun) {
            checkpoints[key] = { done: true, found: cellFound, at: new Date().toISOString() };
          }
        } catch (error) {
          if (handledNetError(source, error, () => pageOutlet(source))) { paused = true; break outlet; }
          const message = error instanceof Error ? error.message : String(error);
          // robots.txt or a block is about the outlet, not this creator:
          // say it once and leave the outlet alone.
          if (/robots|HTTP 40[13]|HTTP 429/i.test(message)) { refused = message.slice(0, 70); break outlet; }
          tally.cellErrors++;
        } finally {
          found += cellFound;
          kept += cellKept;
          if (cellKept > 0) {
            pageHitsByEntity.set(entity.id, (pageHitsByEntity.get(entity.id) ?? 0) + cellKept);
          }
        }
      }
      if (!dryRun) await writeState(stateFile.backfill, checkpoints);
    }
    if (!dryRun) await writeState(stateFile.backfill, checkpoints);
    console.log(
      `${ts()} ${source.id.padEnd(14)} search ${paused ? 'paused' : 'done'}: ${found} result link(s), ${kept} new article(s)` +
      (refused ? `  [stopped: ${refused}]` : ''),
    );
  };

  await Promise.all(pageSources.map((source) => pageOutlet(source)));
  await runDeferred('search pages');
}

/* ------------------------------------------------------------------ *
 * paths 3 and 4 - search feeds and the optional news API
 * ------------------------------------------------------------------ */

if (!noSearch || apiKey) console.log('\n── search feeds');
for (const entity of entities) {
  if (stopReason) break;

  for (const term of entity.query_terms) {
    if (stopReason) break;
    // Site search feeds are not date-filterable, so one request per term
    // covers the whole span and the window filter is applied client-side.
    for (const source of noSearch ? [] : searchSources) {
      const key = `site|${source.id}|${entity.id}|${term}|${days}`;
      if (checkpoints[key]) { tally.skipped++; continue; }
      tally.cells++;
      const span: Window = {
        since: new Date(Date.now() - days * 864e5),
        until: new Date(),
      };
      try {
        const items = await withNet(() => siteSearch(source, entity, term, span));
        tally.discovered += items.length;
        // 48 creators x 2 terms of "-> 0" is noise; only report hits.
        if (items.length > 0) {
          console.log(
            `${ts()} ${source.id.padEnd(14)} ${entity.id}: ${term} -> ${items.length} in window`,
          );
        }
        checkpointWhenSettled(key, items.length, enqueue(items));
      } catch (error) {
        if (error instanceof NetworkOffline) { stopReason ??= error.message; break; }
        tally.cellErrors++;
        console.log(
          `${ts()} ${source.id.padEnd(14)} "${term}" ERROR ` +
          `${error instanceof Error ? error.message.slice(0, 60) : String(error)}`,
        );
      }
      await writeState(stateFile.backfill, checkpoints);
    }

    // The API path IS date-filterable, so it walks the windows.
    if (!apiKey) continue;
    for (const w of win) {
      const key = `api|${provider.id}|${entity.id}|${term}|${w.since.toISOString().slice(0, 10)}`;
      if (checkpoints[key]) { tally.skipped++; continue; }
      tally.cells++;
      try {
        const { items, truncated } = await withNet(() => newsApiSearch(provider, apiKey, entity, term, w));
        tally.discovered += items.length;
        if (truncated) {
          tally.truncated++;
          console.log(
            `${ts()} ${provider.id.padEnd(14)} "${term}" ${w.since.toISOString().slice(0, 10)} ` +
            `-> ${items.length} AT CAP - window needs splitting`,
          );
        } else {
          console.log(
            `${ts()} ${provider.id.padEnd(14)} "${term}" ${w.since.toISOString().slice(0, 10)} ` +
            `-> ${items.length}`,
          );
        }
        checkpointWhenSettled(key, items.length, enqueue(items));
      } catch (error) {
        if (error instanceof NetworkOffline) { stopReason ??= error.message; break; }
        tally.cellErrors++;
        console.log(
          `${ts()} ${provider.id.padEnd(14)} "${term}" ERROR ` +
          `${error instanceof Error ? error.message.slice(0, 70) : String(error)}`,
        );
      }
      await writeState(stateFile.backfill, checkpoints);
      // Politeness on the API quota, independent of the per-domain queue.
      await new Promise((r) => setTimeout(r, 1200));
    }
  }
}

await queue.onIdle();
await Promise.all(settling);
if (!dryRun) await writeState(stateFile.backfill, checkpoints);

// Which sites failed, how and when - for the next run and for teammates.
const failing = hostReport();
if (!dryRun) await writeState(stateFile.hosts, { updated_at: new Date().toISOString(), run_id: runId, hosts: failing });

if (candidatesByEntity.size > 0) {
  console.log('\n── sitemap candidates by creator (slug or title names them)');
  const rows = [...candidatesByEntity.entries()].sort((a, b) => b[1] - a[1]);
  for (const [id, n] of rows) {
    console.log(`   ${String(n).padStart(4)}  ${config.entityById.get(id)?.display_name ?? id}`);
  }
  console.log(`   ${entities.length - rows.length} creator(s) named in no slug or title`);
}

if (pageHitsByEntity.size > 0) {
  console.log('\n── new articles from search pages, by creator');
  for (const [id, n] of [...pageHitsByEntity.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`   ${String(n).padStart(4)}  ${config.entityById.get(id)?.display_name ?? id}`);
  }
}
if (failures.size > 0) {
  console.log(
    '\nfailed by stage: ' +
    [...failures.entries()].map(([stage, n]) => `${stage} ${n}`).join(' · ') +
    '  (each is in data/dlq/ with its error)',
  );
}

// TF-IDF and sentiment depend on the whole corpus: rebuild once, at the end.
if (tally.stored > 0 && !dryRun) {
  const sig = await buildSignals(config).catch((error: unknown) => {
    console.log(`signals: rebuild failed (${error instanceof Error ? error.message : String(error)}) - run \`npm run signals\``);
    return null;
  });
  if (sig) console.log(`\nsignals: rebuilt for ${sig.articles} article(s) in ${sig.ms} ms (data/analysis/article_signals.jsonl)`);
}

const stats = index.stats();
index.close();

console.log('\n' + '─'.repeat(66));
console.log(
  `cells ${tally.cells} (${tally.skipped} already checkpointed) · errors ${tally.cellErrors}` +
  (tally.truncated ? ` · ${tally.truncated} AT CAP` : ''),
);
console.log(`discovered ${tally.discovered}`);
console.log(
  `stored ${tally.stored} · duplicate ${tally.duplicate} · no-match ${tally.noMatch} · ` +
  `quarantined ${tally.quarantined} · failed ${tally.failed}`,
);
console.log(`store holds ${stats.articles} article(s) in ${stats.clusters} cluster(s)`);

const stillDown = Object.entries(failing).filter(([, h]) => h.status !== 'ok');
if (stillDown.length > 0) {
  console.log(`sites with problems (${stateFile.hosts}): ` +
    stillDown.map(([host, h]) => `${host} ${h.last_kind}`).join(' · '));
}
if (stopReason) {
  console.log(`\nSTOPPED EARLY: ${stopReason}`);
  console.log('Finished cells are checkpointed - run the same command again to continue.\n');
  process.exit(3);
}
if (retryNextRun > 0) {
  console.log(`${retryNextRun} cell(s) had passing failures and are not checkpointed - the next run retries only those.`);
}
console.log();
