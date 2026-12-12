/**
 * `npm run ingest -- <url> [<url>...]`
 *
 * Phase 2 entry point: one URL through all nine stages, with every stage
 * reporting what it did. Flags:
 *   --skip-media     do not download images
 *   --html <file>    use saved HTML instead of fetching (replay / offline)
 */
import { readFile } from 'node:fs/promises';

import { loadConfig } from '../config.js';
import { SeenIndex } from '../index/seen.js';
import { ingestOne, type Stage } from '../pipeline/ingest.js';
import { initStore } from '../store.js';

const args = process.argv.slice(2);
const skipMedia = args.includes('--skip-media');
const htmlFlag = args.indexOf('--html');
const htmlFile = htmlFlag === -1 ? null : args[htmlFlag + 1] ?? null;
// Guard the -1 case: without --html, `htmlFlag + 1` is 0 and would drop
// the first url.
const htmlValueIndex = htmlFlag === -1 ? -1 : htmlFlag + 1;
const urls = args.filter((a, i) => !a.startsWith('--') && i !== htmlValueIndex);

if (htmlFile && urls.length !== 1) {
  console.error('--html takes exactly one url (the url the saved html came from)');
  process.exit(2);
}

if (urls.length === 0) {
  console.error(
    'usage: npm run ingest -- <url> [<url>...] [--skip-media] [--html <file>]',
  );
  process.exit(2);
}

await initStore();
const config = await loadConfig();
const index = new SeenIndex();
const runId = `manual-${new Date().toISOString().replace(/[:.]/g, '-')}`;

console.log(`\nrun ${runId}`);
console.log(`${config.sources.length} trusted sources · ${config.entities.length} tracked creators\n`);

const tally = { stored: 0, duplicate: 0, no_match: 0, quarantined: 0, failed: 0 };

for (const url of urls) {
  console.log(`── ${url}`);

  const onStage = (stage: Stage, detail: string) =>
    console.log(`   ${stage.padEnd(13)} ${detail}`);

  const prefetched = htmlFile
    ? { html: await readFile(htmlFile, 'utf8'), finalUrl: url, status: 200 }
    : undefined;

  const outcome = await ingestOne(
    url,
    { runId, config, index, skipMedia, onStage },
    prefetched,
  );

  switch (outcome.kind) {
    case 'stored':
      tally.stored++;
      console.log(
        `   ✓ stored  ${outcome.article.entity_ids.join(', ')}  ` +
        `cluster ${outcome.article.dedup.cluster_id}` +
        (outcome.clusterMembers > 0
          ? `  (syndicated copy #${outcome.clusterMembers + 1} of this story)`
          : '  (new story)'),
      );
      break;
    case 'duplicate':
      tally.duplicate++;
      console.log('   · already in the store');
      break;
    case 'no_entity_match':
      tally.no_match++;
      console.log(`   · no tracked creator in ${outcome.wordCount} words - discarded`);
      break;
    case 'quarantined':
      tally.quarantined++;
      console.log(`   ! quarantined: ${outcome.reason}`);
      break;
    case 'failed':
      tally.failed++;
      console.log(`   ✗ failed at ${outcome.stage}: ${outcome.error}`);
      break;
  }
  console.log();
}

const stats = index.stats();
index.close();

console.log('─'.repeat(60));
console.log(
  `stored ${tally.stored} · duplicate ${tally.duplicate} · no-match ${tally.no_match} · ` +
  `quarantined ${tally.quarantined} · failed ${tally.failed}`,
);
console.log(`store now holds ${stats.articles} article(s) in ${stats.clusters} cluster(s)\n`);
