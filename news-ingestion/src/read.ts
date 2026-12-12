/**
 * Read side of the store.
 *
 * Deliberately separate from store.ts: that module is the ONLY writer, and
 * keeping reads here makes it obvious that the UI, the query CLI and
 * anything else only ever read. Everything in here goes straight to the
 * JSONL on disk - no index, no cache - because that is the same path Data
 * Processing takes, so if a read works here it works for them.
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { Article, type Article as ArticleT } from './schema.js';
import { STORE_ROOT, abs, articleMonths, indexFile, monthStamped } from './paths.js';

/* ------------------------------------------------------------------ *
 * articles
 * ------------------------------------------------------------------ */

async function readJsonl(relative: string): Promise<unknown[]> {
  try {
    const text = await readFile(abs(relative), 'utf8');
    return text
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => {
        try {
          return JSON.parse(line) as unknown;
        } catch {
          return null; // a torn final line is survivable; skip it
        }
      })
      .filter((v) => v !== null);
  } catch {
    return [];
  }
}

/**
 * Every article filed under one creator within the window.
 *
 * Reading only the month partitions the window touches is the whole reason
 * articles are partitioned by publish month - "the last 2 months" is two
 * file reads rather than a scan of the store.
 */
export async function articlesFor(
  entityId: string,
  sinceDays = 60,
): Promise<ArticleT[]> {
  const until = new Date();
  const since = new Date(until.getTime() - sinceDays * 864e5);
  const months = articleMonths(since, until);

  const out: ArticleT[] = [];
  const seen = new Set<string>();

  for (const month of months) {
    for (const row of await readJsonl(`articles/${entityId}/${month}.jsonl`)) {
      const parsed = Article.safeParse(row);
      if (!parsed.success) continue; // a record from an older schema version
      // The same article is appended once per entity it mentions, and a
      // re-ingest appends again rather than rewriting - so dedupe on id
      // and keep the newest.
      if (seen.has(parsed.data.id)) {
        const i = out.findIndex((a) => a.id === parsed.data.id);
        if (i >= 0 && parsed.data.ingested_at > out[i]!.ingested_at) out[i] = parsed.data;
        continue;
      }
      seen.add(parsed.data.id);
      out.push(parsed.data);
    }
  }

  out.sort((a, b) => b.published_at.localeCompare(a.published_at));
  return out;
}

export async function knownEntityDirs(): Promise<string[]> {
  try {
    const entries = await readdir(join(STORE_ROOT, 'articles'), { withFileTypes: true });
    return entries.filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ *
 * clusters - what the UI actually renders
 * ------------------------------------------------------------------ */

export interface Cluster {
  cluster_id: string;
  /** Earliest article from the lowest tier - the outlet that broke it. */
  canonical: ArticleT;
  /** Every syndicated copy, canonical included. */
  members: ArticleT[];
  outlets: { id: string; name: string; tier: number }[];
  /** True when any member is actually about the creator. */
  is_primary_subject: boolean;
  top_prominence: number;
  published_at: string;
}

/**
 * Collapse articles into events.
 *
 * This is what makes the UI readable: one card per story with "+N outlets",
 * instead of forty near-identical cards for one label statement.
 */
export function toClusters(articles: ArticleT[]): Cluster[] {
  const byCluster = new Map<string, ArticleT[]>();
  for (const a of articles) {
    const list = byCluster.get(a.dedup.cluster_id) ?? [];
    list.push(a);
    byCluster.set(a.dedup.cluster_id, list);
  }

  const clusters: Cluster[] = [];
  for (const [cluster_id, members] of byCluster) {
    const canonical =
      members.find((m) => m.dedup.is_canonical_in_cluster) ??
      members.reduce((a, b) => {
        if (a.source.tier !== b.source.tier) return a.source.tier < b.source.tier ? a : b;
        return a.published_at <= b.published_at ? a : b;
      });

    const outlets = [
      ...new Map(
        members.map((m) => [m.source.id, { id: m.source.id, name: m.source.name, tier: m.source.tier }]),
      ).values(),
    ].sort((a, b) => a.tier - b.tier);

    clusters.push({
      cluster_id,
      canonical,
      members: [...members].sort((a, b) => a.source.tier - b.source.tier),
      outlets,
      is_primary_subject: members.some((m) => m.relevance.is_primary_subject),
      top_prominence: Math.max(...members.map((m) => m.relevance.top_prominence)),
      published_at: canonical.published_at,
    });
  }

  clusters.sort((a, b) => b.published_at.localeCompare(a.published_at));
  return clusters;
}

/* ------------------------------------------------------------------ *
 * feed and side channels
 * ------------------------------------------------------------------ */

export async function recentFeed(limit = 40): Promise<unknown[]> {
  const rows = await readJsonl(indexFile.feed);
  return rows.slice(-limit).reverse();
}

export async function sideChannelCounts(): Promise<{ quarantine: number; dlq: number }> {
  const [q, d] = await Promise.all([
    readJsonl(monthStamped('quarantine')),
    readJsonl(monthStamped('dlq')),
  ]);
  return { quarantine: q.length, dlq: d.length };
}

export async function storeSize(): Promise<{ rawFiles: number; mediaFiles: number }> {
  const countTree = async (dir: string): Promise<number> => {
    let n = 0;
    try {
      for (const shard of await readdir(join(STORE_ROOT, dir), { withFileTypes: true })) {
        if (!shard.isDirectory()) continue;
        const files = await readdir(join(STORE_ROOT, dir, shard.name));
        n += files.length;
      }
    } catch {
      return 0;
    }
    return n;
  };
  const [rawFiles, mediaFiles] = await Promise.all([countTree('raw'), countTree('media')]);
  return { rawFiles, mediaFiles };
}

export async function storeExists(): Promise<boolean> {
  try {
    await stat(STORE_ROOT);
    return true;
  } catch {
    return false;
  }
}
