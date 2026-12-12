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
import { appendFile, mkdir, rename, writeFile, open, readFile } from 'node:fs/promises';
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

async function atomic(relative: string, contents: string | Buffer): Promise<void> {
  const target = abs(relative);
  await mkdir(dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.tmp`;
  const handle = await open(tmp, 'w');
  try {
    await handle.writeFile(contents);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(tmp, target);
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
