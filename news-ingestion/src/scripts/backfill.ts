/**
 * `npm run backfill -- --days 60`
 *
 * The historical sweep. Resumable and idempotent: a crash costs only the
 * cell in flight, and a re-run spends requests just on cells that never
 * checkpointed.
 *
 * Flags:
 *   --days <n>      how far back to go (default 60)
 *   --entity <id>   one creator only
 *   --probe         verify every configured search feed actually FILTERS,
 *                   then exit. Run this before trusting a new search_feed.
 *   --reset         forget checkpoints and start the sweep over
 *   --skip-media    do not download images
 *   --dry-run       discover and report, ingest nothing
 *
 * The work matrix is entities x query_terms x 7-day windows. For 4 creators
 * with ~2 terms each over 60 days that is ~72 cells - enumerable, cheap to
 * checkpoint, and each one small enough to stay under every provider's cap.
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
import type { RawItem } from '../adapters/types.js';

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

const CONCURRENCY = Number(process.env.INGEST_CONCURRENCY ?? 3);

await initStore();
const config = await loadConfig();

/* ------------------------------------------------------------------ *
 * --probe : prove search feeds filter before trusting them
 * ------------------------------------------------------------------ */

if (probeOnly) {
  const withSearch = config.sources.filter((s) => s.search_feed);
  console.log(`\nprobing ${withSearch.length} configured search feed(s)\n`);
  if (withSearch.length === 0) {
    console.log('  none configured. The backfill will need NEWS_API_KEY.\n');
    process.exit(0);
  }
  let usable = 0;
  for (const source of withSearch) {
    const r = await probeSearchFeed(source);
    if (r.ok) usable++;
    console.log(`  ${r.ok ? 'OK  ' : 'FAIL'} ${source.id.padEnd(16)} ${r.detail}`);
  }
  console.log(`\n${usable} of ${withSearch.length} usable for historical discovery\n`);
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

console.log(`\n${runId}`);
console.log(`${entities.length} creator(s) x ${days} days in ${win.length} windows of 7 days`);
console.log(
  apiKey
    ? `discovery: ${provider.id} API (key present) + ${searchSources.length} site search feed(s)`
    : `discovery: ${searchSources.length} site search feed(s) only - NEWS_API_KEY is not set`,
);
if (!apiKey) {
  console.log(
    '\n  NOTE: without an API key, historical reach is limited to the one outlet\n' +
    '  that exposes a working search feed. Set NEWS_API_KEY in .env for real\n' +
    '  60-day coverage across every trusted source. See README.\n',
  );
}
if (dryRun) console.log('DRY RUN - nothing will be ingested');
console.log();

const ts = () => new Date().toISOString().slice(11, 19);

function enqueue(items: RawItem[]): void {
  if (dryRun) return;
  for (const item of items) {
    void queue.add(async () => {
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
          break;
        }
        case 'duplicate': tally.duplicate++; break;
        case 'no_entity_match': tally.noMatch++; break;
        case 'quarantined': tally.quarantined++; break;
        case 'failed':
          tally.failed++;
          console.log(`${ts()}   x ${outcome.stage}: ${outcome.error.slice(0, 80)}`);
          break;
      }
    });
  }
}

/* ------------------------------------------------------------------ *
 * sweep
 * ------------------------------------------------------------------ */

for (const entity of entities) {
  console.log(`\n── ${entity.display_name} (${entity.id})`);

  for (const term of entity.query_terms) {
    // Site search feeds are not date-filterable, so one request per term
    // covers the whole span and the window filter is applied client-side.
    for (const source of searchSources) {
      const key = `site|${source.id}|${entity.id}|${term}|${days}`;
      if (checkpoints[key]) { tally.skipped++; continue; }
      tally.cells++;
      const span: Window = {
        since: new Date(Date.now() - days * 864e5),
        until: new Date(),
      };
      try {
        const items = await siteSearch(source, entity, term, span);
        tally.discovered += items.length;
        console.log(
          `${ts()} ${source.id.padEnd(14)} "${term}" -> ${items.length} in window`,
        );
        enqueue(items);
        checkpoints[key] = { done: true, found: items.length, at: new Date().toISOString() };
      } catch (error) {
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
        const { items, truncated } = await newsApiSearch(provider, apiKey, entity, term, w);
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
        enqueue(items);
        checkpoints[key] = { done: true, found: items.length, at: new Date().toISOString() };
      } catch (error) {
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
await writeState(stateFile.backfill, checkpoints);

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
console.log(`store holds ${stats.articles} article(s) in ${stats.clusters} cluster(s)\n`);
