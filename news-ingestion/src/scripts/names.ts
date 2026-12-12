/**
 * `npm run names` - give creators their real (press) names, by hand.
 *
 * The press writes "Cristian Chifoi", never "@cristianchifoi". A creator
 * known only by a handle finds no coverage; one with a WRONG name finds
 * somebody else's. This walks you through the creators that need a person's
 * judgement and records each answer in config/press-names.tsv.
 *
 *   npm run names                      handle-only creators, one by one
 *   npm run names -- --all             also names inferred from the handle or
 *                                      taken from the profile (unverified),
 *                                      the ones with the most stored articles
 *                                      first - a wrong name does most harm there
 *   npm run names -- --list            everyone, with name status and counts
 *   npm run names -- --set azteca="Ion Popescu"      (repeatable)
 *   npm run names -- --set coloab=-                  no press name: handle only
 *   npm run names -- --alias azteca="Azteca TV"      an extra written form
 *   npm run names -- --clear azteca                  forget a decision
 *
 * After each answer: entities.yaml is regenerated, and that creator's
 * stored articles are re-checked - the ones that no longer mention the new
 * name move to data/unmatched/ (moved, never deleted). Then run
 *   npm run backfill -- --entity <id>
 * to search the press under the corrected name.
 */
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

import { loadConfig } from '../config.js';
import { applyNameChanges, validateName, type NameChange, type NameChangeResult } from '../names.js';
import { articlesFor, toClusters } from '../read.js';
import { readPressNames, readProfileNames } from '../roster.js';
import type { Entity } from '../schema.js';

const ALL_TIME = 36_500;
const args = process.argv.slice(2);
const values = (flag: string): string[] =>
  args.flatMap((a, i) => (a === flag && args[i + 1] ? [args[i + 1]!] : []));

const LABEL: Record<string, string> = {
  confirmed: 'checked',
  profile: 'from profile, unverified',
  derived: 'guessed from handle',
  handle: 'HANDLE ONLY',
};

function report(result: NameChangeResult): void {
  for (const r of result.rematched) {
    const change = r.from === r.to ? `"${r.to}"` : `"${r.from}" -> "${r.to}"`;
    console.log(`  @${r.handle}: ${change}  ·  ${r.kept} stored record(s) still match, ${r.moved} moved to data/unmatched/`);
    for (const t of r.movedTitles) console.log(`      moved: ${t.slice(0, 90)}`);
  }
  const c = result.counts;
  console.log(
    `  roster: ${c.confirmed} checked · ${c.profile} from profile · ${c.derived} guessed · ${c.handle} handle only`,
  );
}

const parsePair = (raw: string): [string, string] | null => {
  const i = raw.indexOf('=');
  return i > 0 ? [raw.slice(0, i), raw.slice(i + 1)] : null;
};

/* ---- non-interactive ---------------------------------------------- */

const sets = values('--set');
const aliases = values('--alias');
const clears = values('--clear');

if (sets.length || aliases.length || clears.length) {
  const press = await readPressNames();
  const changes: NameChange[] = [];
  for (const raw of sets) {
    const pair = parsePair(raw);
    if (!pair) { console.error(`--set needs handle=Name, got "${raw}"`); process.exit(2); }
    const [handle, name] = pair;
    changes.push({ handle, name: name.trim() === '-' ? null : name });
  }
  for (const raw of aliases) {
    const pair = parsePair(raw);
    if (!pair) { console.error(`--alias needs handle=Form, got "${raw}"`); process.exit(2); }
    const [handle, form] = pair;
    const key = handle.replace(/^@/, '').toLowerCase();
    const existing = changes.find((c) => c.handle.replace(/^@/, '').toLowerCase() === key);
    const prior = press.get(key);
    if (existing) {
      existing.extraAliases = [...(existing.extraAliases ?? []), form];
    } else if (prior?.name) {
      changes.push({ handle: key, name: prior.name, extraAliases: [...prior.extraAliases, form] });
    } else {
      console.error(`--alias ${key}: set a press name first (--set ${key}="Name")`);
      process.exit(2);
    }
  }
  for (const handle of clears) changes.push({ handle, name: 'clear' });

  const config = await loadConfig();
  for (const c of changes) {
    const h = c.handle.replace(/^@/, '').toLowerCase();
    if (!config.entities.some((e) => e.handle === h)) {
      console.error(`no tracked creator with handle @${h} (see \`npm run names -- --list\`)`);
      process.exit(2);
    }
  }
  console.log();
  report(await applyNameChanges(changes));
  console.log('\nnext: npm run backfill -- --entity <id>   to search under the new name(s)\n');
  process.exit(0);
}

/* ---- shared view ---------------------------------------------------- */

const config = await loadConfig();
const profile = await readProfileNames();

interface Row { entity: Entity; stories: number; samples: string[] }

async function rowFor(entity: Entity): Promise<Row> {
  const clusters = toClusters(await articlesFor(entity.id, ALL_TIME));
  return {
    entity,
    stories: clusters.length,
    samples: clusters.slice(0, 3).map((c) =>
      `${c.published_at.slice(0, 10)}  ${c.canonical.source.id.padEnd(11)} ${c.canonical.title.slice(0, 78)}`),
  };
}

const rows = await Promise.all(config.entities.map(rowFor));

if (args.includes('--list')) {
  console.log(`\n${'handle'.padEnd(24)} ${'name'.padEnd(26)} ${'status'.padEnd(26)} stories`);
  for (const r of rows.sort((a, b) => b.stories - a.stories)) {
    const e = r.entity;
    console.log(
      `${('@' + (e.handle ?? e.id)).padEnd(24)} ${e.display_name.slice(0, 25).padEnd(26)} ` +
      `${(LABEL[e.confidence ?? ''] ?? '?').padEnd(26)} ${r.stories}`,
    );
  }
  console.log();
  process.exit(0);
}

/* ---- interactive ---------------------------------------------------- */

if (!stdin.isTTY) {
  console.error('not an interactive terminal - use --set handle="Name" (see the top of src/scripts/names.ts)');
  process.exit(2);
}

const includeUnverified = args.includes('--all');
const queue = rows
  .filter((r) =>
    r.entity.confidence === 'handle' ||
    (includeUnverified && (r.entity.confidence === 'profile' || r.entity.confidence === 'derived')))
  // Where most is stored, a wrong name does most damage - check those first.
  .sort((a, b) => b.stories - a.stories || (a.entity.handle ?? '').localeCompare(b.entity.handle ?? ''));

if (queue.length === 0) {
  console.log(includeUnverified
    ? '\nevery creator has a checked name.\n'
    : '\nno handle-only creators left. `npm run names -- --all` also reviews the unverified names.\n');
  process.exit(0);
}

console.log(`
${queue.length} creator(s) to review${includeUnverified ? ' (handle-only + unverified names)' : ' (handle only)'}.
For each, type the name the PRESS uses for them, then Enter.

  Enter        skip (decide later)
  -            there is no press name: track the handle only, stop searching
               under the profile name (use this when the stored articles are
               about somebody else)
  ok           the current name is right: mark it checked
  q            stop here (answers so far are already saved)
`);

const rl = createInterface({ input: stdin, output: stdout });
let changed = 0;

for (const [i, r] of queue.entries()) {
  const e = r.entity;
  const handle = e.handle ?? e.id;
  console.log('─'.repeat(78));
  console.log(`[${i + 1}/${queue.length}]  @${handle}   ${LABEL[e.confidence ?? ''] ?? ''}   https://www.tiktok.com/@${handle}`);
  console.log(`  current name : ${e.display_name}`);
  const fromProfile = profile.get(handle);
  if (fromProfile) console.log(`  profile says : ${fromProfile}`);
  if (r.stories > 0) {
    console.log(`  stored       : ${r.stories} stor${r.stories === 1 ? 'y' : 'ies'} - are these about THIS creator?`);
    for (const s of r.samples) console.log(`      ${s}`);
  } else {
    console.log('  stored       : nothing yet');
  }

  for (;;) {
    const answer = (await rl.question('  press name > ')).trim();
    if (answer === '') break;
    if (answer.toLowerCase() === 'q') { rl.close(); finish(); }
    let change: NameChange;
    if (answer === '-') change = { handle, name: null };
    else if (answer.toLowerCase() === 'ok') change = { handle, name: e.display_name };
    else {
      const problem = validateName(answer);
      if (problem) { console.log(`  ! ${problem} - try again`); continue; }
      change = { handle, name: answer };
    }
    report(await applyNameChanges([change]));
    changed++;
    break;
  }
}
rl.close();
finish();

function finish(): never {
  console.log('─'.repeat(78));
  console.log(changed
    ? `\n${changed} name(s) saved to config/press-names.tsv and applied.\n` +
      'next: npm run backfill   (searches the press under the new names; already-checked\n' +
      '      cells are skipped, so only the changed creators cost time)\n' +
      'If the UI is running, restart it to see the new names.\n'
    : '\nnothing changed.\n');
  process.exit(0);
}
