/**
 * Stage 06 - near-duplicate detection. THE STAGE THAT MATTERS MOST.
 *
 * Syndication is the default state of entertainment news: one label
 * statement becomes 40 near-identical articles within six hours. Ship those
 * as 40 independent rows and every downstream risk score inflates by an
 * order of magnitude on volume alone, while the graph module clusters noise
 * instead of signal. Downstream counts CLUSTERS. We count articles.
 *
 * ---------------------------------------------------------------------
 * WHY NOT PLAIN SIMHASH + HAMMING <= 3
 *
 * That is the textbook recipe, and it is wrong for this corpus. Measured on
 * the fixtures (a wire story and a real-shaped reprint of it):
 *
 *   metric                     reprint   unrelated articles
 *   simhash/3-gram, Hamming      14          24 - 35
 *   simhash/unigram, Hamming      7          24 - 33
 *   Jaccard over 3-grams       0.586       0.000 - 0.014
 *
 * Hamming <= 3 misses the reprint entirely. Retuning it to ~20 would catch
 * it, but 14-vs-24 is a thin margin to hang every downstream risk score on.
 * Syndicated copy is lightly rewritten - a changed word moves three shingles
 * - so bit-level distance degrades fast on short articles.
 *
 * Jaccard over 3-gram shingles separates the same pair by two orders of
 * magnitude. So the decision is made on Jaccard, estimated with a 64-value
 * MinHash signature stored in the index (K=64 estimated 0.609 against an
 * exact 0.586 - ample for a 0.35 threshold sitting in a dead zone).
 *
 * simhash is still computed and stored: it is the article's stable
 * fingerprint, a cheap pre-filter, and useful to Data Processing.
 * ---------------------------------------------------------------------
 */
import { createHash } from 'node:crypto';

import type { SeenIndex, ClusterMember } from '../index/seen.js';

/** Estimated Jaccard at or above which two bodies are "the same story". */
export const CLUSTER_THRESHOLD = 0.35;

/** Coarse pre-filter before the Jaccard check. Generous on purpose. */
export const SIMHASH_PREFILTER = 24;

export const MINHASH_K = 64;
const SHINGLE_SIZE = 3;

/**
 * Normalize hard before shingling. Syndicated copies differ in punctuation,
 * casing and diacritics far more often than in wording, and Romanian copy
 * routinely drops diacritics altogether.
 */
function tokenize(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function shingleSet(text: string): Set<string> {
  const tokens = tokenize(text);
  const out = new Set<string>();
  for (let i = 0; i + SHINGLE_SIZE <= tokens.length; i++) {
    out.add(tokens.slice(i, i + SHINGLE_SIZE).join(' '));
  }
  // Paywalled stubs can be shorter than one shingle; fall back to words so
  // they still get a usable signature instead of all colliding on empty.
  if (out.size === 0) for (const token of tokens) out.add(token);
  return out;
}

/* ------------------------------------------------------------------ *
 * simhash - the stored fingerprint
 * ------------------------------------------------------------------ */

export function simhash(text: string): string {
  const features = shingleSet(text);
  const weights = new Array<number>(64).fill(0);

  for (const feature of features) {
    const h = createHash('sha1').update(feature).digest().readBigUInt64BE(0);
    for (let bit = 0; bit < 64; bit++) {
      const isSet = ((h >> BigInt(bit)) & 1n) === 1n;
      weights[bit] = (weights[bit] ?? 0) + (isSet ? 1 : -1);
    }
  }

  let value = 0n;
  for (let bit = 0; bit < 64; bit++) {
    if ((weights[bit] ?? 0) > 0) value |= 1n << BigInt(bit);
  }
  return value.toString(16).padStart(16, '0');
}

export function hamming(a: string, b: string): number {
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let count = 0;
  while (x) {
    x &= x - 1n;
    count++;
  }
  return count;
}

/* ------------------------------------------------------------------ *
 * MinHash - what the clustering decision actually uses
 * ------------------------------------------------------------------ */

/**
 * K independent min-hashes via the standard (a + i*b) trick over one sha1,
 * so a signature costs one digest per shingle rather than K.
 *
 * The fraction of positions where two signatures agree is an unbiased
 * estimate of the Jaccard similarity of their shingle sets.
 */
export function minhash(text: string): number[] {
  const signature = new Array<number>(MINHASH_K).fill(0xffffffff);

  for (const shingle of shingleSet(text)) {
    const digest = createHash('sha1').update(shingle).digest();
    const a = digest.readUInt32BE(0);
    const b = digest.readUInt32BE(4) | 1; // odd, so it is coprime with 2^32

    for (let i = 0; i < MINHASH_K; i++) {
      const h = (a + Math.imul(i, b)) >>> 0;
      if (h < (signature[i] ?? 0xffffffff)) signature[i] = h;
    }
  }
  return signature;
}

export const encodeSignature = (signature: number[]): string => signature.join(',');

export const decodeSignature = (encoded: string): number[] =>
  encoded.split(',').map(Number);

/** Estimated Jaccard similarity of the two underlying shingle sets. */
export function estimateJaccard(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let equal = 0;
  for (let i = 0; i < a.length; i++) if (a[i] === b[i]) equal++;
  return equal / a.length;
}

/* ------------------------------------------------------------------ *
 * cluster assignment
 * ------------------------------------------------------------------ */

export interface ClusterAssignment {
  simhash: string;
  signature: number[];
  cluster_id: string;
  is_canonical_in_cluster: boolean;
  /** Estimated Jaccard against the best match. 1 for a brand-new story. */
  similarity_to_canonical: number;
  existing_members: number;
}

/**
 * Two-stage match: a generous simhash pre-filter, then the Jaccard decision.
 *
 * `tier` and `publishedAt` decide canonicality - lower tier number wins, and
 * within a tier the earlier timestamp wins. A new article can therefore take
 * canonicality from a tier-3 blog that happened to be indexed first, which
 * is exactly what should happen when the wire copy shows up second.
 */
export function assignCluster(
  bodyText: string,
  tier: number,
  publishedAt: string,
  index: SeenIndex,
): ClusterAssignment {
  const hash = simhash(bodyText);
  const signature = minhash(bodyText);
  const members = index.allForClustering();

  let best: { member: ClusterMember; similarity: number } | null = null;

  for (const member of members) {
    // Stage A: cheap bit-level pre-filter, wide enough not to lose anything.
    if (hamming(hash, member.simhash) > SIMHASH_PREFILTER) continue;

    // Stage B: the actual decision.
    const similarity = estimateJaccard(signature, decodeSignature(member.minhash));
    if (similarity >= CLUSTER_THRESHOLD && (best === null || similarity > best.similarity)) {
      best = { member, similarity };
    }
  }

  if (!best) {
    return {
      simhash: hash,
      signature,
      cluster_id: `syn-${hash.slice(0, 8)}`,
      is_canonical_in_cluster: true,
      similarity_to_canonical: 1,
      existing_members: 0,
    };
  }

  const clusterId = best.member.cluster_id;
  const inCluster = members.filter((m) => m.cluster_id === clusterId);

  const representative = inCluster.reduce((a, b) => {
    if (a.tier !== b.tier) return a.tier < b.tier ? a : b;
    return a.published_at <= b.published_at ? a : b;
  });

  const beatsRepresentative =
    tier < representative.tier ||
    (tier === representative.tier && publishedAt < representative.published_at);

  return {
    simhash: hash,
    signature,
    cluster_id: clusterId,
    is_canonical_in_cluster: beatsRepresentative,
    similarity_to_canonical: Number(best.similarity.toFixed(3)),
    existing_members: inCluster.length,
  };
}
