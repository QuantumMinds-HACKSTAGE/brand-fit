/**
 * THE CONTRACT.
 *
 * This file is the integration surface between our module and the rest of
 * BrandFit. The UI and the Data Processing module (graph / cluster / CAZIER)
 * read files shaped by these schemas and never call our code.
 *
 * Rules for changing anything in here:
 *   1. Additive change (new optional field) -> fine, same SCHEMA_VERSION.
 *   2. Anything else (rename, type change, new required field) -> bump
 *      SCHEMA_VERSION and tell the Data Processing team in the same commit.
 *      Old records keep their old version number; readers switch on it.
 *
 * Validation happens on WRITE, never on read. A malformed record must never
 * reach disk, so every consumer can trust the files without defensive parsing.
 */
import { z } from 'zod';

export const SCHEMA_VERSION = 1 as const;

const Iso = z.string().datetime({ offset: true });

/* ------------------------------------------------------------------ *
 * Sources - the trusted allowlist (config/sources.yaml)
 * ------------------------------------------------------------------ */

/**
 * Tier is a TRUST WEIGHT, not a ranking of quality or taste.
 *   1 = wires and national press of record
 *   2 = established trade / entertainment press
 *   3 = niche, regional or specialist outlets with a named editor
 * Anything not in sources.yaml is untrusted and gets quarantined.
 */
export const SourceTier = z.union([z.literal(1), z.literal(2), z.literal(3)]);
export type SourceTier = z.infer<typeof SourceTier>;

/** Risk weight handed to Data Processing. Tunable without touching code. */
export const TIER_WEIGHT: Record<SourceTier, number> = { 1: 1.0, 2: 0.75, 3: 0.4 };

/** How often the live poller revisits a source, by tier. */
export const TIER_POLL_MS: Record<SourceTier, number> = {
  1: 2 * 60_000,
  2: 5 * 60_000,
  3: 15 * 60_000,
};

export const SourceConfig = z.object({
  id: z.string().regex(/^[a-z0-9_-]+$/),
  name: z.string().min(1),
  /** Registrable domains. Matched via public-suffix list, never substring. */
  domains: z.array(z.string().min(3)).min(1),
  tier: SourceTier,
  lang: z.string().length(2),
  country: z.string().length(2),
  rss: z.array(z.string().url()).default([]),
  sitemap: z.string().url().optional(),
  enabled: z.boolean().default(true),
});
export type SourceConfig = z.infer<typeof SourceConfig>;

export const SourcesFile = z.object({ sources: z.array(SourceConfig).min(1) });

/** The denormalized slice of a source that gets stamped onto each article. */
export const ArticleSource = z.object({
  id: z.string(),
  name: z.string(),
  domain: z.string(),
  tier: SourceTier,
  lang: z.string(),
  country: z.string(),
});

/* ------------------------------------------------------------------ *
 * Entities - the tracked influencers / artists (config/entities.yaml)
 * ------------------------------------------------------------------ */

export const Entity = z.object({
  id: z.string().regex(/^[a-z0-9_-]+$/),
  display_name: z.string().min(1),
  kind: z.enum(['artist', 'influencer', 'band']),
  /** Every written form to match in body text, incl. diacritic variants. */
  aliases: z.array(z.string().min(2)).min(1),
  /** Terms sent to the discovery API. Usually quoted full names. */
  query_terms: z.array(z.string().min(2)).min(1),
  /**
   * Disambiguators. A short alias collides with common words, so a match
   * only counts when one of these terms also appears in the article.
   */
  requires_context: z.array(z.string()).default([]),
  managed_by: z.string().optional(),
  enabled: z.boolean().default(true),
});
export type Entity = z.infer<typeof Entity>;

export const EntitiesFile = z.object({ entities: z.array(Entity).min(1) });

/* ------------------------------------------------------------------ *
 * The Article record - one JSON object per line in data/articles/
 * ------------------------------------------------------------------ */

/**
 * Where in the article the creator is mentioned. Offsets index into
 * `body_text` so the risk engine can score the SENTENCE around a name
 * instead of the whole document - an article that mentions the artist in
 * paragraph 14 is not a story about the artist.
 */
export const Mention = z.object({
  entity_id: z.string(),
  /** The alias exactly as written in the text. */
  surface: z.string(),
  offsets: z.array(z.tuple([z.number().int().nonnegative(), z.number().int().positive()])),
  count: z.number().int().positive(),
  /** True when the name appears in the title or first ~2 sentences. */
  in_headline: z.boolean(),
});
export type Mention = z.infer<typeof Mention>;

export const ArticleImage = z.object({
  media_id: z.string().regex(/^[0-9a-f]{64}$/),
  role: z.enum(['lead', 'inline']),
  /** Store-relative, forward slashes, stable across machines. */
  path: z.string(),
  mime: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  bytes: z.number().int().positive(),
  alt: z.string().nullable(),
  credit: z.string().nullable(),
  source_url: z.string().url(),
});
export type ArticleImage = z.infer<typeof ArticleImage>;

/**
 * Syndication collapse. The most important thing this module gives the risk
 * engine: 40 outlets reprinting one wire story is ONE event, not 40.
 */
export const Dedup = z.object({
  /** 64-bit simhash of body shingles, lowercase hex. */
  simhash: z.string().regex(/^[0-9a-f]{16}$/),
  /** Shared by every near-duplicate. Count clusters, not articles. */
  cluster_id: z.string(),
  /** Earliest member from the lowest tier number wins. */
  is_canonical_in_cluster: z.boolean(),
  /**
   * Estimated Jaccard similarity to the best cluster match, 0..1.
   * 1 for a brand-new story. See pipeline/neardup.ts for why this is
   * Jaccard and not a simhash Hamming distance.
   */
  similarity_to_canonical: z.number().min(0).max(1),
});

export const Quality = z.object({
  /** 0..1. Extraction is not binary - record how sure we are. */
  extraction_confidence: z.number().min(0).max(1),
  word_count: z.number().int().nonnegative(),
  is_paywalled: z.boolean(),
  /** Opinion pieces must not carry the same risk weight as reporting. */
  is_opinion: z.boolean(),
});

/** Everything needed to answer a "why is this artist flagged" question. */
export const Provenance = z.object({
  adapter: z.string(),
  http_status: z.number().int(),
  /** Store-relative path to the gzipped original HTML in raw/. */
  raw_path: z.string().nullable(),
  run_id: z.string(),
  fetched_at: Iso,
});

export const Article = z.object({
  /** sha256(canonical_url). Stable primary key across re-runs. */
  id: z.string().regex(/^[0-9a-f]{64}$/),
  schema_version: z.literal(SCHEMA_VERSION),

  entity_ids: z.array(z.string()).min(1),
  mentions: z.array(Mention).min(1),

  canonical_url: z.string().url(),
  /** The URL we actually fetched, before redirect/canonical resolution. */
  fetched_url: z.string().url(),
  source: ArticleSource,

  title: z.string().min(1),
  dek: z.string().nullable(),
  excerpt: z.string(),
  /** Plain text. The only field the risk engine reads for language analysis. */
  body_text: z.string(),
  authors: z.array(z.string()).default([]),

  /** ALWAYS UTC with offset. The time axis for every trend and spike. */
  published_at: Iso,
  modified_at: Iso.nullable(),
  ingested_at: Iso,
  lang: z.string().length(2),

  images: z.array(ArticleImage).default([]),
  dedup: Dedup,
  quality: Quality,
  provenance: Provenance,

  /**
   * ok              - full text extracted
   * partial         - headline/date good, body thin (usually a paywall)
   * extract_failed  - metadata only; still useful as a timestamped signal
   */
  ingest_status: z.enum(['ok', 'partial', 'extract_failed']),
});
export type Article = z.infer<typeof Article>;

/* ------------------------------------------------------------------ *
 * Side channels - nothing is ever dropped silently
 * ------------------------------------------------------------------ */

/** Matched a query but the source is not on the allowlist. Reviewable. */
export const QuarantinedItem = z.object({
  url: z.string().url(),
  domain: z.string(),
  title: z.string().nullable(),
  entity_ids: z.array(z.string()),
  reason: z.enum(['domain_not_allowlisted', 'source_disabled', 'robots_disallowed']),
  discovered_at: Iso,
  run_id: z.string(),
});
export type QuarantinedItem = z.infer<typeof QuarantinedItem>;

/** A pipeline stage threw. Replayable with `npm run retry-dlq`. */
export const DeadLetter = z.object({
  url: z.string().url(),
  stage: z.enum([
    'canonicalize', 'trust', 'seen', 'fetch',
    'extract', 'neardup', 'match', 'media', 'persist',
  ]),
  error: z.string(),
  attempts: z.number().int().positive(),
  failed_at: Iso,
  run_id: z.string(),
});
export type DeadLetter = z.infer<typeof DeadLetter>;

/** One line appended to data/index/feed.jsonl. The UI tails this file. */
export const FeedEvent = z.object({
  article_id: z.string(),
  entity_ids: z.array(z.string()),
  cluster_id: z.string(),
  is_new_cluster: z.boolean(),
  title: z.string(),
  source_id: z.string(),
  tier: SourceTier,
  published_at: Iso,
  appended_at: Iso,
  /** Where the full record lives, store-relative. */
  article_path: z.string(),
});
export type FeedEvent = z.infer<typeof FeedEvent>;
