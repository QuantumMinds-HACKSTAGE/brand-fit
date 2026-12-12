/**
 * Remove every stored story of one creator - the "Remove stories" button.
 *
 * For a store that filled with the wrong person's news (a namesake), or a
 * creator to start over with after fixing their name. Same rules as
 * rematch.ts: records are MOVED, never deleted.
 *
 *   articles   every line of articles/<id>/*.jsonl is appended to
 *              unmatched/<id>.jsonl (reason "removed_by_user"), then the
 *              partitions are removed. Copies filed under OTHER creators
 *              (an article about two people) are not touched.
 *   index      ids no longer stored anywhere leave the seen index, so the
 *              next search stores them again instead of skipping them as
 *              duplicates.
 *   backfill   this creator's search-page checkpoints (`page|*|<id>|*`) are
 *              cleared, so the next backfill searches again.
 *   brief      briefs/<id>.json, which cites the removed stories, moves to
 *              unmatched/briefs/<id>-<time>.json.
 *
 * To undo by hand: put the `article` field of each unmatched line back in
 * articles/<id>/<YYYY-MM>.jsonl and run `npm run reindex`.
 */
import { readdir, readFile } from 'node:fs/promises';

import type { LoadedConfig } from './config.js';
import type { SeenIndex } from './index/seen.js';
import { abs, stateFile } from './paths.js';
import { articlesFor, knownEntityDirs } from './read.js';
import { appendUnmatched, moveToUnmatched, readState, rewriteArticlePartition, writeState } from './store.js';
import { briefPath } from './brief/generate.js';

export const REMOVED_REASON = 'removed_by_user';

export interface RemoveResult {
  entityId: string;
  moved: number;
  /** Ids dropped from the seen index (not stored under any other creator). */
  forgotten: number;
  /** Kept in the index: still stored under another creator. */
  sharedWithOthers: number;
  checkpointsCleared: number;
  briefMoved: boolean;
}

export async function removeEntityArticles(
  config: LoadedConfig,
  index: SeenIndex,
  entityId: string,
): Promise<RemoveResult> {
  const entity = config.entityById.get(entityId);
  const result: RemoveResult = { entityId, moved: 0, forgotten: 0, sharedWithOthers: 0, checkpointsCleared: 0, briefMoved: false };
  if (!entity) return result;

  let files: string[] = [];
  try {
    files = (await readdir(abs(`articles/${entityId}`))).filter((f) => f.endsWith('.jsonl'));
  } catch { /* nothing stored */ }

  const movedAt = new Date().toISOString();
  const removedIds = new Set<string>();
  for (const file of files) {
    const relative = `articles/${entityId}/${file}`;
    const lines = (await readFile(abs(relative), 'utf8')).split('\n').filter((l) => l.trim());
    for (const line of lines) {
      let article: { id?: unknown } | null = null;
      try { article = JSON.parse(line) as { id?: unknown }; } catch { /* kept below as raw text */ }
      await appendUnmatched(entityId, {
        moved_at: movedAt,
        reason: REMOVED_REASON,
        previous_name: null,
        current_name: entity.display_name,
        ...(article ? { article } : { raw_line: line }),
      });
      if (article && typeof article.id === 'string') removedIds.add(article.id);
      result.moved++;
    }
    await rewriteArticlePartition(relative, []);
  }

  // The index mirrors the files: forget only what no other creator still has.
  const stillStored = new Set<string>();
  for (const dir of await knownEntityDirs()) {
    if (dir === entityId) continue;
    for (const a of await articlesFor(dir, 36_500)) if (removedIds.has(a.id)) stillStored.add(a.id);
  }
  result.sharedWithOthers = stillStored.size;
  result.forgotten = index.forget([...removedIds].filter((id) => !stillStored.has(id)));

  const backfill = await readState<Record<string, unknown>>(stateFile.backfill, {});
  for (const key of Object.keys(backfill)) {
    if (key.startsWith('page|') && key.split('|')[2] === entityId) { delete backfill[key]; result.checkpointsCleared++; }
  }
  if (result.checkpointsCleared) await writeState(stateFile.backfill, backfill);

  result.briefMoved = await moveToUnmatched(briefPath(entityId), `unmatched/briefs/${entityId}-${movedAt.replace(/[:.]/g, '-')}.json`);
  return result;
}
