/**
 * Text handling shared with the team's Python analysis layer.
 *
 * Every rule here mirrors tools/dataset/build.py on purpose, so a term or a
 * keyword hit means the same thing in the news data as in the video data:
 *   norm()        = build.py norm()          (doc/02: lowercase, no diacritics)
 *   TOKEN         = build.py TOKEN           r"(?u)\b[^\W\d_]{3,}\b"
 *   tfidfText()   = build.py tfidf_text()    (lowercase, ş/ţ -> ș/ț)
 *   stopWords()   = build.py stop_words()    (scikit-learn English + stopwords.txt)
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CONFIG_ROOT, MODULE_ROOT } from '../paths.js';

/** The team's Romanian/French list. Read in place: edit it there, not here. */
export const TEAM_STOPWORDS = join(MODULE_ROOT, '..', 'tools', 'dataset', 'stopwords.txt');
const ENGLISH_STOPWORDS = join(CONFIG_ROOT, 'stopwords-en.txt');

/** Lowercase, no diacritics, single spaces: the normalisation of doc/02. */
export function norm(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Python's \b[^\W\d_]{3,}\b: a run of 3+ letters not touching a letter, digit or _. */
export const TOKEN = /(?<![\p{L}\p{N}_])\p{L}{3,}(?![\p{L}\p{N}_])/gu;

export function tfidfText(text: string): string {
  return text.toLowerCase().replace(/ş/g, 'ș').replace(/ţ/g, 'ț');
}

export function tokens(text: string): string[] {
  return text.match(TOKEN) ?? [];
}

const words = (path: string): string[] =>
  readFileSync(path, 'utf8').split(/\r?\n/).map((l) => l.split('#')[0]!.trim().toLowerCase()).filter(Boolean);

let cached: Set<string> | null = null;

export function stopWords(): Set<string> {
  if (cached) return cached;
  const out = new Set<string>();
  for (const line of words(ENGLISH_STOPWORDS)) for (const w of line.split(/\s+/)) out.add(w);
  if (existsSync(TEAM_STOPWORDS)) {
    const extra = new Set<string>();
    // "într-un" gives "într", as the tokenizer does
    for (const line of words(TEAM_STOPWORDS)) for (const w of tokens(line)) extra.add(w);
    for (const w of extra) { out.add(w); out.add(norm(w)); }
  } else {
    console.warn(`signals: ${TEAM_STOPWORDS} not found - Romanian stop words not removed`);
  }
  cached = out;
  return out;
}
