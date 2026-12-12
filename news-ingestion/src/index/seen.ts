/**
 * The index. A CACHE, never the truth.
 *
 * Uses Node's built-in node:sqlite - no native build, no Visual Studio
 * toolchain. Everything in here is reconstructible from data/articles/ by
 * `npm run reindex`, so deleting the file is always a safe move.
 *
 * Two jobs:
 *   1. "have I seen this id?"  -> stage 03, so a re-run costs no network
 *   2. "what cluster does this simhash belong to?" -> stage 06
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import { abs, indexFile } from '../paths.js';
import type { SourceTier } from '../schema.js';

export interface ClusterMember {
  id: string;
  simhash: string;
  /** Comma-encoded 64-value MinHash signature. The clustering decision. */
  minhash: string;
  cluster_id: string;
  tier: number;
  published_at: string;
}

export class SeenIndex {
  private db: DatabaseSync;

  constructor(path = abs(indexFile.seen)) {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    // WAL would be nice but the single-writer rule makes it unnecessary.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS seen (
        id            TEXT PRIMARY KEY,
        canonical_url TEXT NOT NULL,
        simhash       TEXT NOT NULL,
        minhash       TEXT NOT NULL,
        cluster_id    TEXT NOT NULL,
        source_id     TEXT NOT NULL,
        tier          INTEGER NOT NULL,
        published_at  TEXT NOT NULL,
        first_seen    TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS seen_cluster  ON seen(cluster_id);
      CREATE INDEX IF NOT EXISTS seen_pubdate  ON seen(published_at);
    `);
  }

  has(id: string): boolean {
    const row = this.db.prepare('SELECT 1 FROM seen WHERE id = ?').get(id);
    return row !== undefined;
  }

  /**
   * Every known member, for simhash comparison in stage 06.
   *
   * A full table scan is the right call at hackathon scale (tens of
   * thousands of rows, a few ms). The honest upgrade path when it stops
   * being right is banded LSH on simhash prefixes - not a bigger database.
   */
  allForClustering(): ClusterMember[] {
    return this.db
      .prepare('SELECT id, simhash, minhash, cluster_id, tier, published_at FROM seen')
      .all() as unknown as ClusterMember[];
  }

  record(row: {
    id: string;
    canonical_url: string;
    simhash: string;
    minhash: string;
    cluster_id: string;
    source_id: string;
    tier: SourceTier;
    published_at: string;
  }): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO seen
           (id, canonical_url, simhash, minhash, cluster_id, source_id, tier, published_at, first_seen)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.canonical_url,
        row.simhash,
        row.minhash,
        row.cluster_id,
        row.source_id,
        row.tier,
        row.published_at,
        new Date().toISOString(),
      );
  }

  /**
   * Drop ids whose article no longer exists in any articles/ partition
   * (a creator's stories removed from the UI), so a later search can store
   * them again instead of calling them duplicates. Same result as
   * `npm run reindex`, without stopping the server.
   */
  forget(ids: Iterable<string>): number {
    const del = this.db.prepare('DELETE FROM seen WHERE id = ?');
    let n = 0;
    for (const id of ids) n += Number(del.run(id).changes);
    return n;
  }

  stats(): { articles: number; clusters: number } {
    const a = this.db.prepare('SELECT COUNT(*) AS n FROM seen').get() as { n: number };
    const c = this.db
      .prepare('SELECT COUNT(DISTINCT cluster_id) AS n FROM seen')
      .get() as { n: number };
    return { articles: a.n, clusters: c.n };
  }

  close(): void {
    this.db.close();
  }
}
