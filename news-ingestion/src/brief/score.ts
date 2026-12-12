/**
 * Category ratings - computed here, never by the model.
 *
 * The team rule (doc/01-arhitectura.md): "numbers come from code; the LLM
 * only extracts evidence". The model's job ends at validated findings; this
 * file turns them into one score per product category. Change a weight in
 * config/categories.yaml and `npm run brief -- --rescore` recomputes every
 * stored brief without another API call.
 */
import type { Category } from './categories.js';
import { weightOf } from './categories.js';
import type { Finding, PressBrief, Rating } from './schema.js';

export const SEVERITY = { low: 0.4, medium: 1.0, high: 2.0 } as const;
export const STATUS = { alleged: 0.6, confirmed: 1.0, resolved: 0.3 } as const;
export const TIER_STRENGTH: Record<number, number> = { 1: 0.9, 2: 0.7, 3: 0.45 };
/** Days for a finding's weight to halve. A year: brands remember. */
export const HALF_LIFE_DAYS = 365;
/** Risk at which the score falls to 100/e ≈ 37. */
export const RISK_SCALE = 2.5;
/** Fewer articles about the creator than this: "insufficient", not "safe". */
export const MIN_ARTICLES = 3;

export function band(score: number): Rating['band'] {
  if (score >= 80) return 'go';
  if (score >= 60) return 'caution';
  if (score >= 40) return 'review';
  return 'avoid';
}

/** How strongly the citing outlets establish a finding: noisy-OR of tiers. */
export function sourceStrength(tiers: number[]): number {
  return 1 - tiers.reduce((miss, t) => miss * (1 - (TIER_STRENGTH[t] ?? 0.45)), 1);
}

export function recency(lastSeenIso: string, now: Date): number {
  const ageDays = Math.max(0, (now.getTime() - new Date(lastSeenIso).getTime()) / 864e5);
  return 0.5 ** (ageDays / HALF_LIFE_DAYS);
}

export function rate(
  categories: Category[],
  brief: Pick<PressBrief, 'findings' | 'partnerships' | 'coverage' | 'articles'>,
  now = new Date(),
): Rating[] {
  const tierOf = new Map(brief.articles.map((a) => [a.id, a.tier]));
  const enough = brief.coverage.about_creator >= MIN_ARTICLES;

  return categories.map((category): Rating => {
    const notes: string[] = [];
    if (category.adults_only) {
      notes.push('18+ category: a person must verify the creator is an adult and that their audience is mainly adult. This report never infers age.');
    }
    if (category.note) notes.push(category.note);
    for (const p of brief.partnerships.filter((x) => x.category_id === category.id)) {
      notes.push(`Existing partnership in this category: ${p.brand} - check exclusivity and competitor clashes.`);
    }

    if (!enough) {
      notes.unshift(
        `Only ${brief.coverage.about_creator} article(s) are about this creator - too little to rate. ` +
        'No findings here is NOT a clean record.');
      return { category_id: category.id, name: category.name, adults_only: category.adults_only, score: null, band: 'insufficient', drivers: [], notes };
    }

    const drivers: Rating['drivers'] = [];
    let risk = 0;
    let hardStop: Finding | null = null;
    for (const f of brief.findings) {
      const w = weightOf(category, f.type);
      const tiers = f.article_ids.map((id) => tierOf.get(id) ?? 3);
      const contribution = w * SEVERITY[f.severity] * STATUS[f.status] * recency(f.last_seen, now) * sourceStrength(tiers);
      if (contribution > 0) {
        risk += contribution;
        drivers.push({ finding: f.title, type: f.type, contribution: Math.round(contribution * 100) / 100 });
      }
      if (category.hard_stops.includes(f.type as never) && f.severity !== 'low' && f.status !== 'resolved') {
        hardStop ??= f;
      }
    }
    drivers.sort((a, b) => b.contribution - a.contribution);

    let score = Math.round(100 * Math.exp(-risk / RISK_SCALE));
    if (hardStop) {
      score = Math.min(score, 30);
      notes.unshift(`Hard stop for this category: "${hardStop.title}" (${hardStop.status}, ${hardStop.severity}).`);
    }
    return {
      category_id: category.id,
      name: category.name,
      adults_only: category.adults_only,
      score,
      band: band(score),
      drivers: drivers.slice(0, 4),
      notes,
    };
  });
}
