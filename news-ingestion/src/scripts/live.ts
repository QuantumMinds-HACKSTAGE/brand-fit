/**
 * `npm run live` - the live feed worker.
 *
 * One long-lived process. One scheduler. No cron fan-out, no Redis, no
 * second writer. Concurrency lives inside this process (p-queue), which is
 * what lets the store skip cross-process file locking entirely.
 *
 * Flags:
 *   --once         one sweep of every feed, then exit (CI / smoke test)
 *   --dry-run      poll feeds and report status only; ingest nothing
 *   --skip-media   do not download images
 *   --source <id>  restrict to one source
 *
 * Shutdown: SIGINT drains the queue, flushes cursors, prints a summary.
 * Cursors are flushed after every sweep anyway, so a hard kill costs at
 * most the articles in flight - which the next poll re-discovers.
 */
import PQueue from 'p-queue';

import { loadConfig } from '../config.js';
import { SeenIndex } from '../index/seen.js';
import { ingestOne, type Stage } from '../pipeline/ingest.js';
import { initStore, readState, writeState } from '../store.js';
import { stateFile } from '../paths.js';
import {
  emptyCursor,
  feedJobs,
  jitter,
  nextDelay,
  pollFeed,
  type FeedCursor,
  type FeedJob,
} from '../adapters/rss.js';
import { configureNet, hostReport, netEvents, survivePeerDisconnects } from '../pipeline/net.js';
import { buildSignals } from '../signals/build.js';

const args = process.argv.slice(2);
const once = args.includes('--once');
const dryRun = args.includes('--dry-run');
const skipMedia = args.includes('--skip-media');
const sourceFilter = args.includes('--source') ? args[args.indexOf('--source') + 1] : null;

const INGEST_CONCURRENCY = Number(process.env.INGEST_CONCURRENCY ?? 3);

// A daemon waits for the network as long as it takes; feeds keep their
// cursors, so polling resumes exactly where it stopped.
configureNet({ offlineMaxWaitMs: Number.POSITIVE_INFINITY });
netEvents.on('back', (downMs: number) => {
  // RSS feeds hold the last ~20-50 items. A long outage can outrun that;
  // the backfill's sitemaps and search pages cover the gap.
  if (downMs > 3 * 60 * 60_000) {
    const days = Math.ceil(downMs / 864e5) + 1;
    console.log(`${ts()} offline for ${Math.round(downMs / 36e5)} h - feeds may have rotated past some stories; ` +
      `run \`npm run backfill -- --days ${days}\` to fill the gap`);
  }
});

// Never let one stray rejection stop the poller.
process.on('unhandledRejection', (error) => {
  console.log(`unhandled: ${error instanceof Error ? error.message : String(error)}`.slice(0, 160));
});
survivePeerDisconnects();

await initStore();
const config = await loadConfig();
const index = new SeenIndex();

let jobs = feedJobs(config.sources);
if (sourceFilter) jobs = jobs.filter((j) => j.source.id === sourceFilter);

if (jobs.length === 0) {
  console.error(
    sourceFilter
      ? `no RSS feeds configured for source "${sourceFilter}"`
      : 'no RSS feeds configured in config/sources.yaml',
  );
  process.exit(2);
}

const cursors = await readState<Record<string, FeedCursor>>(stateFile.cursors, {});
const runId = `live-${new Date().toISOString().replace(/[:.]/g, '-')}`;
const queue = new PQueue({ concurrency: INGEST_CONCURRENCY });

const tally = {
  polls: 0, notModified: 0, feedErrors: 0, discovered: 0,
  stored: 0, duplicate: 0, noMatch: 0, quarantined: 0, failed: 0,
};

const ts = () => new Date().toISOString().slice(11, 19);

console.log(`\n${runId}`);
console.log(
  `${jobs.length} feed(s) across ${new Set(jobs.map((j) => j.source.id)).size} source(s) · ` +
  `${config.entities.length} tracked creator(s) · concurrency ${INGEST_CONCURRENCY}`,
);
if (dryRun) console.log('DRY RUN - feeds will be polled, nothing will be ingested');
console.log(
  once
    ? 'single sweep\n'
    : 'polling until interrupted (Ctrl+C)\n',
);

/** Poll one feed and queue whatever is new. */
async function runJob(job: FeedJob): Promise<void> {
  const cursor = cursors[job.key] ?? emptyCursor();
  const result = await pollFeed(job.source, job.feedUrl, cursor);
  cursors[job.key] = result.cursor;
  tally.polls++;

  const label = `${job.source.id}/t${job.source.tier}`;

  if (result.error) {
    tally.feedErrors++;
    console.log(
      `${ts()} ${label.padEnd(18)} ERROR ${result.error}` +
      (result.cursor.consecutive_failures > 1
        ? `  (${result.cursor.consecutive_failures} in a row)`
        : ''),
    );
    return;
  }

  if (result.status === 304) {
    tally.notModified++;
    console.log(`${ts()} ${label.padEnd(18)} 304 not modified`);
    return;
  }

  if (result.items.length === 0) {
    console.log(
      `${ts()} ${label.padEnd(18)} 200 ${result.totalInFeed} item(s), nothing new`,
    );
    return;
  }

  tally.discovered += result.items.length;
  console.log(
    `${ts()} ${label.padEnd(18)} 200 ${result.items.length} NEW of ${result.totalInFeed}`,
  );

  if (dryRun) return;

  for (const item of result.items) {
    void queue.add(async () => {
      const stages: string[] = [];
      const onStage = (stage: Stage, detail: string) => stages.push(`${stage}: ${detail}`);

      const outcome = await ingestOne(item.url, {
        runId, config, index, skipMedia, onStage,
      });

      switch (outcome.kind) {
        case 'stored': {
          tally.stored++;
          const a = outcome.article;
          console.log(
            `${ts()}   + ${a.entity_ids.join(',')} "${a.title.slice(0, 54)}"  ` +
            `${a.source.id} t${a.source.tier}  ` +
            (outcome.clusterMembers > 0
              ? `copy #${outcome.clusterMembers + 1} of ${a.dedup.cluster_id}`
              : `NEW story ${a.dedup.cluster_id}`),
          );
          break;
        }
        case 'duplicate':   tally.duplicate++; break;
        case 'no_entity_match': tally.noMatch++; break;
        case 'quarantined': tally.quarantined++; break;
        case 'failed':
          tally.failed++;
          console.log(`${ts()}   x failed at ${outcome.stage}: ${outcome.error.slice(0, 90)}`);
          break;
      }
    });
  }
}

/** Rebuild TF-IDF / sentiment when something new was stored (local, ~1 s per 1k articles). */
let signalsAt = 0;
async function refreshSignals(): Promise<void> {
  if (dryRun || tally.stored === signalsAt) return;
  const stored = tally.stored;
  try {
    const r = await buildSignals(config);
    signalsAt = stored;
    console.log(`${ts()} signals rebuilt (${r.articles} articles, ${r.ms} ms)`);
  } catch (error) {
    console.log(`${ts()} signals rebuild failed: ${String(error).slice(0, 100)}`);
  }
}

function summary(): void {
  const stats = index.stats();
  console.log('\n' + '─'.repeat(64));
  console.log(
    `polls ${tally.polls} · 304s ${tally.notModified} · feed errors ${tally.feedErrors} · ` +
    `discovered ${tally.discovered}`,
  );
  console.log(
    `stored ${tally.stored} · duplicate ${tally.duplicate} · no-match ${tally.noMatch} · ` +
    `quarantined ${tally.quarantined} · failed ${tally.failed}`,
  );
  console.log(`store holds ${stats.articles} article(s) in ${stats.clusters} cluster(s)\n`);
}

/* ------------------------------------------------------------------ *
 * one sweep, or forever
 * ------------------------------------------------------------------ */

if (once) {
  // Sequential on purpose: a smoke test should produce readable output and
  // must not hit ten publishers at once.
  for (const job of jobs) await runJob(job);
  await queue.onIdle();
  await writeState(stateFile.cursors, cursors);
  await refreshSignals();
  summary();
  index.close();
  process.exit(0);
}

const timers = new Set<NodeJS.Timeout>();
let stopping = false;

function schedule(job: FeedJob, delayMs: number): void {
  const timer = setTimeout(async () => {
    timers.delete(timer);
    if (stopping) return;
    try {
      await runJob(job);
    } catch (error) {
      // A scheduler must never die of one bad poll.
      console.log(`${ts()} ${job.source.id} scheduler error: ${String(error).slice(0, 120)}`);
    }
    await writeState(stateFile.cursors, cursors);
    await writeState(stateFile.hosts, { updated_at: new Date().toISOString(), run_id: runId, hosts: hostReport() });
    if (!stopping) schedule(job, nextDelay(job, cursors[job.key] ?? emptyCursor()));
  }, delayMs);
  timers.add(timer);
}

const signalsTimer = setInterval(() => { void refreshSignals(); }, 10 * 60_000);

// Stagger the first poll of each feed across the first interval, so a
// restart does not fire every request in the same second.
for (const [i, job] of jobs.entries()) {
  schedule(job, jitter((i / jobs.length) * job.intervalMs) + 500);
}

const shutdown = async (signal: string): Promise<void> => {
  if (stopping) return;
  stopping = true;
  console.log(`\n${signal} - draining ${queue.size + queue.pending} queued item(s)...`);
  for (const t of timers) clearTimeout(t);
  clearInterval(signalsTimer);
  await queue.onIdle();
  await writeState(stateFile.cursors, cursors);
  await refreshSignals();
  summary();
  index.close();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
