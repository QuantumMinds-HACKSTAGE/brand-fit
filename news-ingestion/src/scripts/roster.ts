/**
 * `npm run roster` - regenerate config/entities.yaml from the team's
 * account list (tools/download/accounts.txt), the creators' profile names
 * (config/profile-names.tsv) and the names a person checked
 * (config/press-names.tsv, written by `npm run names`).
 *
 * One list, two modules: the video side downloads and transcribes these
 * handles, the news side watches the press for the same people. If the two
 * rosters drift, the dossier joins transcripts of one person to coverage of
 * another.
 *
 * What it preserves and what it does not:
 *   - an entry already in entities.yaml is kept as it is - display_name,
 *     aliases, confidence - because those are the hand-corrected parts
 *   - a handle new to accounts.txt is added
 *   - an entry whose handle left accounts.txt is REPORTED, and removed only
 *     with --prune
 *
 * Flags:
 *   --check   exit 1 if the two lists disagree; write nothing (for CI/merge)
 *   --prune   drop entries that are no longer in accounts.txt
 */
import { buildRoster, writeRoster } from '../roster.js';

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const prune = args.includes('--prune');

const { handles, current, next, added, orphans, counts } = await buildRoster({ prune });

console.log(`\naccounts.txt: ${handles.length} handle(s) · entities.yaml: ${current.length} creator(s)`);
console.log(`  new      ${added.length}${added.length ? `  (${added.join(', ')})` : ''}`);
console.log(
  `  orphaned ${orphans.length}` +
  (orphans.length ? `  (${orphans.map((e) => e.id).join(', ')}) - ${prune ? 'removed' : 'kept; pass --prune to remove'}` : ''),
);
console.log(
  `  names    ${counts.confirmed} confirmed · ${counts.profile} from profile · ` +
  `${counts.derived} derived · ${counts.handle} nickname-only` +
  (counts.unlabelled ? ` · ${counts.unlabelled} unlabelled` : ''),
);

if (checkOnly) {
  const inSync = added.length === 0 && orphans.length === 0;
  console.log(inSync ? '\nin sync\n' : '\nOUT OF SYNC - run `npm run roster`\n');
  process.exit(inSync ? 0 : 1);
}

await writeRoster(next);
console.log(`\nwrote ${next.length} creator(s) to config/entities.yaml\n`);
