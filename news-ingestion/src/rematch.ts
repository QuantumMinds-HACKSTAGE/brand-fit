/**
 * Re-check a creator's stored articles after their name changed.
 *
 * The pipeline files an article under a creator when one of the creator's
 * aliases appears in it. If the alias was wrong - "Alexandru Bălan", the
 * name on @coloab's profile, is also the name of a Moldovan ex-spy chief -
 * the store fills with someone else's news. Fixing the name stops new
 * mistakes; this cleans up the old ones.
 *
 * Every stored article for the creator is matched again against the
 * CURRENT aliases. Articles that no longer mention them are moved to
 * data/unmatched/<entity>.jsonl with the reason and the old name - moved,
 * not deleted, so a wrong correction can be undone by hand.
 */
import { readdir, readFile } from 'node:fs/promises';

import type { LoadedConfig } from './config.js';
import { abs } from './paths.js';
import { matchEntities } from './pipeline/match.js';
import { Article } from './schema.js';
import { appendUnmatched, rewriteArticlePartition } from './store.js';

export interface RematchResult {
  entityId: string;
  kept: number;
  moved: number;
  /** A few titles of what was moved, for the person who made the change. */
  movedTitles: string[];
}

export async function rematchEntity(
  config: LoadedConfig,
  entityId: string,
  previousName: string | null,
): Promise<RematchResult> {
  const entity = config.entityById.get(entityId);
  const result: RematchResult = { entityId, kept: 0, moved: 0, movedTitles: [] };
  if (!entity) return result;

  let files: string[] = [];
  try {
    files = (await readdir(abs(`articles/${entityId}`))).filter((f) => f.endsWith('.jsonl'));
  } catch {
    return result; // nothing stored yet
  }

  const movedAt = new Date().toISOString();
  for (const file of files) {
    const relative = `articles/${entityId}/${file}`;
    const lines = (await readFile(abs(relative), 'utf8')).split('\n').filter((l) => l.trim());
    const keep: string[] = [];

    for (const line of lines) {
      let parsed;
      try {
        parsed = Article.safeParse(JSON.parse(line));
      } catch {
        keep.push(line); // unreadable: not ours to judge here
        continue;
      }
      if (!parsed.success) { keep.push(line); continue; }
      const article = parsed.data;
      const mentions = matchEntities(article.body_text, article.title, [entity]);
      if (mentions.length > 0) {
        keep.push(line);
        result.kept++;
        continue;
      }
      await appendUnmatched(entityId, {
        moved_at: movedAt,
        reason: 'name_corrected_no_longer_mentions',
        previous_name: previousName,
        current_name: entity.display_name,
        article,
      });
      result.moved++;
      if (result.movedTitles.length < 5) result.movedTitles.push(article.title);
    }
    if (keep.length !== lines.length) await rewriteArticlePartition(relative, keep);
  }
  return result;
}
