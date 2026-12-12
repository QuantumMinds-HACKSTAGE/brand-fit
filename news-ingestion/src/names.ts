/**
 * Set, withdraw or clear the press name a person checked for a creator.
 * Shared by `npm run names` and the UI's "set name" form, so both do
 * exactly the same three things:
 *
 *   1. record the decision in config/press-names.tsv (the durable part)
 *   2. regenerate config/entities.yaml from it
 *   3. re-check that creator's stored articles against the new name and
 *      move the ones that no longer mention them to data/unmatched/
 */
import { loadConfig, type LoadedConfig } from './config.js';
import { rematchEntity, type RematchResult } from './rematch.js';
import { buildRoster, readPressNames, writePressNames, writeRoster, type RosterBuild } from './roster.js';

export interface NameChange {
  handle: string;
  /**
   * The checked name; `null` = "this creator has no press name, track the
   * handle only"; `'clear'` = forget an earlier decision.
   */
  name: string | null | 'clear';
  extraAliases?: string[];
}

export interface NameChangeResult {
  counts: RosterBuild['counts'];
  rematched: (RematchResult & { handle: string; from: string; to: string })[];
  config: LoadedConfig;
}

const cleanName = (raw: string): string => raw.normalize('NFC').replace(/\s+/g, ' ').trim();

export function validateName(name: string): string | null {
  const n = cleanName(name);
  if (n.length < 2) return 'too short';
  if (n.length > 60) return 'too long';
  if (/[\t\n"]/.test(n)) return 'no tabs, newlines or double quotes';
  if (!/\p{L}/u.test(n)) return 'needs at least one letter';
  return null;
}

export async function applyNameChanges(changes: NameChange[]): Promise<NameChangeResult> {
  const before = await loadConfig();
  const press = await readPressNames();
  const reset: string[] = [];

  for (const change of changes) {
    const handle = change.handle.trim().replace(/^@/, '').toLowerCase();
    if (change.name === 'clear') {
      press.delete(handle);
      reset.push(handle);
      continue;
    }
    if (change.name !== null) {
      const problem = validateName(change.name);
      if (problem) throw new Error(`"${change.name}" for @${handle}: ${problem}`);
    }
    press.set(handle, {
      handle,
      name: change.name === null ? null : cleanName(change.name),
      extraAliases: (change.extraAliases ?? []).map(cleanName).filter((a) => !validateName(a)),
    });
  }

  await writePressNames(press);
  const roster = await buildRoster({ reset });
  await writeRoster(roster.next);
  const config = await loadConfig();

  const rematched: NameChangeResult['rematched'] = [];
  for (const change of changes) {
    const handle = change.handle.trim().replace(/^@/, '').toLowerCase();
    const after = config.entities.find((e) => e.handle === handle);
    if (!after) continue;
    const prior = before.entities.find((e) => e.handle === handle);
    const result = await rematchEntity(config, after.id, prior?.display_name ?? null);
    rematched.push({ ...result, handle, from: prior?.display_name ?? handle, to: after.display_name });
  }
  return { counts: roster.counts, rematched, config };
}
