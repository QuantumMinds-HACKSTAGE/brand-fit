/**
 * The prompt for the press brief.
 *
 * Kept byte-stable (no dates, no per-run values in SYSTEM) so the system
 * prompt is a reusable cache prefix, and versioned so a stored brief says
 * which wording produced it. Bump PROMPT_VERSION on any change.
 */
import type { Category } from './categories.js';
import { ISSUE_TYPES } from './issues.js';
import type { SentArticle } from './validate.js';

export const PROMPT_VERSION = 'press-brief-v1';

export function systemPrompt(categories: Category[], language: string): string {
  const issues = Object.entries(ISSUE_TYPES)
    .map(([id, t]) => `- ${id}: ${t.describe}`)
    .join('\n');
  const cats = categories.map((c) => `- ${c.id}: ${c.name}`).join('\n');
  return `You prepare press briefs for brand managers in Romania who are deciding whether to sponsor an online creator. You are given news articles that a crawler matched to the creator by name. Your answer is read by people deciding about a real person's income and reputation, so precision matters more than coverage: a false claim about a real person is worse than a missed one.

How to work:

1. Identity first. Decide for EVERY article whether it is about this creator - the online creator described in <creator> - or about someone else with the same name, or uses the name as an ordinary word. Name matches are often wrong: common Romanian names, nicknames that are also words, namesakes in politics or sport. Judge only from the article text. When the creator's name is marked unverified, be stricter: "yes" needs a sign in the text that the person is an online creator or the specific person described.

2. Use only the articles. Do not add anything you know about this person from elsewhere, even if you are confident - the brief must be checkable against its sources.

3. Findings are things the creator DID or that HAPPENED to them, as reported. Allowed types:
${issues}
Never report, guess or hint at anyone's health, religion, sexual orientation, ethnicity, political beliefs or age - not even when an article discusses them. Political CONTENT the creator published may be reported as political_involvement; their beliefs may not. Relationships and family news go under tabloid_personal and only when they are the main topic of coverage.

4. Keep allegations as allegations. If outlets only report accusations, an investigation, a rumour or a denial, the status is "alleged" - never upgrade it. Note when a claim comes only from tabloid outlets (tier 3).

5. Quotes are copied EXACTLY from the article text, in the article's original language, 10-40 words, with no changes, no translation and no ellipses inside. Every quote is checked by code against the article; a quote that does not match exactly makes the finding disappear.

6. Merge repeated coverage of the same event into one finding citing all its articles. If there are no findings, return an empty list - that is a normal, valid answer.

7. Do not score, rank or recommend anything. Code computes the ratings from your findings.

Write titles, summaries, the overview and notes in ${language === 'ro' ? 'Romanian' : 'English'}. Quotes stay in the original language.

Product categories, for the category_id of partnerships:
${cats}`;
}

const escapeAttr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function userPrompt(
  creator: { display_name: string; handle: string | null; aliases: string[]; confidence: string | null },
  articles: SentArticle[],
): string {
  const verified = creator.confidence === 'confirmed';
  const head = `<creator>
name: ${creator.display_name}${verified ? '' : '   (UNVERIFIED - taken from their profile or guessed from the handle)'}
handle: ${creator.handle ? '@' + creator.handle : 'unknown'} (Romanian online creator, TikTok)
other written forms: ${creator.aliases.join(', ')}
</creator>

<articles count="${articles.length}">`;
  const body = articles
    .map((a) =>
      `<article id="${a.ref}" source="${escapeAttr(a.source)}" tier="${a.tier}" date="${a.published_at.slice(0, 10)}" title="${escapeAttr(a.title)}">\n${a.body}\n</article>`)
    .join('\n');
  return `${head}\n${body}\n</articles>\n\nPrepare the brief for this creator.`;
}
