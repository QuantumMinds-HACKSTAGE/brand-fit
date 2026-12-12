/**
 * `npm run query` - read the store from the command line.
 *
 *   npm run query                              every creator, with counts
 *   npm run query -- --entity selly            one creator's stories
 *   npm run query -- --entity selly --all      include passing mentions
 *   npm run query -- --entity selly --json     one JSON object per story
 *
 * Flags:
 *   --entity <id>   creator id from config/entities.yaml
 *   --days <n>      window, counted back from now (default: everything)
 *   --since <date>  only stories published on or after YYYY-MM-DD
 *   --tier <n>      only stories carried by a source of this tier or better
 *   --all           include stories that merely mention the creator
 *   --json          machine output: JSON Lines, one story (cluster) per line
 *
 * It reads the JSONL files through read.ts - the same path the UI takes and
 * the one Data Processing should take - so its answers are the store's
 * answers. A "story" is a cluster: forty outlets reprinting one wire item
 * come back as one line with forty outlets, not forty lines.
 */
import { loadConfig } from '../config.js';
import { articlesFor, toClusters, type Cluster } from '../read.js';

const args = process.argv.slice(2);
const flag = (name: string): string | null => {
  const i = args.indexOf(name);
  return i === -1 ? null : args[i + 1] ?? null;
};
const entityId = flag('--entity');
const days = Number(flag('--days') ?? 36_500); // default: everything stored
const since = flag('--since');
const maxTier = flag('--tier') ? Number(flag('--tier')) : null;
const includePassing = args.includes('--all');
const asJson = args.includes('--json');

const config = await loadConfig();

const keep = (c: Cluster): boolean =>
  (includePassing || c.is_primary_subject) &&
  (!since || c.published_at.slice(0, 10) >= since) &&
  (maxTier === null || c.outlets.some((o) => o.tier <= maxTier));

/* ---- no --entity: the roster at a glance ---- */

if (!entityId) {
  const rows = [];
  for (const entity of config.entities) {
    const clusters = toClusters(await articlesFor(entity.id, days));
    rows.push({
      id: entity.id,
      display_name: entity.display_name,
      confidence: entity.confidence ?? null,
      stories: clusters.length,
      subject: clusters.filter((c) => c.is_primary_subject).length,
      latest: clusters[0]?.published_at ?? null,
    });
  }
  rows.sort((a, b) => b.subject - a.subject || b.stories - a.stories || a.id.localeCompare(b.id));

  if (asJson) {
    for (const row of rows) console.log(JSON.stringify(row));
  } else {
    const covered = rows.filter((r) => r.stories > 0);
    console.log(`\n${covered.length} of ${rows.length} creator(s) have coverage${days < 36_500 ? ` in the last ${days} days` : ""}\n`);
    console.log('  subject  stories  latest      creator');
    for (const r of covered) {
      console.log(
        `  ${String(r.subject).padStart(7)}  ${String(r.stories).padStart(7)}  ` +
        `${(r.latest ?? '').slice(0, 10)}  ${r.display_name} (${r.id})`,
      );
    }
    const empty = rows.filter((r) => r.stories === 0);
    const nick = empty.filter((r) => r.confidence === 'handle').length;
    console.log(
      `\n  ${empty.length} with none - ${nick} of them known only by a handle ` +
      `(no press name to search for)\n`,
    );
  }
  process.exit(0);
}

/* ---- one creator ---- */

const entity = config.entityById.get(entityId);
if (!entity) {
  console.error(`no creator "${entityId}". Run \`npm run query\` to list ids.`);
  process.exit(2);
}

const all = toClusters(await articlesFor(entity.id, days));
const shown = all.filter(keep);

if (asJson) {
  for (const c of shown) {
    const a = c.canonical;
    console.log(
      JSON.stringify({
        cluster_id: c.cluster_id,
        entity_id: entity.id,
        is_primary_subject: c.is_primary_subject,
        prominence: c.top_prominence,
        published_at: c.published_at,
        title: a.title,
        url: a.canonical_url,
        source: a.source,
        outlets: c.outlets,
        copies: c.members.length,
        is_opinion: a.quality.is_opinion,
        is_paywalled: a.quality.is_paywalled,
        mentions: a.mentions.filter((m) => m.entity_id === entity.id),
        excerpt: a.excerpt,
        images: a.images,
      }),
    );
  }
  process.exit(0);
}

console.log(
  `\n${entity.display_name} (${entity.id})` +
  (entity.confidence && entity.confidence !== 'confirmed' ? `  [name: ${entity.confidence}]` : ''),
);
console.log(
  `${shown.length} stor${shown.length === 1 ? 'y' : 'ies'} shown · ` +
  `${all.filter((c) => c.is_primary_subject).length} subject · ` +
  `${all.filter((c) => !c.is_primary_subject).length} passing` +
  (includePassing ? '' : ' (hidden; --all to include)') + '\n',
);
for (const c of shown) {
  const a = c.canonical;
  console.log(
    `  ${c.published_at.slice(0, 10)}  ${c.is_primary_subject ? 'SUBJECT' : 'passing'}  ` +
    `p=${c.top_prominence.toFixed(2)}  t${a.source.tier} ${a.source.id.padEnd(12)} ` +
    `${a.title.slice(0, 70)}` +
    (c.outlets.length > 1 ? `  (+${c.outlets.length - 1} outlet${c.outlets.length === 2 ? '' : 's'})` : ''),
  );
}
console.log();
