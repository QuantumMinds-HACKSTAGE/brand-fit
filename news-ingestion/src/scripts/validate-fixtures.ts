/**
 * `npm run validate`
 *
 * The Phase 1 acceptance test. It proves three things without any network,
 * any API key, or any of the pipeline being written yet:
 *
 *   1. config/sources.yaml and config/entities.yaml parse and validate.
 *   2. The hand-written fixtures satisfy the Article schema, so the shape we
 *      promised Data Processing is a shape that actually validates.
 *   3. The trust gate accepts what it should and rejects what it should -
 *      including the lookalike-domain attack that substring matching misses.
 *
 * Run this before every commit that touches schema.ts or either config file.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parse as parseYaml } from 'yaml';

import { Article, EntitiesFile } from '../schema.js';
import { loadConfig } from '../config.js';

const FIXTURES = fileURLToPath(new URL('../../fixtures/articles/', import.meta.url));
const FIXTURE_ROSTER = fileURLToPath(new URL('../../fixtures/entities.yaml', import.meta.url));

let failures = 0;
const fail = (msg: string) => { failures++; console.error(`  FAIL  ${msg}`); };
const pass = (msg: string) => console.log(`  ok    ${msg}`);

console.log('\nconfig');
const config = await loadConfig();
pass(`${config.sources.length} trusted sources, ${config.entities.length} tracked entities`);

const tierCounts = config.sources.reduce<Record<number, number>>((acc, s) => {
  acc[s.tier] = (acc[s.tier] ?? 0) + 1;
  return acc;
}, {});
pass(`tiers: ${Object.entries(tierCounts).map(([t, n]) => `t${t}=${n}`).join(' ')}`);

console.log('\ntrust gate');
const trustCases: [string, boolean, string][] = [
  ['https://www.reuters.com/world/some-story/', true, 'plain trusted domain'],
  ['https://uk.reuters.com/world/some-story/', true, 'subdomain of trusted domain'],
  ['https://reuters.com.evil.co/fake/', false, 'lookalike - substring match would wrongly pass'],
  ['https://notreuters.com/story/', false, 'prefix lookalike'],
  ['https://www.digi24.ro/stiri/example', true, 'romanian tier 1'],
  ['https://random-aggregator.example/x', false, 'unknown domain'],
  ['not a url at all', false, 'unparseable'],
];
for (const [url, shouldPass, label] of trustCases) {
  const got = config.trustedSource(url) !== null;
  if (got === shouldPass) pass(`${label}`);
  else fail(`${label}: expected ${shouldPass ? 'trusted' : 'rejected'}, got the opposite -> ${url}`);
}

// Fixtures reference their OWN invented roster, so the contract test stays
// green regardless of who is on the live roster in config/entities.yaml.
const { entities: fixtureEntities } = EntitiesFile.parse(
  parseYaml(await readFile(FIXTURE_ROSTER, 'utf8')),
);
const knownEntityIds = new Set([
  ...config.entityById.keys(),
  ...fixtureEntities.map((e) => e.id),
]);

console.log('\nfixtures');
const files = (await readdir(FIXTURES)).filter((f) => f.endsWith('.json'));
if (files.length === 0) fail('no fixtures found - the contract is untested');

for (const file of files) {
  const raw = await readFile(join(FIXTURES, file), 'utf8');
  const result = Article.safeParse(JSON.parse(raw));

  if (!result.success) {
    fail(`${file}`);
    for (const issue of result.error.issues) {
      console.error(`          ${issue.path.join('.') || '(root)'}: ${issue.message}`);
    }
    continue;
  }

  const a = result.data;

  // Cross-checks the schema itself cannot express.
  const unknownEntity = a.entity_ids.find((id) => !knownEntityIds.has(id));
  if (unknownEntity) {
    fail(`${file}: entity_ids references "${unknownEntity}", not in entities.yaml`);
    continue;
  }
  if (!config.trustedSource(a.canonical_url)) {
    fail(`${file}: canonical_url is not on the trusted allowlist`);
    continue;
  }
  const mentionedIds = new Set(a.mentions.map((m) => m.entity_id));
  if (a.entity_ids.some((id) => !mentionedIds.has(id))) {
    fail(`${file}: entity_ids and mentions disagree`);
    continue;
  }
  const badOffset = a.mentions
    .flatMap((m) => m.offsets)
    .find(([start, end]) => end > a.body_text.length || start >= end);
  if (badOffset) {
    fail(`${file}: mention offset [${badOffset.join(', ')}] is outside body_text`);
    continue;
  }

  // relevance must agree with the mentions it was derived from
  const derivedPrimary = [...new Set(a.mentions.filter((m) => m.is_primary).map((m) => m.entity_id))];
  if (derivedPrimary.length !== a.relevance.primary_entity_ids.length) {
    fail(`${file}: relevance.primary_entity_ids disagrees with mentions[].is_primary`);
    continue;
  }
  if (a.relevance.is_primary_subject !== derivedPrimary.length > 0) {
    fail(`${file}: relevance.is_primary_subject disagrees with primary_entity_ids`);
    continue;
  }

  pass(
    `${file}  (${a.source.id} t${a.source.tier}, ${a.quality.word_count}w, ` +
    `cluster ${a.dedup.cluster_id}, ` +
    `${a.relevance.is_primary_subject ? 'SUBJECT' : 'passing'} p=${a.relevance.top_prominence})`,
  );
}

console.log(
  failures === 0
    ? '\nPhase 1 contract holds. Data Processing can code against these files.\n'
    : `\n${failures} failure(s). The contract is broken - do not commit.\n`,
);
process.exit(failures === 0 ? 0 : 1);
