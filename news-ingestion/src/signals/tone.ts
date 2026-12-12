/**
 * One press-tone note per creator, from data/analysis/article_signals.jsonl.
 *
 *   stories  the creator's SUBJECT story clusters (passing mentions say
 *            little about them), one value per cluster: its canonical
 *            article, so a story syndicated ten times counts once.
 *   value    the tone of the text around their name (`sentiment.around`),
 *            or of the whole article when the mentions carry no offsets.
 *   note     5.5 + 4.5 x mean(score), on the Romanian 1-10 scale, 1 decimal.
 *            Neutral coverage sits at 5.5.
 *   status   fewer than MIN_STORIES scored stories -> "insufficient" and no
 *            note: no coverage is not good coverage.
 *
 * Tone of the WORDS, not a verdict on the person and not a risk input
 * (CLAUDE.md, doc/04-criterii.md): a report that a creator was robbed reads
 * negative. Risk comes from the press brief and the brand's exclusions.
 */
import type { ArticleSignals, SentimentScore } from '../schema.js';

export const TONE_PARAMS = {
  min_stories: 3,
  scale: '1-10, 5.5 = neutral',
  formula: 'note = 5.5 + 4.5 * mean(sentiment score around the name), one value per subject story cluster',
} as const;

export const TONE_NOTE =
  'Tone of the words around the name in the press, not a verdict on the person and not a risk score.';

type Label = SentimentScore['label'];

export interface CreatorTone {
  /** scored: a note; insufficient: under min_stories; none: nothing analysed yet. */
  status: 'scored' | 'insufficient' | 'none';
  note: number | null;
  /** Mean sentiment score, -1..1. */
  mean: number | null;
  /** Subject story clusters with signals. */
  stories: number;
  /** Subject story clusters stored after the last `npm run signals`. */
  unscored: number;
  counts: Record<Label, number>;
}

interface ClusterLike {
  is_primary_subject: boolean;
  canonical: { id: string };
}

/** The tone value one article gives one creator. */
export function toneFor(sgl: ArticleSignals, entityId: string): SentimentScore {
  return sgl.sentiment.around[entityId] ?? sgl.sentiment.article;
}

export function creatorTone(
  clusters: ClusterLike[],
  signals: ReadonlyMap<string, ArticleSignals>,
  entityId: string,
): CreatorTone {
  const counts: Record<Label, number> = { positive: 0, negative: 0, mixed: 0, neutral: 0 };
  const scores: number[] = [];
  let unscored = 0;

  for (const c of clusters) {
    if (!c.is_primary_subject) continue;
    const sgl = signals.get(c.canonical.id);
    if (!sgl) { unscored++; continue; }
    const tone = toneFor(sgl, entityId);
    counts[tone.label]++;
    scores.push(tone.score);
  }

  const base = { stories: scores.length, unscored, counts };
  if (scores.length === 0) return { status: 'none', note: null, mean: null, ...base };
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  const rounded = Math.round(mean * 1e4) / 1e4;
  if (scores.length < TONE_PARAMS.min_stories) return { status: 'insufficient', note: null, mean: rounded, ...base };
  return { status: 'scored', note: Math.round((5.5 + 4.5 * mean) * 10) / 10, mean: rounded, ...base };
}
