/**
 * Check the model's answer against the articles it was given.
 *
 * A wrong claim about a real person is worse than a missed one (the team's
 * rule, doc/decizii.md), so nothing reaches the brief on the model's word:
 *
 *   - every cited article must be one we sent, and one the model itself
 *     judged to be about THIS creator (a namesake's scandal never counts)
 *   - every quote must appear verbatim in the article it cites
 *   - a finding with no surviving quote is dropped
 *
 * What is dropped is kept in `rejected`, with the reason, for the audit.
 */
import { ISSUE_TYPES } from './issues.js';
import type { ArticleRef, Finding, ModelBrief, PressBrief, ValidQuote } from './schema.js';

export interface SentArticle extends ArticleRef { body: string }

/** Lowercase, unify quotes/dashes/whitespace and strip diacritics. */
export function normalizeForQuote(text: string): string {
  return text
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2018\u2019\u201a\u201b`´]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f«»]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function quoteIsVerbatim(quote: string, body: string): boolean {
  const q = normalizeForQuote(quote).replace(/^["'.\s]+|["'.\s]+$/g, '');
  if (q.length < 12) return false; // too short to prove anything
  return normalizeForQuote(body).includes(q);
}

type Validated = Pick<PressBrief, 'articles' | 'overview' | 'findings' | 'positives' | 'partnerships' | 'notes_for_reviewer' | 'rejected'>;

export function validate(model: ModelBrief, sent: SentArticle[], categoryIds: Set<string>): Validated {
  const byRef = new Map(sent.map((a) => [a.ref, a]));
  const rejected: Validated['rejected'] = [];

  const verdict = new Map<string, { about: 'yes' | 'no' | 'unclear'; reason: string }>();
  for (const v of model.identity) {
    if (byRef.has(v.article_id)) verdict.set(v.article_id, { about: v.about_creator, reason: v.reason });
  }
  // An article the model did not judge is treated as unclear - never as yes.
  const articles = sent.map((a) => ({
    ref: a.ref, id: a.id, url: a.url, title: a.title, source: a.source, tier: a.tier, published_at: a.published_at,
    about_creator: verdict.get(a.ref)?.about ?? ('unclear' as const),
    reason: verdict.get(a.ref)?.reason ?? 'not assessed by the model',
  }));
  const aboutYes = new Set(articles.filter((a) => a.about_creator === 'yes').map((a) => a.ref));

  /** Keep only refs that exist and are about the creator; map to store ids. */
  const usableRefs = (refs: string[], what: string): string[] => {
    const ok: string[] = [];
    for (const ref of refs) {
      if (!byRef.has(ref)) rejected.push({ what, reason: `cites unknown article "${ref}"` });
      else if (!aboutYes.has(ref)) rejected.push({ what, reason: `cites ${ref}, which is not about this creator` });
      else ok.push(ref);
    }
    return ok;
  };

  const checkQuotes = (quotes: { article_id: string; text: string }[], what: string): ValidQuote[] => {
    const ok: ValidQuote[] = [];
    for (const q of quotes) {
      const article = byRef.get(q.article_id);
      if (!article || !aboutYes.has(q.article_id)) {
        rejected.push({ what, reason: `quote cites ${q.article_id}, unknown or not about this creator` });
      } else if (!quoteIsVerbatim(q.text, article.body)) {
        rejected.push({ what, reason: `quote not found verbatim in ${q.article_id}: "${q.text.slice(0, 80)}"` });
      } else {
        ok.push({ article_id: article.id, text: q.text.trim() });
      }
    }
    return ok;
  };

  const toIds = (refs: string[]) => refs.map((r) => byRef.get(r)!.id);
  const datesOf = (refs: string[]) => refs.map((r) => byRef.get(r)!.published_at).sort();

  const findings: Finding[] = [];
  for (const f of model.findings) {
    const what = `finding "${f.title}"`;
    const quotes = checkQuotes(f.quotes, what);
    // The quotes' articles count as citations even if the list forgot them.
    const quoteRefs = f.quotes.filter((q) => aboutYes.has(q.article_id) && byRef.has(q.article_id)).map((q) => q.article_id);
    const refs = [...new Set([...usableRefs(f.article_ids, what), ...quoteRefs])];
    if (quotes.length === 0 || refs.length === 0) {
      rejected.push({ what, reason: 'no verifiable quote from an article about this creator - dropped' });
      continue;
    }
    const dates = datesOf(refs);
    findings.push({
      type: f.type,
      label: ISSUE_TYPES[f.type].label,
      title: f.title,
      summary: f.summary,
      severity: f.severity,
      status: f.status,
      article_ids: toIds(refs),
      quotes,
      first_seen: dates[0]!,
      last_seen: dates[dates.length - 1]!,
    });
  }

  const positives: Validated['positives'] = [];
  for (const p of model.positives) {
    const what = `positive "${p.title}"`;
    const quotes = checkQuotes(p.quotes, what);
    const refs = usableRefs(p.article_ids, what);
    if (quotes.length === 0 || refs.length === 0) {
      rejected.push({ what, reason: 'no verifiable quote - dropped' });
      continue;
    }
    positives.push({ title: p.title, summary: p.summary, article_ids: toIds(refs), quotes });
  }

  const partnerships: Validated['partnerships'] = [];
  for (const p of model.partnerships) {
    const what = `partnership "${p.brand}"`;
    const refs = usableRefs(p.article_ids, what);
    const [quote] = checkQuotes([p.quote], what);
    if (refs.length === 0 && !quote) continue;
    partnerships.push({
      brand: p.brand,
      category_id: categoryIds.has(p.category_id) ? p.category_id : 'other',
      article_ids: toIds(refs.length ? refs : [p.quote.article_id]),
      quote: quote ?? null,
    });
  }

  const overview: Validated['overview'] = [];
  for (const o of model.overview) {
    const refs = usableRefs(o.article_ids, 'overview sentence');
    if (refs.length === 0) {
      rejected.push({ what: `overview: "${o.sentence.slice(0, 80)}"`, reason: 'no supporting article about this creator - dropped' });
      continue;
    }
    overview.push({ sentence: o.sentence, article_ids: toIds(refs) });
  }

  return { articles, overview, findings, positives, partnerships, notes_for_reviewer: model.notes_for_reviewer, rejected };
}
