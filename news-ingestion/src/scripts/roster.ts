/**
 * `npm run roster` - regenerate config/entities.yaml from the team's
 * account list (tools/download/accounts.txt).
 *
 * One list, two modules: the video side downloads and transcribes these
 * handles, the news side watches the press for the same people. If the two
 * rosters drift, the dossier joins transcripts of one person to coverage of
 * another.
 *
 * What it preserves and what it does not:
 *   - an entry already in entities.yaml is kept as it is - display_name,
 *     aliases, confidence - because those are the hand-corrected parts
 *   - a handle new to accounts.txt is added with confidence `handle`
 *     (derived automatically only when it is unmistakably "first.last")
 *   - an entry whose handle left accounts.txt is REPORTED, and removed only
 *     with --prune
 *
 * Flags:
 *   --check   exit 1 if the two lists disagree; write nothing (for CI/merge)
 *   --prune   drop entries that are no longer in accounts.txt
 */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

import { configFile } from '../paths.js';
import { EntitiesFile, type Entity } from '../schema.js';

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const prune = args.includes('--prune');

const ACCOUNTS = fileURLToPath(new URL('../../../tools/download/accounts.txt', import.meta.url));

/**
 * Context words for nickname-only creators.
 *
 * Applied ONLY to `handle` entries. A nickname such as "azteca" is also an
 * ordinary word (it matched a Mexico earthquake report during the first
 * sitemap sweep), so a mention counts only next to creator vocabulary.
 * Confirmed and derived names do not get this list: measured on the same
 * sweep, it silently dropped two genuine "iubita lui Selly" articles that
 * happened to use none of these words.
 */
const NICKNAME_CONTEXT = [
  'tiktok', 'influencer', 'creator', 'vlog', 'youtube', 'social media',
  'urmaritori', 'manele', 'muzica', 'muzică', 'cantaret', 'cântăreț',
  'rapper', 'trapper', 'retele sociale', 'rețele sociale',
];

const slug = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);

const cap = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

/**
 * A press name from a handle, only when the handle is unmistakably
 * "first.last" / "first_last". Anything else stays a nickname - guessing
 * where "cezaracristescu" splits is a job for a person, not a regex.
 */
function fromHandle(handle: string): Entity {
  const parts = handle.replace(/\d+$/, '').split(/[._]/).filter((p) => /^[a-z]{3,}$/.test(p));
  const looksLikeName = parts.length === 2;
  const name = looksLikeName ? parts.map(cap).join(' ') : handle;
  return {
    id: slug(handle),
    display_name: name,
    kind: 'influencer',
    aliases: [...new Set([name, handle, `@${handle}`])],
    query_terms: [...new Set([`"${name}"`, `"${handle}"`])],
    requires_context: looksLikeName ? [] : NICKNAME_CONTEXT,
    handle,
    confidence: looksLikeName ? 'derived' : 'handle',
    enabled: true,
  };
}

/* ------------------------------------------------------------------ */

const handles = (await readFile(ACCOUNTS, 'utf8'))
  .split(/\s+/)
  .map((h) => h.trim().replace(/^@/, '').toLowerCase())
  .filter((h) => h && !h.startsWith('#'));

const current = EntitiesFile.parse(parseYaml(await readFile(configFile.entities, 'utf8'))).entities;
// Entries written before `handle` existed are matched by id.
const byHandle = new Map(current.map((e) => [e.handle ?? e.id, e]));
const bySlug = new Map(current.map((e) => [e.id, e]));

const next: Entity[] = [];
const added: string[] = [];
for (const handle of handles) {
  const existing = byHandle.get(handle) ?? bySlug.get(slug(handle));
  if (existing) {
    next.push({ ...existing, handle });
  } else {
    next.push(fromHandle(handle));
    added.push(handle);
  }
}

const wanted = new Set(handles);
const orphans = current.filter((e) => !wanted.has(e.handle ?? '') && !handles.some((h) => slug(h) === e.id));
if (!prune) next.push(...orphans);

const counts = { confirmed: 0, derived: 0, handle: 0, unlabelled: 0 };
for (const e of next) counts[e.confidence ?? 'unlabelled']++;

console.log(`\naccounts.txt: ${handles.length} handle(s) · entities.yaml: ${current.length} creator(s)`);
console.log(`  new      ${added.length}${added.length ? `  (${added.join(', ')})` : ''}`);
console.log(
  `  orphaned ${orphans.length}` +
  (orphans.length ? `  (${orphans.map((e) => e.id).join(', ')}) - ${prune ? 'removed' : 'kept; pass --prune to remove'}` : ''),
);
console.log(
  `  names    ${counts.confirmed} confirmed · ${counts.derived} derived · ${counts.handle} nickname-only` +
  (counts.unlabelled ? ` · ${counts.unlabelled} unlabelled` : ''),
);

if (checkOnly) {
  const inSync = added.length === 0 && orphans.length === 0;
  console.log(inSync ? '\nin sync\n' : '\nOUT OF SYNC - run `npm run roster`\n');
  process.exit(inSync ? 0 : 1);
}

/* ---- emit by hand: quoted scalars, and a header that explains the file ---- */

const q = (v: string): string => `'${v.replace(/'/g, "''")}'`;
const list = (vals: string[]): string => `[${vals.map(q).join(', ')}]`;

const header = `# Creatorii urmăriți. GENERAT de \`npm run roster\` din
# tools/download/accounts.txt - aceeași listă pe care o descarcă și o
# transcrie echipa de date, ca știrile și clipurile să fie despre aceiași
# oameni.
#
# Ce ai voie să editezi de mână (și se păstrează la regenerare):
#   display_name, aliases, query_terms, requires_context, confidence
# Ce NU editezi aici: lista în sine. Un cont nou se adaugă în accounts.txt.
#
# \`confidence\` spune cât de sigur e NUMELE DE PRESĂ, nu omul:
#   confirmed - stabilit independent de handle
#   derived   - handle-ul e vizibil un nume complet; e o DEDUCȚIE
#   handle    - poreclă; nu se poate deduce un nume de presă, deci lipsa
#               știrilor e o informație lipsă, nu un rezultat
#
# Dacă știi numele sub care scrie presa despre cineva marcat \`handle\`,
# pune-l la display_name + aliases și schimbă confidence în \`confirmed\`.
# E cea mai valoroasă contribuție pe care o poate primi modulul ăsta.
#
# \`requires_context\` e completat doar la porecle: "azteca" e și cuvânt
# obișnuit, deci contează doar lângă vocabular de creator.

entities:
`;

const body = next
  .map((e) =>
    [
      `  - id: ${e.id}`,
      `    display_name: ${q(e.display_name)}`,
      `    kind: ${e.kind}`,
      ...(e.handle ? [`    handle: ${q(e.handle)}`] : []),
      ...(e.confidence ? [`    confidence: ${e.confidence}`] : []),
      `    aliases: ${list(e.aliases)}`,
      `    query_terms: ${list(e.query_terms)}`,
      `    requires_context: ${list(e.requires_context)}`,
      ...(e.managed_by ? [`    managed_by: ${q(e.managed_by)}`] : []),
      ...(e.enabled ? [] : ['    enabled: false']),
    ].join('\n'),
  )
  .join('\n\n');

await writeFile(configFile.entities, `${header}\n${body}\n`, 'utf8');
console.log(`\nwrote ${next.length} creator(s) to config/entities.yaml\n`);
