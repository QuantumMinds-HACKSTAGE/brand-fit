/**
 * Lexicon sentiment, local and deterministic - no model, no API, no cost.
 *
 * Word lists: config/sentiment.txt (same format as the team's
 * tools/dataset/lexicons.txt). Matching runs on norm() text, so it ignores
 * case and diacritics, with the same word boundaries as build.py.
 *
 *   negation  a positive word within 4 words after "nu / fără / not / ..."
 *             in the same clause counts as half a negative; a negated
 *             negative word ("nu a fost condamnat") counts as neither -
 *             not being convicted is not praise.
 *   score     positive = pos / (pos + neg + 2), negative = neg / (pos + neg + 2),
 *             score = positive - negative, in (-1, 1). The +2 keeps one word
 *             from producing a confident verdict.
 *   label     fewer than 2 sentiment words -> neutral (too little to say);
 *             score >= 0.25 positive, <= -0.25 negative; both sides with
 *             2+ words each -> mixed; else neutral.
 *
 * It measures the tone of the TEXT. A crime report is negative whoever it
 * is about; that is why the per-creator score reads only the sentences
 * around the creator's name.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CONFIG_ROOT } from '../paths.js';
import { round4 } from './tfidf.js';
import { norm } from './text.js';

export const SENTIMENT_FILE = join(CONFIG_ROOT, 'sentiment.txt');
export const SENTIMENT_PARAMS = {
  negation_window: 4, // "nu a fost un succes": Romanian auxiliaries push the word 4 back
  negated_positive_weight: 0.5,
  prior: 2,
  min_hits: 2,
  threshold: 0.25,
} as const;

type Polarity = 'positive' | 'negative';
interface Entry { words: string[]; prefix: boolean; polarity: Polarity }

export interface Lexicon {
  /** By first word: phrases and exact words, longest first. */
  exact: Map<string, Entry[]>;
  /** Single-word prefixes ("acuz" for acuz*). */
  prefixes: Map<string, Entry>;
  maxPrefix: number;
  negation: Set<string>;
  size: number;
}

export function loadLexicon(path = SENTIMENT_FILE): Lexicon {
  const lex: Lexicon = { exact: new Map(), prefixes: new Map(), maxPrefix: 0, negation: new Set(), size: 0 };
  const seen = new Map<string, Polarity>();
  let section: string | null = null;

  for (const raw of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('[') && line.endsWith(']')) { section = line.slice(1, -1).trim(); continue; }
    const t = norm(line);
    if (section === 'negation') { lex.negation.add(t); continue; }
    if (section !== 'positive' && section !== 'negative') continue;

    const clash = seen.get(t);
    if (clash && clash !== section) throw new Error(`sentiment.txt: "${line}" is both ${clash} and ${section}`);
    if (clash) continue;
    seen.set(t, section);
    lex.size++;

    const prefix = t.endsWith('*');
    const words = (prefix ? t.slice(0, -1) : t).split(/[^a-z0-9]+/).filter(Boolean);
    const entry: Entry = { words, prefix, polarity: section };
    if (prefix && words.length === 1) {
      lex.prefixes.set(words[0]!, entry);
      lex.maxPrefix = Math.max(lex.maxPrefix, words[0]!.length);
    } else {
      const list = lex.exact.get(words[0]!) ?? [];
      list.push(entry);
      list.sort((a, b) => b.words.length - a.words.length);
      lex.exact.set(words[0]!, list);
    }
  }
  return lex;
}

export interface Sentiment {
  positive: number;
  negative: number;
  score: number;
  label: 'positive' | 'negative' | 'neutral' | 'mixed';
  pos_hits: number;
  neg_hits: number;
  words: number;
  terms: { positive: Record<string, number>; negative: Record<string, number> };
}

/** Words with clause breaks: punctuation ends a negation's reach. */
function wordsAndBreaks(text: string): { word: string; clause: number }[] {
  const out: { word: string; clause: number }[] = [];
  let clause = 0;
  for (const m of norm(text).matchAll(/[a-z0-9]+|[.!?;:,()"]/g)) {
    if (/^[a-z0-9]/.test(m[0])) out.push({ word: m[0], clause });
    else clause++;
  }
  return out;
}

function matchAt(lex: Lexicon, ws: { word: string }[], i: number): { entry: Entry; len: number } | null {
  const w = ws[i]!.word;
  for (const e of lex.exact.get(w) ?? []) {
    const n = e.words.length;
    if (i + n > ws.length) continue;
    let ok = true;
    for (let k = 1; k < n; k++) {
      const cand = ws[i + k]!.word;
      const want = e.words[k]!;
      if (k === n - 1 && e.prefix ? !cand.startsWith(want) : cand !== want) { ok = false; break; }
    }
    if (ok) return { entry: e, len: n };
  }
  for (let L = Math.min(w.length, lex.maxPrefix); L >= 2; L--) {
    const e = lex.prefixes.get(w.slice(0, L));
    if (e) return { entry: e, len: 1 };
  }
  return null;
}

export function sentiment(text: string, lex: Lexicon): Sentiment {
  const ws = wordsAndBreaks(text);
  const P = SENTIMENT_PARAMS;
  let pos = 0;
  let neg = 0;
  const posTerms = new Map<string, number>();
  const negTerms = new Map<string, number>();

  for (let i = 0; i < ws.length; i++) {
    const hit = matchAt(lex, ws, i);
    if (!hit) continue;
    const surface = ws.slice(i, i + hit.len).map((x) => x.word).join(' ');
    let negated = false;
    for (let k = Math.max(0, i - P.negation_window); k < i; k++) {
      if (ws[k]!.clause === ws[i]!.clause && lex.negation.has(ws[k]!.word)) negated = true;
    }
    if (hit.entry.polarity === 'positive') {
      if (negated) { neg += P.negated_positive_weight; negTerms.set(`not ${surface}`, (negTerms.get(`not ${surface}`) ?? 0) + 1); }
      else { pos += 1; posTerms.set(surface, (posTerms.get(surface) ?? 0) + 1); }
    } else if (!negated) {
      neg += 1; negTerms.set(surface, (negTerms.get(surface) ?? 0) + 1);
    }
    i += hit.len - 1;
  }

  const denom = pos + neg + P.prior;
  const positive = pos / denom;
  const negative = neg / denom;
  const score = positive - negative;
  const label: Sentiment['label'] =
    pos + neg < P.min_hits ? 'neutral'
      : score >= P.threshold ? 'positive'
        : score <= -P.threshold ? 'negative'
          : pos >= 2 && neg >= 2 ? 'mixed' : 'neutral';

  const top = (m: Map<string, number>): Record<string, number> =>
    Object.fromEntries([...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8));

  return {
    positive: round4(positive),
    negative: round4(negative),
    score: round4(score),
    label,
    pos_hits: round4(pos),
    neg_hits: round4(neg),
    words: ws.length,
    terms: { positive: top(posTerms), negative: top(negTerms) },
  };
}
