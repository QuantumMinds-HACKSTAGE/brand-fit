/**
 * ingestOne() - the module, in nine stages.
 *
 * Both discovery paths (API backfill, RSS live) funnel through this exact
 * function. The adapters differ; this does not.
 *
 * Every stage name appears in its log line AND in the dead-letter record,
 * so a failure says precisely where it died without a stack trace.
 */
import type { LoadedConfig } from '../config.js';
import type { SeenIndex } from '../index/seen.js';
import {
  SCHEMA_VERSION,
  type Article,
  type SourceConfig,
} from '../schema.js';
import {
  appendFeedEvent,
  deadLetter,
  quarantine,
  writeArticle,
  writeRaw,
} from '../store.js';
import { articlesPath } from '../paths.js';

import { normalizeUrl, resolveCanonical } from './url.js';
import { fetchArticle, RobotsDisallowed } from './fetch.js';
import { classifyError, isTransient, type FailureKind } from './net.js';
import { extract } from './extract.js';
import { assignCluster, encodeSignature } from './neardup.js';
import { matchEntities, entityIdsOf, relevanceOf } from './match.js';
import { downloadImages } from './media.js';

export type Stage =
  | 'canonicalize' | 'trust' | 'seen' | 'fetch'
  | 'extract' | 'neardup' | 'match' | 'media' | 'persist';

export interface IngestContext {
  runId: string;
  config: LoadedConfig;
  index: SeenIndex;
  /** Skip image downloads. Backfills of 60 days are much faster without. */
  skipMedia?: boolean;
  onStage?: (stage: Stage, detail: string) => void;
}

export type IngestOutcome =
  | { kind: 'stored'; article: Article; paths: string[]; clusterMembers: number }
  | { kind: 'duplicate'; id: string; url: string }
  | { kind: 'no_entity_match'; url: string; wordCount: number }
  | { kind: 'quarantined'; url: string; reason: string }
  | {
      kind: 'failed'; url: string; stage: Stage; error: string;
      /** Network, timeout, 5xx, or a site cooling down: worth retrying later. */
      transient: boolean; errorKind: FailureKind;
    };

/**
 * Saved HTML standing in for a live fetch.
 *
 * Not a test hack - this is the path that `retry-dlq` and any future
 * re-extraction over raw/ both take. Keeping stage 04 swappable is why raw/
 * is worth storing in the first place: improving the extractor must never
 * mean re-crawling 60 days of news.
 */
export interface PreFetched {
  html: string;
  finalUrl: string;
  status: number;
}

export async function ingestOne(
  inputUrl: string,
  ctx: IngestContext,
  prefetched?: PreFetched,
): Promise<IngestOutcome> {
  const log = (stage: Stage, detail: string) => ctx.onStage?.(stage, detail);
  let stage: Stage = 'canonicalize';

  try {
    /* -------- 01 canonicalize (pure, no network) -------- */
    const normalized = normalizeUrl(inputUrl);
    log('canonicalize', `${normalized.url}  id=${normalized.id.slice(0, 12)}`);

    /* -------- 02 trust -------- */
    stage = 'trust';
    const source: SourceConfig | null = ctx.config.trustedSource(normalized.url);
    if (!source) {
      const domain = (() => {
        try { return new URL(normalized.url).hostname; } catch { return 'unparseable'; }
      })();
      await quarantine({
        url: normalized.url,
        domain,
        title: null,
        entity_ids: [],
        reason: 'domain_not_allowlisted',
        discovered_at: new Date().toISOString(),
        run_id: ctx.runId,
      });
      log('trust', `QUARANTINED ${domain} is not on the allowlist`);
      return { kind: 'quarantined', url: normalized.url, reason: 'domain_not_allowlisted' };
    }
    log('trust', `${source.id} (tier ${source.tier}, ${source.lang})`);

    /* -------- 03 seen -------- */
    stage = 'seen';
    if (ctx.index.has(normalized.id)) {
      log('seen', 'already stored - zero network spend');
      return { kind: 'duplicate', id: normalized.id, url: normalized.url };
    }
    log('seen', 'new');

    /* -------- 04 fetch -------- */
    stage = 'fetch';
    const fetched = prefetched ?? (await fetchArticle(normalized.url));
    log(
      'fetch',
      prefetched
        ? `from saved HTML, ${(fetched.html.length / 1024).toFixed(0)} KB (no network)`
        : `HTTP ${fetched.status}, ${(fetched.html.length / 1024).toFixed(0)} KB`,
    );

    // The publisher's own canonical beats ours, so the id can change here.
    const canonical = resolveCanonical(fetched.html, fetched.finalUrl);
    if (canonical.changed && ctx.index.has(canonical.id)) {
      log('seen', 'rel=canonical points at an article we already have');
      return { kind: 'duplicate', id: canonical.id, url: canonical.url };
    }
    const rawRelPath = await writeRaw(canonical.id, fetched.html);

    /* -------- 05 extract -------- */
    stage = 'extract';
    const extracted = await extract(fetched.html, canonical.url);
    const wordCount = extracted.bodyText.split(/\s+/).filter(Boolean).length;
    if (!extracted.title) throw new Error('no title could be extracted');
    log(
      'extract',
      `"${extracted.title.slice(0, 60)}" ${wordCount}w conf=${extracted.confidence}` +
      `${extracted.isPaywalled ? ' PAYWALLED' : ''}${extracted.isOpinion ? ' OPINION' : ''}`,
    );

    /* -------- 07 match (before dedup: no point clustering what we discard) -------- */
    stage = 'match';
    const mentions = matchEntities(
      extracted.bodyText,
      extracted.title,
      ctx.config.entityById.values(),
    );
    if (mentions.length === 0) {
      log('match', 'no tracked creator mentioned - discarded');
      return { kind: 'no_entity_match', url: canonical.url, wordCount };
    }
    const entityIds = entityIdsOf(mentions);
    const relevance = relevanceOf(mentions);
    log(
      'match',
      mentions
        .map(
          (m) =>
            `${m.entity_id}:"${m.surface}"x${m.count} ` +
            `at${(m.first_offset_ratio * 100).toFixed(0)}% p=${m.prominence}` +
            `${m.in_headline ? ' HEADLINE' : ''}${m.is_primary ? ' PRIMARY' : ' passing'}`,
        )
        .join(' | ') +
        (relevance.is_primary_subject
          ? ''
          : '  -> NOT the subject, stored as passing mention'),
    );

    /* -------- 06 neardup -------- */
    stage = 'neardup';
    const publishedAt = extracted.publishedAt ?? new Date().toISOString();
    const cluster = assignCluster(extracted.bodyText, source.tier, publishedAt, ctx.index);
    log(
      'neardup',
      `simhash=${cluster.simhash} cluster=${cluster.cluster_id} ` +
      (cluster.existing_members === 0
        ? 'NEW story'
        : `joins ${cluster.existing_members} existing (jaccard ${cluster.similarity_to_canonical})` +
          `${cluster.is_canonical_in_cluster ? ', becomes canonical' : ''}`),
    );

    /* -------- 08 media -------- */
    stage = 'media';
    const images = ctx.skipMedia ? [] : await downloadImages(extracted.images, source.name);
    log('media', ctx.skipMedia ? 'skipped' : `${images.length} image(s) stored`);

    /* -------- 09 persist -------- */
    stage = 'persist';
    const now = new Date().toISOString();

    const ingestStatus: Article['ingest_status'] =
      wordCount === 0 ? 'extract_failed'
      : extracted.isPaywalled || extracted.confidence < 0.5 ? 'partial'
      : 'ok';

    const article: Article = {
      id: canonical.id,
      schema_version: SCHEMA_VERSION,
      entity_ids: entityIds,
      mentions,
      canonical_url: canonical.url,
      fetched_url: fetched.finalUrl,
      source: {
        id: source.id,
        name: source.name,
        domain: new URL(canonical.url).hostname,
        tier: source.tier,
        lang: extracted.lang ?? source.lang,
        country: source.country,
      },
      title: extracted.title,
      dek: extracted.dek,
      excerpt: extracted.bodyText.slice(0, 280).trim(),
      body_text: extracted.bodyText,
      authors: extracted.authors,
      published_at: publishedAt,
      modified_at: extracted.modifiedAt,
      ingested_at: now,
      lang: (extracted.lang ?? source.lang).slice(0, 2),
      images,
      relevance,
      dedup: {
        simhash: cluster.simhash,
        cluster_id: cluster.cluster_id,
        is_canonical_in_cluster: cluster.is_canonical_in_cluster,
        similarity_to_canonical: cluster.similarity_to_canonical,
      },
      quality: {
        extraction_confidence: extracted.confidence,
        word_count: wordCount,
        is_paywalled: extracted.isPaywalled,
        is_opinion: extracted.isOpinion,
      },
      provenance: {
        adapter: prefetched ? 'replay' : 'manual',
        http_status: fetched.status,
        raw_path: rawRelPath,
        run_id: ctx.runId,
        fetched_at: now,
      },
      ingest_status: ingestStatus,
    };

    // writeArticle() validates with zod. A malformed record never reaches disk.
    const paths = await writeArticle(article);

    ctx.index.record({
      id: article.id,
      canonical_url: article.canonical_url,
      simhash: article.dedup.simhash,
      minhash: encodeSignature(cluster.signature),
      cluster_id: article.dedup.cluster_id,
      source_id: source.id,
      tier: source.tier,
      published_at: article.published_at,
    });

    // This append IS the notification to the UI and Data Processing.
    await appendFeedEvent({
      article_id: article.id,
      entity_ids: article.entity_ids,
      cluster_id: article.dedup.cluster_id,
      is_new_cluster: cluster.existing_members === 0,
      title: article.title,
      source_id: source.id,
      tier: source.tier,
      published_at: article.published_at,
      appended_at: now,
      article_path: articlesPath(entityIds[0] ?? 'unknown', article.published_at),
    });

    log('persist', `${paths.join(', ')}  status=${ingestStatus}`);
    return { kind: 'stored', article, paths, clusterMembers: cluster.existing_members };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    if (error instanceof RobotsDisallowed) {
      await quarantine({
        url: normalizeUrl(inputUrl).url,
        domain: new URL(inputUrl).hostname,
        title: null,
        entity_ids: [],
        reason: 'robots_disallowed',
        discovered_at: new Date().toISOString(),
        run_id: ctx.runId,
      });
      return { kind: 'quarantined', url: inputUrl, reason: 'robots_disallowed' };
    }

    const errorKind = classifyError(error);
    const transient = isTransient(errorKind);

    // Anything past stage 03 goes to the DLQ. Nothing is lost silently.
    await deadLetter({
      url: inputUrl,
      stage,
      error: message,
      error_kind: errorKind,
      attempts: 1,
      failed_at: new Date().toISOString(),
      run_id: ctx.runId,
    }).catch(() => undefined);

    return { kind: 'failed', url: inputUrl, stage, error: message, transient, errorKind };
  }
}
