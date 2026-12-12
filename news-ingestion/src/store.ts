/**
 * The only writer.
 *
 * Exactly one process writes to data/ (the ingest worker). Concurrency lives
 * inside that process, which is why none of this needs cross-process file
 * locking - a constraint worth defending, because the alternative is a class
 * of corruption bugs that are very hard to debug during a demo.
 *
 * Two write patterns, and only two:
 *   append()  - a single O_APPEND write of one line. Atomic enough for one
 *               writer: the kernel will not interleave it with itself.
 *   atomic()  - write temp, fsync, rename. For anything rewritten whole
 *               (cursors.json, the index). A kill -9 mid-write costs you the
 *               old file, never a half-written one.
 */
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { appendFile, mkdir, rename, writeFile, open, readFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import {
  Article,
  DeadLetter,
  FeedEvent,
  QuarantinedItem,
  type Article as ArticleT,
  type DeadLetter as DeadLetterT,
  type FeedEvent as FeedEventT,
  type QuarantinedItem as QuarantinedItemT,
} from './schema.js';
import {
  STORE_ROOT,
  STORE_DIRS,
  abs,
  articlesPath,
  indexFile,
  mediaPath,
  mediaSidecarPath,
  monthStamped,
  rawPath,
} from './paths.js';

export const sha256 = (input: string | Buffer): string =>
  createHash('sha256').update(input).digest('hex');

/* ------------------------------------------------------------------ *
 * Primitives
 * ------------------------------------------------------------------ */

async function append(relative: string, line: string): Promise<void> {
  const target = abs(relative);
  await mkdir(dirname(target), { recursive: true });
  await appendFile(target, line.endsWith('\n') ? line : `${line}\n`, 'utf8');
}

let atomicSeq = 0;
/** One write at a time per target file, within this process. */
const writeTurns = new Map<string, Promise<void>>();

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Replace a file in one step: write a temp file, fsync, rename over the
 * target. A reader sees the old contents or the new, never a torn mix.
 *
 * Two things were learned the hard way once the sitemap walk started
 * checkpointing several sources concurrently:
 *
 *   - the temp name must be unique per CALL. Sharing `<target>.<pid>.tmp`
 *     meant the first rename moved the file away and the second got ENOENT.
 *   - on Windows, two renames onto the same target collide with EPERM even
 *     with distinct temp files. So writes to one target take turns, and a
 *     transient EPERM/EBUSY (antivirus and indexers hold files briefly) is
 *     retried rather than surfaced.
 */
async function atomic(relative: string, contents: string | Buffer): Promise<void> {
  const target = abs(relative);

  const write = async (): Promise<void> => {
    await mkdir(dirname(target), { recursive: true });
    const tmp = `${target}.${process.pid}.${atomicSeq++}.tmp`;
    const handle = await open(tmp, 'w');
    try {
      await handle.writeFile(contents);
      await handle.sync();
    } finally {
      await handle.close();
    }
    for (let attempt = 1; ; attempt++) {
      try {
        await rename(tmp, target);
        return;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if ((code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') || attempt >= 5) throw error;
        await sleep(40 * attempt);
      }
    }
  };

  const turn = (writeTurns.get(target) ?? Promise.resolve()).then(write);
  // The chain must survive a failed write, or one error blocks the file forever.
  writeTurns.set(target, turn.catch(() => undefined));
  return turn;
}

/** Create the directory skeleton. Idempotent. */
export async function initStore(): Promise<void> {
  for (const dir of STORE_DIRS) {
    await mkdir(join(STORE_ROOT, dir), { recursive: true });
  }
  await mkdir(join(STORE_ROOT, 'state', 'runs'), { recursive: true });
}

/* ------------------------------------------------------------------ *
 * Articles
 * ------------------------------------------------------------------ */

/**
 * Validate, then append one line per entity the article mentions.
 *
 * The duplication is deliberate: entity-partitioned files make the common
 * read ("everything about this creator in the last 2 months") a directory
 * listing, and `id` deduplicates on the consumer side when an article
 * mentions two tracked creators. Disk is cheap; a full-store scan during a
 * live demo is not.
 *
 * Returns the store-relative paths written.
 */
export async function writeArticle(candidate: unknown): Promise<string[]> {
  const article: ArticleT = Article.parse(candidate);
  const line = JSON.stringify(article);
  const written: string[] = [];

  for (const entityId of article.entity_ids) {
    const relative = articlesPath(entityId, article.published_at);
    await append(relative, line);
    written.push(relative);
  }
  return written;
}

/**
 * Appending to feed.jsonl IS the notification to the rest of BrandFit.
 * The UI tails this one file; Data Processing watches it for its incremental
 * trigger. No websocket, no HTTP API, no access to our internals.
 */
export async function appendFeedEvent(candidate: unknown): Promise<void> {
  const event: FeedEventT = FeedEvent.parse(candidate);
  await append(indexFile.feed, JSON.stringify(event));
}

/* ------------------------------------------------------------------ *
 * Media and raw HTML
 * ------------------------------------------------------------------ */

/**
 * Content-addressed image write. Returns the store-relative path and whether
 * the bytes were new, so a backfill re-run can report honestly that it
 * downloaded nothing.
 */
export async function writeMedia(
  bytes: Buffer,
  ext: string,
  sidecar: Record<string, unknown>,
): Promise<{ mediaId: string; path: string; isNew: boolean }> {
  const mediaId = sha256(bytes);
  const relative = mediaPath(mediaId, ext);
  const target = abs(relative);

  let isNew = true;
  try {
    await readFile(target);
    isNew = false; // already have these exact bytes
  } catch {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }

  await atomic(mediaSidecarPath(mediaId), JSON.stringify({ media_id: mediaId, ...sidecar }, null, 2));
  return { mediaId, path: relative, isNew };
}

/** Store the original HTML before parsing anything out of it. */
export async function writeRaw(articleId: string, html: string): Promise<string> {
  const relative = rawPath(articleId);
  const target = abs(relative);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, gzipSync(Buffer.from(html, 'utf8')));
  return relative;
}

/* ------------------------------------------------------------------ *
 * Side channels - nothing is dropped silently
 * ------------------------------------------------------------------ */

/**
 * "Trusted sources only" is a filter at the boundary PLUS an auditable
 * reject pile. When someone asks why a story is missing from the demo, the
 * answer is one grep away, and promoting a source is a one-line YAML edit
 * followed by a replay.
 */
export async function quarantine(candidate: unknown): Promise<void> {
  const item: QuarantinedItemT = QuarantinedItem.parse(candidate);
  await append(monthStamped('quarantine'), JSON.stringify(item));
}

export async function deadLetter(candidate: unknown): Promise<void> {
  const item: DeadLetterT = DeadLetter.parse(candidate);
  await append(monthStamped('dlq'), JSON.stringify(item));
}

/* ------------------------------------------------------------------ *
 * State
 * ------------------------------------------------------------------ */

export async function readState<T>(relative: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(abs(relative), 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export async function writeState(relative: string, value: unknown): Promise<void> {
  await atomic(relative, JSON.stringify(value, null, 2));
}

/* ------------------------------------------------------------------ *
 * Caches
 * ------------------------------------------------------------------ */

/**
 * Replace a derived, deletable file in one atomic step. For caches such as
 * the sitemap URL index - never for articles, which are append-only.
 */
export async function writeCache(relative: string, contents: string): Promise<void> {
  await atomic(relative, contents);
}

/**
 * Rewrite an article partition after a NAME CORRECTION (rematch.ts) or a
 * removal from the UI (remove.ts) - the only sanctioned exceptions to
 * "articles are append-only". Every record it drops has already been
 * appended to `unmatched/`, so nothing is lost: the store moves records,
 * it never deletes them.
 */
export async function rewriteArticlePartition(relative: string, lines: string[]): Promise<void> {
  if (!relative.startsWith('articles/')) throw new Error(`not an article partition: ${relative}`);
  if (lines.length === 0) {
    await rm(abs(relative), { force: true });
    return;
  }
  await atomic(relative, lines.join('\n') + '\n');
}

export async function appendUnmatched(entityId: string, record: unknown): Promise<void> {
  await append(`unmatched/${entityId}.jsonl`, JSON.stringify(record));
}

/**
 * Move a file the store wrote (a brief) under unmatched/, keeping it. Used
 * when a creator's stories are removed: a brief that cites them must stop
 * showing, but nothing is deleted.
 */
export async function moveToUnmatched(relative: string, target: string): Promise<boolean> {
  if (!target.startsWith('unmatched/')) throw new Error(`not an unmatched/ path: ${target}`);
  try {
    await mkdir(dirname(abs(target)), { recursive: true });
    await rename(abs(relative), abs(target));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

export async function readCache(relative: string): Promise<string | null> {
  try {
    return await readFile(abs(relative), 'utf8');
  } catch {
    return null;
  }
}
