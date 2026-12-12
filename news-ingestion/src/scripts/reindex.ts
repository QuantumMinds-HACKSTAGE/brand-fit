/**
 * `npm run reindex` - rebuild `data/index/seen.sqlite` from `data/articles/`.
 *
 * This script is the proof of rule 1: **files are the truth, SQLite is a
 * cache you may delete.** If this ever stops reproducing the index, the rule
 * has been broken somewhere and the fix belongs there, not here.
 *
 * Run it after deleting a creator's articles, after restoring the store from
 * a backup, or any time the index and the files disagree. It is safe to run
 * at any point: it writes a fresh database and swaps it in.
 */
import { rm } from 'node:fs/promises';


import { SeenIndex } from '../index/seen.js';
import { minhash, encodeSignature } from '../pipeline/neardup.js';
import { abs, indexFile } from '../paths.js';
import { articlesFor, knownEntityDirs } from '../read.js';
import { initStore } from '../store.js';
import type { SourceTier } from '../schema.js';

await initStore();

// Start from nothing: a rebuild that kept old rows would hide exactly the
// drift this script exists to correct.
try {
  await rm(abs(indexFile.seen), { force: true });
} catch (error) {
  if ((error as NodeJS.ErrnoException).code === 'EBUSY') {
    console.error(
      'The index file is locked - something else has the store open.\n' +
      'Stop `npm run ui` / `npm run live` and run this again.',
    );
    process.exit(1);
  }
  throw error;
}

const index = new SeenIndex();
const entityDirs = await knownEntityDirs();

let records = 0;
const articleIds = new Set<string>();
const clusterIds = new Set<string>();

for (const entityId of entityDirs) {
  // A long window: reindex must see everything on disk, not a recent slice.
  const articles = await articlesFor(entityId, 3650);
  for (const a of articles) {
    index.record({
      id: a.id,
      canonical_url: a.canonical_url,
      simhash: a.dedup.simhash,
      // The MinHash signature is not stored on the article - it is derived
      // data, so it is recomputed from body_text rather than duplicated.
      // That is the stronger form of rule 1: the cache is reproducible from
      // the files alone, not merely copied out of them.
      minhash: encodeSignature(minhash(a.body_text)),
      cluster_id: a.dedup.cluster_id,
      source_id: a.source.id,
      tier: a.source.tier as SourceTier,
      published_at: a.published_at,
    });
    records++;
    articleIds.add(a.id);
    clusterIds.add(a.dedup.cluster_id);
  }
  console.log(`  ${entityId.padEnd(24)} ${articles.length} article(s)`);
}

const stats = index.stats();
index.close();

console.log(
  `\nrebuilt from ${entityDirs.length} creator folder(s): ` +
  `${records} record(s) written, ${articleIds.size} unique article(s), ` +
  `${clusterIds.size} cluster(s)`,
);
console.log(`index now reports ${stats.articles} article(s) in ${stats.clusters} cluster(s)\n`);

if (stats.articles !== articleIds.size) {
  console.error(
    `MISMATCH: wrote ${articleIds.size} unique ids but the index holds ` +
    `${stats.articles}. The store and the cache disagree.`,
  );
  process.exit(1);
}
