/**
 * The roster: who this module watches the press for, and under what names.
 *
 * Three inputs, in rising order of authority:
 *
 *   tools/download/accounts.txt   WHO. The team's list of TikTok handles;
 *                                 the video modules work from the same file.
 *   config/profile-names.tsv      a first guess at the NAME: what each
 *                                 creator calls themselves on their profile.
 *   config/press-names.tsv        the name a PERSON checked, set with
 *                                 `npm run names` or from the UI. Wins over
 *                                 everything, and is the only way a creator
 *                                 becomes `confirmed`.
 *
 * Output: config/entities.yaml (generated - see its header). Used by
 * `npm run roster`, `npm run names` and the UI's "set name" form, so all
 * three produce byte-identical files.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

import { configFile } from './paths.js';
import { EntitiesFile, type Entity } from './schema.js';

export const PRESS_NAMES = fileURLToPath(new URL('../config/press-names.tsv', import.meta.url));

export const ACCOUNTS = fileURLToPath(new URL('../../tools/download/accounts.txt', import.meta.url));
export const PROFILE_NAMES = fileURLToPath(new URL('../config/profile-names.tsv', import.meta.url));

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
export const NICKNAME_CONTEXT = [
  'tiktok', 'influencer', 'creator', 'vlog', 'youtube', 'social media',
  'urmaritori', 'manele', 'muzica', 'muzică', 'cantaret', 'cântăreț',
  'rapper', 'trapper', 'retele sociale', 'rețele sociale',
];

export const slug = (text: string): string =>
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
export function fromHandle(handle: string): Entity {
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

/* ---- names from the creators' own profiles ------------------------- */

/**
 * Single words that are a display name on TikTok and an ordinary word or a
 * bare given name in a newspaper. Searching the press for "Marius" finds
 * every Marius; a wrong match about a real person is worse than a miss, so
 * these are never used as a press name on their own.
 */
const TOO_COMMON = new Set([
  'iulia', 'marius', 'cezara', 'alma', 'diana', 'irina', 'andrei', 'radu',
  'stefan', 'mihai', 'antonia', 'patricia', 'evani', 'iguana', 'selly',
]);

export const plain = (text: string): string =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * A display name as typed on a profile -> the words a journalist would write.
 * NFKC folds the decorative alphabets ("𝐀𝐥𝐦𝐚" -> "Alma"); everything that is
 * not a letter or digit is dropped (emoji, flags, "|+36k"); "TonySaik" is
 * split at the capital.
 */
function cleanProfileName(raw: string): string[] {
  const folded = raw.normalize('NFKC').replace(/[^\p{L}\p{N}' -]+/gu, ' ');
  return folded
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .split(/\s+/)
    .map((w) => w.replace(/^['-]+|['-]+$/g, ''))
    // Latin script only: decorative profiles borrow Greek and maths letters
    // ("Irina Manea 𝜗𝜚") that fold to real letters but are not a name.
    .filter((w) => /^[\p{Script=Latin}\p{N}'-]+$/u.test(w) && /\p{L}/u.test(w) && w.length >= 2);
}

const nonAscii = (text: string): number => text.replace(/[\x00-\x7f]/g, '').length;

const titleCase = (word: string): string =>
  word === word.toUpperCase() && word.length > 3
    ? word.charAt(0) + word.slice(1).toLowerCase()
    : word;

/**
 * Fold a profile name into an entry. Never touches a `confirmed` entry - a
 * name someone checked outranks a name scraped from a profile.
 */
function withProfileName(entity: Entity, raw: string | undefined): Entity {
  if (!raw || entity.confidence === 'confirmed') return entity;
  const words = cleanProfileName(raw).map(titleCase);
  if (words.length === 0) return entity;

  const joined = plain(words.join(''));
  const handleKey = plain(entity.handle ?? entity.id).replace(/[^a-z0-9]/g, '');
  const forms: string[] = [];
  const typedAsWords = /\s/.test(raw.trim());

  // The profile just repeats the handle ("lindz.rya", "fabiansoare"):
  // nothing was learned, so the entry keeps whatever confidence it had.
  if (joined === handleKey && !typedAsWords) return entity;

  if (words.length >= 2) {
    forms.push(words.join(' '));
    // "Lica Rareş" on the profile, "Rareș Lică" in print: both orders.
    if (words.length === 2 && typedAsWords) forms.push(`${words[1]} ${words[0]}`);
    // The profile wrote it as one word ("TonySaik"); the press may too.
    if (!typedAsWords) forms.push(words.join(''));
  } else {
    const only = words[0]!;
    // A single word is a usable name only if it is not just the handle
    // again (nothing learned) and not a word that means something else.
    if (joined === handleKey || only.length < 4 || TOO_COMMON.has(plain(only))) return entity;
    forms.push(only);
  }

  const seen = new Set(entity.aliases.map(plain));
  const added = forms.filter((f) => !seen.has(plain(f)) && seen.add(plain(f)));
  const multiWord = words.length >= 2;
  // Same name, possibly spelled with different diacritics or in the other
  // order: keep the current order, take whichever spelling has more
  // diacritics ("Radu Tibulcă" -> "Radu Țibulcă", but "Rareș Lică" stays).
  const twin = forms.find((f) => plain(f) === plain(entity.display_name));
  const sameAsCurrent = twin !== undefined;
  const bestSpelling = twin !== undefined && nonAscii(twin) > nonAscii(entity.display_name)
    ? twin : entity.display_name;

  return {
    ...entity,
    // Keep a hand-edited display name; replace only a bare handle or a
    // mechanical split with what the creator actually calls themselves.
    display_name: sameAsCurrent ? bestSpelling
      : entity.confidence === 'profile' ? entity.display_name : forms[0]!,
    aliases: [...added, ...entity.aliases],
    query_terms: [...new Set([`"${forms[0]}"`, ...entity.query_terms])],
    // A full name stands on its own. A one-word stage name is still also a
    // word, so it keeps counting only next to creator vocabulary.
    requires_context: multiWord ? entity.requires_context : NICKNAME_CONTEXT,
    confidence: 'profile',
  };
}

export async function readProfileNames(): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  let text = '';
  try { text = await readFile(PROFILE_NAMES, 'utf8'); } catch { return names; }
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const [handle, name] = line.split('\t');
    if (handle && name) names.set(handle.trim().toLowerCase(), name.trim());
  }
  return names;
}

/* ------------------------------------------------------------------ */

/* ---- names a person checked ----------------------------------------- */

/** One line of press-names.tsv. `name === null` means "there is no press name". */
export interface PressName {
  handle: string;
  name: string | null;
  extraAliases: string[];
}

/** The value written in the file for "no press name exists for this creator". */
export const NO_PRESS_NAME = '-';

export async function readPressNames(): Promise<Map<string, PressName>> {
  const out = new Map<string, PressName>();
  let text = '';
  try { text = await readFile(PRESS_NAMES, 'utf8'); } catch { return out; }
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#')) continue;
    const [handle, name, extra] = line.split('\t');
    if (!handle || name === undefined) continue;
    const key = handle.trim().replace(/^@/, '').toLowerCase();
    out.set(key, {
      handle: key,
      name: name.trim() === NO_PRESS_NAME ? null : name.trim(),
      extraAliases: (extra ?? '').split(';').map((a) => a.trim()).filter(Boolean),
    });
  }
  return out;
}

const PRESS_HEADER = `# Numele de presă verificate de un om. handle<TAB>nume<TAB>alias;alias
# Scris de \`npm run names\` (sau din UI); se poate edita și de mână.
# "-" în loc de nume = "nu există un nume de presă": creatorul rămâne
# urmărit doar după handle, iar numele de pe profil NU se mai caută
# (folosit când numele de pe profil aduce articole despre altcineva).
# Are prioritate peste profile-names.tsv și peste orice deducție.
`;

export async function writePressNames(names: Map<string, PressName>): Promise<void> {
  const rows = [...names.values()]
    .sort((a, b) => a.handle.localeCompare(b.handle))
    .map((p) => [p.handle, p.name ?? NO_PRESS_NAME, p.extraAliases.join(';')].join('\t').replace(/\t$/, ''));
  await writeFile(PRESS_NAMES, PRESS_HEADER + rows.join('\n') + '\n', 'utf8');
}

const asciiFold = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Apply a checked name. Replaces, not merges: the person's word is final. */
function withPressName(entity: Entity, press: PressName): Entity {
  const handle = entity.handle ?? entity.id;
  if (press.name === null) {
    return {
      ...entity,
      display_name: handle,
      aliases: [...new Set([handle, `@${handle}`, ...press.extraAliases])],
      query_terms: [`"${handle}"`],
      requires_context: NICKNAME_CONTEXT,
      confidence: 'handle',
    };
  }
  const name = press.name;
  const forms = [name, asciiFold(name), ...press.extraAliases, ...press.extraAliases.map(asciiFold)];
  return {
    ...entity,
    display_name: name,
    aliases: [...new Set([...forms, handle, `@${handle}`])],
    query_terms: [...new Set([`"${name}"`, ...press.extraAliases.map((a) => `"${a}"`)])],
    // The match stage applies this list ONLY to single-word aliases, so a
    // full name like "Ion Popescu" still matches on its own - but the bare
    // handle ("azteca" is also a word) keeps needing creator vocabulary.
    requires_context: NICKNAME_CONTEXT,
    confidence: 'confirmed',
  };
}

/* ---- build ------------------------------------------------------------ */

export interface RosterBuild {
  handles: string[];
  current: Entity[];
  next: Entity[];
  added: string[];
  orphans: Entity[];
  counts: Record<'confirmed' | 'profile' | 'derived' | 'handle' | 'unlabelled', number>;
}

/**
 * Compute the roster without writing it.
 *
 * `reset` lists handles whose current entry is thrown away and rebuilt
 * from scratch - used when a checked name is withdrawn, so the old name
 * does not survive as a "hand edit".
 */
export async function buildRoster(opts: { prune?: boolean; reset?: Iterable<string> } = {}): Promise<RosterBuild> {
  const reset = new Set(opts.reset ?? []);
  const [profileNames, pressNames] = await Promise.all([readProfileNames(), readPressNames()]);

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
    const existing = reset.has(handle) ? undefined : byHandle.get(handle) ?? bySlug.get(slug(handle));
    const base = existing ? { ...existing, handle } : fromHandle(handle);
    if (!existing && !reset.has(handle)) added.push(handle);
    const press = pressNames.get(handle);
    next.push(press ? withPressName(base, press) : withProfileName(base, profileNames.get(handle)));
  }

  const wanted = new Set(handles);
  const orphans = current.filter((e) => !wanted.has(e.handle ?? '') && !handles.some((h) => slug(h) === e.id));
  if (!opts.prune) next.push(...orphans);

  const counts = { confirmed: 0, profile: 0, derived: 0, handle: 0, unlabelled: 0 };
  for (const e of next) counts[e.confidence ?? 'unlabelled']++;
  return { handles, current, next, added, orphans, counts };
}

const q = (v: string): string => `'${v.replace(/'/g, "''")}'`;
const list = (vals: string[]): string => `[${vals.map(q).join(', ')}]`;

export function renderRoster(next: Entity[]): string {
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
#   profile   - numele de afișare de pe profilul public al creatorului
#               (config/profile-names.tsv); cum își spune el însuși
#   derived   - handle-ul e vizibil un nume complet; e o DEDUCȚIE
#   handle    - poreclă; nu se poate deduce un nume de presă, deci lipsa
#               știrilor e o informație lipsă, nu un rezultat
#
# Dacă știi numele sub care scrie presa despre cineva (sau vezi că numele
# de pe profil aduce articole despre ALTCINEVA), rulează \`npm run names\`
# sau folosește formularul din UI: scrie în config/press-names.tsv, care
# are prioritate peste tot. E cea mai valoroasă contribuție pe care o
# poate primi modulul ăsta.
#
# \`requires_context\` e completat doar unde numele e un singur cuvânt:
# "azteca" e și cuvânt obișnuit, deci contează doar lângă vocabular de creator.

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

  return `${header}\n${body}\n`;
}

export async function writeRoster(next: Entity[]): Promise<void> {
  await writeFile(configFile.entities, renderRoster(next), 'utf8');
}
