/**
 * `npm run brief` - the AI press brief: what a brand should know from the
 * news before sponsoring a creator, rated per product category.
 *
 *   npm run brief -- --entity selly --dry-run   what would be sent, and the cost
 *   npm run brief -- --entity selly             build one brief (one API call)
 *   npm run brief -- --all                      every creator with coverage
 *   npm run brief -- --entity selly --force     rebuild even if nothing changed
 *   npm run brief -- --rescore                  recompute ratings from
 *                                               config/categories.yaml, no API
 *   npm run brief -- --show selly               print a stored brief
 *
 * Options: --lang en|ro (default en), --max-stories <n> (default 200)
 *          --from-response <file.json>  use a saved model answer instead of
 *                                       calling the API (offline / tests)
 *          --save-response              keep the raw model answer in
 *                                       data/briefs/raw/ for replay
 *
 * Credentials: `ant auth login`, or ANTHROPIC_API_KEY=... in
 * news-ingestion/.env (git-ignored). --dry-run, --rescore and --show need none.
 *
 * Output: data/briefs/<entity>.json - read by the UI and by anyone else.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

import { loadConfig } from '../config.js';
import { loadCategories } from '../brief/categories.js';
import {
  BriefError, DEFAULT_OPTIONS, MODEL, askModel, assemble, prepare, readBrief, rescoreAll, type BriefOptions,
} from '../brief/generate.js';
import { ModelBrief, type PressBrief } from '../brief/schema.js';
import { MIN_ARTICLES } from '../brief/score.js';
import { writeCache } from '../store.js';

if (existsSync('.env')) process.loadEnvFile('.env');

const args = process.argv.slice(2);
const flag = (name: string): string | null => {
  const i = args.indexOf(name);
  return i === -1 ? null : args[i + 1] ?? null;
};

const config = await loadConfig();
const categories = await loadCategories();
const opts: BriefOptions = {
  ...DEFAULT_OPTIONS,
  language: flag('--lang') === 'ro' ? 'ro' : 'en',
  maxStories: Number(flag('--max-stories') ?? DEFAULT_OPTIONS.maxStories),
};

const BAND = { go: 'GO     ', caution: 'CAUTION', review: 'REVIEW ', avoid: 'AVOID  ', insufficient: 'n/a    ' } as const;

function print(b: PressBrief): void {
  const c = b.coverage;
  console.log(`\n${b.display_name} (@${b.handle ?? b.entity_id})` +
    (b.name_confidence !== 'confirmed' ? `   [name ${b.name_confidence ?? 'unknown'} - unverified]` : ''));
  console.log(`${c.about_creator} article(s) about them (of ${c.stories_sent} sent, ${c.stories_available} stored)` +
    ` · ${c.not_about_creator} about someone else · ${c.unclear} unclear` +
    (c.first ? ` · ${c.first.slice(0, 10)} .. ${c.last!.slice(0, 10)}` : ''));
  if (b.overview.length) {
    console.log('\n  overview');
    for (const o of b.overview) console.log(`   - ${o.sentence}`);
  }
  console.log(`\n  findings (${b.findings.length})`);
  for (const f of b.findings) {
    console.log(`   [${f.severity}/${f.status}] ${f.label}: ${f.title}  (${f.article_ids.length} art., last ${f.last_seen.slice(0, 10)})`);
  }
  if (b.positives.length) console.log(`\n  positives: ${b.positives.map((p) => p.title).join(' · ')}`);
  if (b.partnerships.length) console.log(`  partnerships: ${b.partnerships.map((p) => `${p.brand} (${p.category_id})`).join(' · ')}`);
  console.log('\n  rating by product category');
  for (const r of b.ratings) {
    console.log(`   ${BAND[r.band]} ${String(r.score ?? '--').padStart(3)}  ${r.name}${r.adults_only ? ' (18+)' : ''}` +
      (r.drivers[0] ? `   <- ${r.drivers[0].finding}` : ''));
  }
  if (b.rejected.length) console.log(`\n  ${b.rejected.length} model claim(s) rejected by the citation check (see "rejected" in the file)`);
  if (b.notes_for_reviewer.length) {
    console.log('  for the reviewer:');
    for (const n of b.notes_for_reviewer) console.log(`   - ${n}`);
  }
  console.log();
}

/* ---- modes without the API ------------------------------------------ */

if (args.includes('--rescore')) {
  const n = await rescoreAll(config, categories);
  console.log(`rescored ${n} stored brief(s) from config/categories.yaml`);
  process.exit(0);
}

const show = flag('--show');
if (show) {
  const b = await readBrief(show);
  if (!b) { console.error(`no brief for "${show}" - run: npm run brief -- --entity ${show}`); process.exit(2); }
  print(b);
  process.exit(0);
}

/* ---- build ------------------------------------------------------------ */

const entityId = flag('--entity');
const all = args.includes('--all');
const dryRun = args.includes('--dry-run');
const force = args.includes('--force');
const fromResponse = flag('--from-response');

if (!entityId && !all) {
  console.error('which creator? --entity <id> or --all  (ids: npm run names -- --list)');
  process.exit(2);
}
const targets = entityId ? config.entities.filter((e) => e.id === entityId) : config.entities;
if (targets.length === 0) { console.error(`no creator "${entityId}"`); process.exit(2); }

console.log(`\npress brief · model ${MODEL} · ${opts.language} · ${categories.length} categories${dryRun ? ' · DRY RUN (no API call)' : ''}`);

let built = 0;
let spent = 0;
for (const entity of targets) {
  const prepared = await prepare(entity, categories, opts);
  if (prepared.sent.length === 0) {
    if (!all) console.log(`\n${entity.display_name}: nothing stored - run \`npm run backfill -- --entity ${entity.id}\` first`);
    continue;
  }
  if (all && prepared.storiesAvailable < MIN_ARTICLES) continue;

  const head = `\n${entity.display_name}: ${prepared.sent.length} of ${prepared.storiesAvailable} stories` +
    (prepared.bodiesShortened ? ` (${prepared.bodiesShortened} long bodies shortened)` : '') +
    ` · ~${Math.round(prepared.estimate.inputTokens / 1000)}k input tokens · ≈ $${prepared.estimate.dollars.toFixed(2)}`;
  console.log(head);
  if (entity.confidence !== 'confirmed') {
    console.log(`  ! name "${entity.display_name}" is unverified (${entity.confidence}) - the model is told to be strict` +
      ' about identity, but check the name first: npm run names -- --all');
  }
  if (prepared.sent.length < prepared.storiesAvailable) {
    console.log(`  ! ${prepared.storiesAvailable - prepared.sent.length} lower-priority stories not sent (budget); raise --max-stories to include more`);
  }
  if (dryRun) {
    for (const a of prepared.sent.slice(0, 8)) console.log(`    ${a.ref.padEnd(5)} ${a.published_at.slice(0, 10)} t${a.tier} ${a.source.padEnd(14).slice(0, 14)} ${a.title.slice(0, 70)}`);
    if (prepared.sent.length > 8) console.log(`    ... and ${prepared.sent.length - 8} more`);
    continue;
  }

  const existing = await readBrief(entity.id);
  if (!force && !fromResponse && existing?.input_hash === prepared.inputHash) {
    console.log('  up to date (same articles, prompt and model) - --force to rebuild');
    continue;
  }

  try {
    const answer = fromResponse
      ? { model: ModelBrief.parse(JSON.parse(await readFile(fromResponse, 'utf8'))), servedBy: 'saved-response', usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0 } }
      : await askModel(prepared);
    if (args.includes('--save-response') && !fromResponse) {
      await writeCache(`briefs/raw/${entity.id}.json`, JSON.stringify(answer.model, null, 2) + '\n');
    }
    const brief = await assemble(prepared, categories, answer, opts);
    spent += (answer.usage.input_tokens * 4 + answer.usage.output_tokens * 20) / 1e6;
    built++;
    print(brief);
  } catch (error) {
    if (error instanceof BriefError) {
      console.error(`  x ${error.message}`);
      if (/credentials/.test(error.message)) process.exit(1);
      continue;
    }
    throw error;
  }
}

if (!dryRun) console.log(`${built} brief(s) written to data/briefs/` + (spent ? ` · ≈ $${spent.toFixed(2)} at list price` : ''));
