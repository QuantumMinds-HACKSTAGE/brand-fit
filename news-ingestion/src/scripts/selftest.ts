/**
 * `npm test` - offline checks for the logic that fails quietly.
 *
 * No network. These cover the two places where a wrong answer looks like a
 * right one: reading the period a sitemap covers out of its URL (get it
 * wrong and a whole month is silently skipped) and the whole-token name
 * match (get it wrong and a creator is matched to somebody else's article).
 * The roster-dependent cases use invented names, so they hold whoever is in
 * config/entities.yaml.
 */
import { matchEntry, needlesFor, slugify, spanFromUrl } from '../adapters/sitemap.js';
import { isPrimary, prominence } from '../pipeline/match.js';
import { normalizeUrl } from '../pipeline/url.js';
import type { Entity } from '../schema.js';
import type { Category } from '../brief/categories.js';
import type { ModelBrief } from '../brief/schema.js';
import { rate } from '../brief/score.js';
import { quoteIsVerbatim, validate, type SentArticle } from '../brief/validate.js';

let failures = 0;
const eq = (label: string, got: unknown, want: unknown): void => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log(
    `  ${ok ? 'ok  ' : 'FAIL'} ${label}` +
    (ok ? '' : `\n         got  ${JSON.stringify(got)}\n         want ${JSON.stringify(want)}`),
  );
};

const span = (url: string): string | null => {
  const s = spanFromUrl(url);
  return s ? `${s.start.toISOString().slice(0, 10)}..${s.end.toISOString().slice(0, 10)}` : null;
};

console.log('\nsitemap periods');
eq('month-named', span('https://www.digi24.ro/sitemaps/sitemap-articles-2026-11.xml'), '2026-11-01..2026-12-01');
eq('december wraps the year', span('https://www.libertatea.ro/sitemap-articles-2026-12.xml'), '2026-12-01..2027-01-01');
eq('day in the query string', span('https://hotnews.ro/sitemap.xml?yyyy=2026&mm=12&dd=11'), '2026-12-11..2026-12-12');
eq('quarter', span('https://playtech.ro/sitemaps/sitemap-posts-2026-Q4.xml'), '2026-10-01..2027-01-01');
eq('numbered archive has no period', span('https://www.g4media.ro/sitemaps/posts-299.xml'), null);
eq('yoast file has no period', span('https://economedia.ro/post-sitemap2.xml'), null);
eq('digits in the hostname are ignored', span('https://digi24.ro/sitemap.xml'), null);
eq('dated article path', span('https://x.ro/2026/11/05/titlu'), '2026-11-05..2026-11-06');

console.log('\nslug form');
eq('diacritics fold', slugify('Andrei Șelaru'), 'andrei-selaru');
eq('dotted handle', slugify('rares.lica'), 'rares-lica');
eq('at-handle', slugify('@selly'), 'selly');

const roster: Entity[] = [
  {
    id: 'lira', display_name: 'Lira Vescan', kind: 'artist',
    aliases: ['Lira Vescan', 'lira.vescan', '@liravescan'],
    query_terms: ['"Lira Vescan"'], requires_context: [], enabled: true,
  },
  {
    id: 'dorin', display_name: 'Dorin', kind: 'influencer',
    aliases: ['Dorin', 'Dorin Pavel'], query_terms: ['"Dorin Pavel"'],
    requires_context: ['muzica'], enabled: true,
  },
];
const needles = needlesFor(roster);
const hit = (url: string, title: string | null = null): string[] =>
  matchEntry({ url, date: null, title }, needles);

console.log('\nname match on slug and title');
eq('name in the slug', hit('https://www.cancan.ro/lira-vescan-a-anuntat-turneul-20401234.html'), ['lira']);
eq('dotted handle finds the name', needles.some((n) => n.entity_id === 'lira' && n.needle === 'lira-vescan'), true);
eq('mononym as a whole token', hit('https://x.ro/dorin-a-castigat'), ['dorin']);
eq('never inside a longer token', hit('https://x.ro/dorinel-si-prietenii'), []);
eq('never as a prefix of a token', hit('https://x.ro/teodorin-la-mare'), []);
eq('title only, opaque slug', hit('https://www.digi24.ro/stiri/3012345', 'Lira Vescan, despre noul album'), ['lira']);
eq('both creators in one url', hit('https://x.ro/lira-vescan-si-dorin-pavel-duet').sort(), ['dorin', 'lira']);
eq('unrelated article', hit('https://www.hotnews.ro/guvernul-a-aprobat-bugetul-2027'), []);

console.log('\nrelevance gate');
eq('headline is always primary', isPrimary(true, 0.9, 1), true);
eq('early and repeated is primary', isPrimary(false, 0.09, 2), true);
eq('early but once is passing', isPrimary(false, 0.09, 1), false);
eq('repeated but late is passing', isPrimary(false, 0.48, 2), false);
eq('one mention at 82% is passing', isPrimary(false, 0.82, 1), false);
eq('passing scores well under subject', prominence(false, 0.82, 1) < prominence(false, 0.09, 2), true);

console.log('\nurl identity');
eq(
  'tracking params do not change the id',
  normalizeUrl('http://www.example.ro/a/?utm_source=x&fbclid=y&b=2&a=1').id,
  normalizeUrl('https://example.ro/a?a=1&b=2').id,
);


console.log('\npress brief: citation check (invented creator "Lira Vescan")');
{
  const art = (ref: string, tier: number, date: string, body: string): SentArticle => ({
    ref, id: `id-${ref}`, url: `https://example.ro/${ref}`, title: ref, source: 'Ex', tier, published_at: date, body,
  });
  const sent = [
    art('a1', 1, '2026-05-01T00:00:00Z', 'Influencerița Lira Vescan a fost amendată de ANPC pentru reclame nemarcate în clipurile de pe TikTok, potrivit instituției.'),
    art('a2', 3, '2026-06-01T00:00:00Z', 'Lira Vescan a lansat o campanie caritabilă pentru copiii din centrele de plasament din Iași.'),
    art('a3', 1, '2026-06-02T00:00:00Z', 'Senatoarea Lira Vescan, fostă primăriță, este cercetată penal pentru luare de mită de procurorii DNA.'),
  ];
  const model: ModelBrief = {
    identity: [
      { article_id: 'a1', about_creator: 'yes', reason: 'TikTok creator' },
      { article_id: 'a2', about_creator: 'yes', reason: 'same creator' },
      { article_id: 'a3', about_creator: 'no', reason: 'a senator who shares the name' },
    ],
    overview: [
      { sentence: 'Fined for unmarked ads.', article_ids: ['a1'] },
      { sentence: 'Invented.', article_ids: ['a9'] },
    ],
    findings: [
      { type: 'regulatory_sanction', title: 'ANPC fine', summary: '.', severity: 'medium', status: 'confirmed', article_ids: ['a1'],
        quotes: [{ article_id: 'a1', text: 'a fost amendată de ANPC pentru reclame nemarcate în clipurile de pe TikTok' }] },
      { type: 'criminal_legal', title: 'Bribery case', summary: '.', severity: 'high', status: 'alleged', article_ids: ['a3'],
        quotes: [{ article_id: 'a3', text: 'este cercetată penal pentru luare de mită de procurorii DNA' }] },
      { type: 'drugs', title: 'Paraphrased', summary: '.', severity: 'high', status: 'alleged', article_ids: ['a1'],
        quotes: [{ article_id: 'a1', text: 'a fost prinsă cu droguri la o petrecere din București' }] },
    ],
    positives: [{ title: 'Charity', summary: '.', article_ids: ['a2'], quotes: [{ article_id: 'a2', text: 'a lansat o campanie caritabilă pentru copiii din centrele de plasament' }] }],
    partnerships: [],
    notes_for_reviewer: [],
  };
  const v = validate(model, sent, new Set(['family_kids']));
  eq('finding with a verbatim quote survives', v.findings.map((f) => f.title), ['ANPC fine']);
  eq('namesake (about_creator = no) can never become a finding', v.findings.some((f) => f.title === 'Bribery case'), false);
  eq('paraphrased quote is rejected', v.rejected.some((r) => r.what.includes('Paraphrased')), true);
  eq('overview citing an unknown article is dropped', v.overview.length, 1);
  eq('quote check ignores diacritics and curly quotes', quoteIsVerbatim('„a fost amendata de ANPC pentru reclame”', sent[0]!.body), true);

  const cats: Category[] = [
    { id: 'family_kids', name: 'Family', adults_only: false, weights: {}, hard_stops: ['regulatory_sanction'] },
    { id: 'gambling', name: 'Gambling', adults_only: true, weights: {}, hard_stops: [] },
  ];
  const base = { findings: v.findings, partnerships: [], articles: v.articles };
  const enough = rate(cats, { ...base, coverage: { about_creator: 3 } as never }, new Date('2026-07-01'));
  eq('hard stop forces avoid', enough[0]!.band, 'avoid');
  eq('adults-only category always carries the age note', enough[1]!.notes.some((n) => n.includes('never infers age')), true);
  eq('finding lowers the score below 100', (enough[1]!.score ?? 100) < 100, true);
  const thin = rate(cats, { findings: [], partnerships: [], articles: [], coverage: { about_creator: 1 } as never });
  eq('too few articles is "insufficient", never a clean 100', thin.map((r) => r.band), ['insufficient', 'insufficient']);
}

console.log(failures === 0 ? '\nall checks passed\n' : `\n${failures} check(s) FAILED\n`);
process.exit(failures === 0 ? 0 : 1);
