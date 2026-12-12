/**
 * TF-IDF, computed the way the team's topic labels are (build.py step_topics):
 *
 *   TfidfVectorizer(token_pattern=TOKEN, stop_words=stop_words(),
 *                   ngram_range=(1, 2), min_df=3, max_df=0.5,
 *                   sublinear_tf=True, lowercase=False)   # smooth_idf, l2
 *
 *   tf  = 1 + ln(count)                 idf = ln((1 + n) / (1 + df)) + 1
 *   vector = tf * idf, then scaled to unit length
 *
 * Stop words are removed BEFORE bigrams are formed, as scikit-learn does.
 * One document per syndication cluster, so 40 reprints of one story do not
 * make its words look common.
 *
 * Two outputs per article:
 *   top_terms  - its 10 heaviest terms, over the pruned vocabulary
 *                (min_df / max_df), exactly comparable with build.py's
 *   salience   - per creator: how much of the article's TF-IDF weight sits
 *                on that creator's name (aliases, unigrams and bigrams),
 *                over the full vocabulary. 0 = not there; higher = the
 *                name carries more of the text. The norm of the article
 *                vector projected onto the name terms, so it is 0..1 and
 *                does not drop when a creator has many spellings.
 */
import { stopWords, tfidfText, tokens } from './text.js';

export const TFIDF_PARAMS = {
  token_pattern: String.raw`(?u)\b[^\W\d_]{3,}\b`,
  ngram_range: [1, 2],
  min_df: 3,
  max_df: 0.5,
  sublinear_tf: true,
  smooth_idf: true,
  norm: 'l2',
  top_terms: 10,
} as const;

/** Unigrams then bigrams, after stop-word removal. */
export function terms(text: string): string[] {
  const stop = stopWords();
  const kept = tokens(tfidfText(text)).filter((t) => !stop.has(t));
  const out = [...kept];
  for (let i = 0; i + 1 < kept.length; i++) out.push(`${kept[i]} ${kept[i + 1]}`);
  return out;
}

export class Corpus {
  readonly n: number;
  private readonly df = new Map<string, number>();

  constructor(docs: Iterable<string[]>) {
    let n = 0;
    for (const doc of docs) {
      n++;
      for (const t of new Set(doc)) this.df.set(t, (this.df.get(t) ?? 0) + 1);
    }
    this.n = n;
  }

  idf(term: string): number {
    return Math.log((1 + this.n) / (1 + (this.df.get(term) ?? 0))) + 1;
  }

  /** In the pruned vocabulary build.py would keep (min_df, max_df). */
  inVocab(term: string): boolean {
    const df = this.df.get(term) ?? 0;
    return df >= TFIDF_PARAMS.min_df && df <= TFIDF_PARAMS.max_df * this.n;
  }

  /** Unit-length sublinear TF-IDF vector; `keep` restricts the vocabulary. */
  vector(docTerms: string[], keep: (t: string) => boolean = () => true): Map<string, number> {
    const counts = new Map<string, number>();
    for (const t of docTerms) if (keep(t)) counts.set(t, (counts.get(t) ?? 0) + 1);
    const vec = new Map<string, number>();
    let sq = 0;
    for (const [t, c] of counts) {
      const w = (1 + Math.log(c)) * this.idf(t);
      vec.set(t, w);
      sq += w * w;
    }
    const len = Math.sqrt(sq) || 1;
    for (const [t, w] of vec) vec.set(t, w / len);
    return vec;
  }
}

export function topTerms(vec: Map<string, number>, n = TFIDF_PARAMS.top_terms): { term: string; weight: number }[] {
  return [...vec.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n)
    .map(([term, weight]) => ({ term, weight: round4(weight) }));
}

/** The creator's name as TF-IDF terms: every alias, unigrams and bigrams. */
export function nameTerms(aliases: string[]): Set<string> {
  const out = new Set<string>();
  for (const alias of aliases) for (const t of terms(alias.replace(/^@/, ''))) out.add(t);
  return out;
}

export function salience(vec: Map<string, number>, name: Set<string>): number {
  let sq = 0;
  for (const t of name) { const w = vec.get(t); if (w) sq += w * w; }
  return round4(Math.sqrt(sq));
}

/** build.py rnd(x, 4). */
export const round4 = (x: number): number => Math.round(x * 1e4) / 1e4;
