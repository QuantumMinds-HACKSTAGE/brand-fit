/**
 * `npm run ui` - the local inspector.
 *
 * A small HTTP server on localhost so you can see what the store holds, add
 * a creator, and watch a live search run stage by stage.
 *
 * Why a local server rather than a static page: searching means fetching
 * from publishers and running the pipeline, which only this process can do.
 * The page is a thin client over the same read helpers Data Processing
 * uses, so what you see here is exactly what they get.
 *
 * Binds to 127.0.0.1 only. There is no auth, and it can WRITE (adding a
 * creator edits config/entities.yaml, searching ingests articles), so it
 * must not be exposed. Flags:
 *   --port <n>   default 4321
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { loadConfig, type LoadedConfig } from '../config.js';
import { SeenIndex } from '../index/seen.js';
import { ingestOne, type Stage } from '../pipeline/ingest.js';
import { initStore } from '../store.js';
import { join } from 'node:path';
import { configFile, STORE_ROOT } from '../paths.js';
import { Entity, TIER_WEIGHT, type Entity as EntityT } from '../schema.js';
import {
  articlesFor,
  recentFeed,
  sideChannelCounts,
  storeSize,
  toClusters,
} from '../read.js';
import { siteSearch } from '../adapters/search.js';
import { pollFeed, emptyCursor } from '../adapters/rss.js';
import { matchEntry, needlesFor, urlIndexFor, urlIndexSummary } from '../adapters/sitemap.js';
import { searchPage, searchTermsFor } from '../adapters/sitepage.js';
import { existsSync } from 'node:fs';
import { loadCategories } from '../brief/categories.js';
import { BriefError, DEFAULT_OPTIONS, askModel, assemble, prepare, readBrief } from '../brief/generate.js';
import { applyNameChanges, validateName } from '../names.js';
import { configureNet, survivePeerDisconnects } from '../pipeline/net.js';
import { removeEntityArticles } from '../remove.js';
import { analysisFile } from '../paths.js';
import type { ArticleSignals } from '../schema.js';
import { buildSignals } from '../signals/build.js';
import { TONE_NOTE, TONE_PARAMS, creatorTone } from '../signals/tone.js';

// ANTHROPIC_API_KEY for the brief may live in news-ingestion/.env (git-ignored).
if (existsSync('.env')) process.loadEnvFile('.env');

// Someone is watching the screen: wait briefly for a dropped connection,
// then report it, instead of the backfill's half hour.
configureNet({ offlineMaxWaitMs: 20_000 });

/** One brief at a time: each is a paid API call of a minute or more. */
const briefsInFlight = new Set<string>();
/** Creators with a live search running: their stories must not be removed mid-run. */
const searchesInFlight = new Set<string>();

/** "No window": far enough back to cover anything a search page returns. */
const ALL_TIME_DAYS = 36_500;

const args = process.argv.slice(2);
const port = Number(args[args.indexOf('--port') + 1] ?? process.env.UI_PORT ?? 4321);

const PAGE = fileURLToPath(new URL('../ui/app.html', import.meta.url));

await initStore();
let config: LoadedConfig = await loadConfig();
const index = new SeenIndex();

/* ------------------------------------------------------------------ *
 * helpers
 * ------------------------------------------------------------------ */

const json = (res: ServerResponse, status: number, body: unknown): void => {
  // After a stream has started (or the browser has gone) a second response
  // would throw inside the handler and take the whole server down.
  if (res.headersSent || res.writableEnded || res.destroyed) return;
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
};

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 64 * 1024) throw new Error('request body too large');
    chunks.push(chunk as Buffer);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

/** kebab-case id from a display name, diacritics folded. */
const slugify = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);

/* ------------------------------------------------------------------ *
 * entity creation - appends to config/entities.yaml
 * ------------------------------------------------------------------ */

/**
 * Appends a creator to the reviewed roster file.
 *
 * YAML is emitted by hand rather than re-serialized from a parse, so the
 * file's comments - which carry the rules about real people and tabloid
 * tiers - survive. Every value is quoted, so a name with a colon or a
 * quote in it cannot break the file or inject sibling keys.
 */
async function appendEntity(entity: EntityT): Promise<void> {
  const q = (v: string): string => `'${v.replace(/'/g, "''")}'`;
  const list = (vals: string[]): string => `[${vals.map(q).join(', ')}]`;

  const block = [
    '',
    `  # Added from the local UI on ${new Date().toISOString().slice(0, 10)}.`,
    `  - id: ${entity.id}`,
    `    display_name: ${q(entity.display_name)}`,
    `    kind: ${entity.kind}`,
    ...(entity.confidence ? [`    confidence: ${entity.confidence}`] : []),
    `    aliases: ${list(entity.aliases)}`,
    `    query_terms: ${list(entity.query_terms)}`,
    `    requires_context: ${list(entity.requires_context)}`,
    '',
  ].join('\n');

  const current = await readFile(configFile.entities, 'utf8');
  await writeFile(configFile.entities, `${current.replace(/\s*$/, '')}\n${block}`, 'utf8');
  config = await loadConfig();
}

/* ------------------------------------------------------------------ *
 * routes
 * ------------------------------------------------------------------ */

async function overview(): Promise<unknown> {
  const signals = await signalsById();
  const entities = [];
  for (const entity of config.entities) {
    // The whole store, not a window: search pages bring in older coverage.
    const articles = await articlesFor(entity.id, ALL_TIME_DAYS);
    const clusters = toClusters(articles);
    entities.push({
      id: entity.id,
      display_name: entity.display_name,
      kind: entity.kind,
      handle: entity.handle ?? null,
      has_brief: existsSync(join(STORE_ROOT, 'briefs', `${entity.id}.json`)),
      confidence: entity.confidence ?? null,
      aliases: entity.aliases,
      articles: articles.length,
      clusters: clusters.length,
      subject_clusters: clusters.filter((c) => c.is_primary_subject).length,
      latest: clusters[0]?.published_at ?? null,
      tone: creatorTone(clusters, signals, entity.id),
    });
  }

  // Creators with coverage first. At 48 names, roster order buries the only
  // rows worth looking at under forty empty ones. The empty rows still
  // matter - they are the module asking for a real press name - so they are
  // kept, just not in the way.
  entities.sort((a, b) =>
    b.subject_clusters - a.subject_clusters ||
    b.clusters - a.clusters ||
    a.display_name.localeCompare(b.display_name, 'ro'),
  );

  const [side, size, urlIndex] = await Promise.all([
    sideChannelCounts(), storeSize(), urlIndexSummary(),
  ]);
  const stats = index.stats();

  return {
    entities,
    tone: { ...TONE_PARAMS, note: TONE_NOTE, signals_built_at: await signalsBuiltAt() },
    store: { ...stats, ...side, ...size },
    sources: {
      total: config.sources.length,
      byTier: {
        1: config.sources.filter((s) => s.tier === 1).length,
        2: config.sources.filter((s) => s.tier === 2).length,
        3: config.sources.filter((s) => s.tier === 3).length,
      },
      feeds: config.sources.reduce((n, s) => n + s.rss.length, 0),
      searchable: config.sources.filter((s) => s.search_feed).length,
      urlIndex,
      list: config.sources.map((s) => ({
        id: s.id, name: s.name, tier: s.tier, lang: s.lang,
        feeds: s.rss.length, searchable: Boolean(s.search_feed),
        weight: TIER_WEIGHT[s.tier],
      })),
    },
  };
}

/**
 * Live search for one creator, streamed as Server-Sent Events.
 *
 * Three discovery passes, all through the same pipeline:
 *   1. the sitemap URL index - 60 days of every source's article URLs,
 *      matched on slug and title. Cached by the backfill, so for a creator
 *      added a moment ago this answers in seconds; a source with no fresh
 *      cache is walked on the spot, which takes longer and says so.
 *   2. every source with a working search feed (full-text, finds mentions
 *      the slug does not show)
 *   3. every RSS feed, for what was published in the last few hours
 */
/** The browser closed the search (tab closed, reload, server link lost). */
class ClientGone extends Error {}

async function liveSearch(
  res: ServerResponse,
  entity: EntityT,
  opts: { days: number; rss: boolean },
): Promise<void> {
  // Stop asking publishers for pages nobody is waiting for.
  let gone = false;
  res.on('close', () => { gone = true; });
  const alive = (): void => { if (gone) throw new ClientGone(); };

  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });

  const send = (event: string, data: unknown): void => {
    if (gone || res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  searchesInFlight.add(entity.id);
  res.on('close', () => searchesInFlight.delete(entity.id));
  const runId = `ui-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  const tally = { discovered: 0, stored: 0, subject: 0, passing: 0, duplicate: 0, noMatch: 0, quarantined: 0, failed: 0 };

  const window = { since: new Date(Date.now() - opts.days * 864e5), until: new Date() };

  const ingest = async (url: string, from: string): Promise<void> => {
    alive();
    const outcome = await ingestOne(url, {
      runId, config, index, skipMedia: true,
      onStage: (stage: Stage, detail: string) => send('stage', { stage, detail, url }),
    });

    switch (outcome.kind) {
      case 'stored': {
        tally.stored++;
        const a = outcome.article;
        const subject = a.relevance.is_primary_subject;
        if (subject) tally.subject++; else tally.passing++;
        send('article', {
          from,
          title: a.title,
          url: a.canonical_url,
          source: a.source.name,
          tier: a.source.tier,
          published_at: a.published_at,
          is_primary_subject: subject,
          prominence: a.relevance.top_prominence,
          cluster_id: a.dedup.cluster_id,
          copies: outcome.clusterMembers + 1,
          word_count: a.quality.word_count,
        });
        break;
      }
      case 'duplicate': tally.duplicate++; send('skip', { why: 'already stored', url }); break;
      case 'no_entity_match': tally.noMatch++; send('skip', { why: 'no creator mentioned', url }); break;
      case 'quarantined': tally.quarantined++; send('skip', { why: `quarantined: ${outcome.reason}`, url }); break;
      case 'failed':
        tally.failed++;
        send('error', { stage: outcome.stage, message: outcome.error, url });
        break;
    }
    send('tally', tally);
  };

  const needles = needlesFor([entity]);

  try {
    // --- pass 1: the sitemap url index ----------------------------------
    send('phase', {
      name: 'archive',
      detail: `${config.sources.length} source(s), last ${opts.days} days, ` +
        `matching ${needles.map((n) => n.needle).join(', ')}`,
    });
    for (const source of config.sources) {
      alive();
      try {
        const { entries, fromCache } = await urlIndexFor(source, opts.days, {
          maxAgeMs: 24 * 60 * 60 * 1000,
          onProgress: (line) => send('log', { text: `  walking ${line}` }),
        });
        const hits = entries.filter((entry) => matchEntry(entry, needles).length > 0);
        tally.discovered += hits.length;
        if (hits.length > 0 || !fromCache) {
          send('log', {
            text: `${source.name}: ${hits.length} of ${entries.length} url(s) name them` +
              (fromCache ? '' : ' (walked now)'),
          });
        }
        for (const hit of hits) await ingest(hit.url, source.name);
      } catch (error) {
        if (error instanceof ClientGone) throw error;
        send('error', {
          stage: 'discover',
          message: error instanceof Error ? error.message : String(error),
          url: source.name,
        });
      }
    }

    // --- pass 1b: each outlet's own search (full text, any date) --------
    const pageSources = config.sources.filter((src) => src.search_page);
    const terms = searchTermsFor(entity);
    send('phase', {
      name: 'site search',
      detail: `${pageSources.length} outlet(s) asked for ${terms.join(', ')}`,
    });
    await Promise.all(pageSources.map(async (source) => {
      try {
        let total = 0;
        for (const term of terms) {
          const seenUrls = new Set<string>();
          // Three pages here; `npm run backfill` goes as deep as results last.
          for (let page = 1; page <= 3; page++) {
            alive();
            const result = await searchPage(source, term, page, seenUrls);
            if (result.urls.length === 0) break;
            total += result.urls.length;
            tally.discovered += result.urls.length;
            for (const found of result.urls) { seenUrls.add(found); await ingest(found, source.name); }
            if (!result.hasMore) break;
          }
        }
        if (total > 0) send('log', { text: `${source.name}: ${total} search result(s) checked` });
      } catch (error) {
        if (error instanceof ClientGone) throw error;
        const message = error instanceof Error ? error.message : String(error);
        // An outlet that forbids crawling its search is not an error to show.
        if (!/robots/i.test(message)) send('error', { stage: 'discover', message, url: source.name });
      }
    }));

    // --- pass 2: search feeds -------------------------------------------
    const searchable = config.sources.filter((s) => s.search_feed);
    send('phase', {
      name: 'search',
      detail: `${searchable.length} searchable source(s) x ${entity.query_terms.length} term(s)`,
    });

    for (const source of searchable) {
      for (const term of entity.query_terms) {
        alive();
        send('log', { text: `searching ${source.name} for ${term}` });
        try {
          const items = await siteSearch(source, entity, term, window);
          tally.discovered += items.length;
          send('log', { text: `  ${items.length} result(s) in the last ${opts.days} days` });
          for (const item of items) await ingest(item.url, source.name);
        } catch (error) {
          if (error instanceof ClientGone) throw error;
          send('error', {
            stage: 'discover',
            message: error instanceof Error ? error.message : String(error),
            url: source.name,
          });
        }
      }
    }

    // --- pass 3: live feeds ---------------------------------------------
    if (opts.rss) {
      const jobs = config.sources.flatMap((s) => s.rss.map((url) => ({ source: s, url })));
      send('phase', { name: 'feeds', detail: `${jobs.length} live feed(s)` });

      for (const job of jobs) {
        alive();
        send('log', { text: `polling ${job.source.name}` });
        try {
          // A fresh cursor on purpose: the UI should look at everything the
          // feed currently carries, not only what changed since last poll.
          const result = await pollFeed(job.source, job.url, emptyCursor());
          if (result.error) {
            send('error', { stage: 'discover', message: result.error, url: job.source.name });
            continue;
          }
          // This search is for ONE creator, so only items whose title or
          // slug names them are worth a fetch. (The always-on `npm run live`
          // loop still fetches everything; it has every creator to check.)
          const named = result.items.filter(
            (item) => matchEntry({ url: item.url, date: null, title: item.title }, needles).length > 0,
          );
          tally.discovered += named.length;
          if (named.length > 0) {
            send('log', { text: `  ${named.length} of ${result.items.length} item(s) name them` });
          }
          for (const item of named) await ingest(item.url, job.source.name);
        } catch (error) {
          if (error instanceof ClientGone) throw error;
          send('error', {
            stage: 'discover',
            message: error instanceof Error ? error.message : String(error),
            url: job.source.name,
          });
        }
      }
    }

    send('done', tally);
  } catch (error) {
    if (error instanceof ClientGone) {
      console.log(`  search for ${entity.id} stopped: the browser disconnected (stored articles are kept)`);
      return;
    }
    send('error', {
      stage: 'persist',
      message: error instanceof Error ? error.message : String(error),
      url: '',
    });
    send('done', tally);
  } finally {
    res.end();
  }
}

/* ------------------------------------------------------------------ *
 * signals (data/analysis/article_signals.jsonl), re-read when it changes
 * ------------------------------------------------------------------ */

let signalsCache: { mtime: number; byId: Map<string, ArticleSignals> } | null = null;

async function signalsById(): Promise<Map<string, ArticleSignals>> {
  try {
    const { mtimeMs } = await stat(join(STORE_ROOT, analysisFile.signals));
    if (signalsCache?.mtime !== mtimeMs) {
      const text = await readFile(join(STORE_ROOT, analysisFile.signals), 'utf8');
      const byId = new Map<string, ArticleSignals>();
      for (const line of text.split('\n')) {
        if (!line) continue;
        try { const sgl = JSON.parse(line) as ArticleSignals; byId.set(sgl.article_id, sgl); } catch { /* torn line */ }
      }
      signalsCache = { mtime: mtimeMs, byId };
    }
    return signalsCache!.byId;
  } catch {
    return new Map(); // not built yet: `npm run signals`
  }
}

async function signalsBuiltAt(): Promise<string | null> {
  try { return (await stat(join(STORE_ROOT, analysisFile.signals))).mtime.toISOString(); } catch { return null; }
}

/**
 * One rebuild at a time. The file is rebuilt whole (IDF depends on every
 * article), about 4 s per thousand articles; a second click joins the first.
 */
let signalsBuild: Promise<Awaited<ReturnType<typeof buildSignals>>> | null = null;
function rebuildSignals(): Promise<Awaited<ReturnType<typeof buildSignals>>> {
  signalsBuild ??= buildSignals(config).finally(() => { signalsBuild = null; });
  return signalsBuild;
}

/** What a card shows: this creator's salience and the tone around their name. */
function cardSignals(sgl: ArticleSignals | undefined, entityId: string): unknown {
  if (!sgl) return null;
  const tone = sgl.sentiment.around[entityId] ?? sgl.sentiment.article;
  return {
    salience: sgl.tfidf.salience[entityId] ?? 0,
    tone: { label: tone.label, score: tone.score, around_name: Boolean(sgl.sentiment.around[entityId]) },
    evidence: [
      ...Object.keys(tone.terms.negative).map((w) => `-${w}`),
      ...Object.keys(tone.terms.positive).map((w) => `+${w}`),
    ].slice(0, 6),
    top_terms: sgl.tfidf.top_terms.slice(0, 5).map((t) => t.term),
  };
}

/* ------------------------------------------------------------------ *
 * server
 * ------------------------------------------------------------------ */

const server = createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url ?? '/', `http://localhost:${port}`);
    const path = url.pathname;

    try {
      if (req.method === 'GET' && (path === '/' || path === '/index.html')) {
        const html = await readFile(PAGE, 'utf8');
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end(html);
        return;
      }

      if (req.method === 'GET' && path === '/api/overview') {
        json(res, 200, await overview());
        return;
      }

      if (req.method === 'GET' && path === '/api/clusters') {
        const entityId = url.searchParams.get('entity');
        const days = Number(url.searchParams.get('days') ?? ALL_TIME_DAYS);
        if (!entityId || !config.entityById.has(entityId)) {
          json(res, 400, { error: 'unknown entity' });
          return;
        }
        const clusters = toClusters(await articlesFor(entityId, days));
        const signals = await signalsById();
        json(res, 200, {
          entity: config.entityById.get(entityId),
          // Over the window shown, so it matches the cards below it.
          tone: creatorTone(clusters, signals, entityId),
          clusters: clusters.map((c) => ({
            cluster_id: c.cluster_id,
            is_primary_subject: c.is_primary_subject,
            top_prominence: c.top_prominence,
            published_at: c.published_at,
            outlets: c.outlets,
            copies: c.members.length,
            canonical: {
              id: c.canonical.id,
              title: c.canonical.title,
              dek: c.canonical.dek,
              excerpt: c.canonical.excerpt,
              url: c.canonical.canonical_url,
              source: c.canonical.source,
              published_at: c.canonical.published_at,
              word_count: c.canonical.quality.word_count,
              is_opinion: c.canonical.quality.is_opinion,
              is_paywalled: c.canonical.quality.is_paywalled,
              ingest_status: c.canonical.ingest_status,
              mentions: c.canonical.mentions.filter((m) => m.entity_id === entityId),
              images: c.canonical.images,
              signals: cardSignals(signals.get(c.canonical.id), entityId),
            },
            members: c.members.map((m) => ({
              title: m.title, url: m.canonical_url, source: m.source,
              published_at: m.published_at,
            })),
          })),
        });
        return;
      }

      if (req.method === 'POST' && path === '/api/signals') {
        // Sentiment + TF-IDF for every stored article (local, no API, no
        // cost), then the note of the creator asked about.
        const entityId = url.searchParams.get('entity');
        const built = await rebuildSignals();
        const signals = await signalsById();
        const tone = entityId && config.entityById.has(entityId)
          ? creatorTone(toClusters(await articlesFor(entityId, ALL_TIME_DAYS)), signals, entityId)
          : null;
        json(res, 200, { ...built, tone });
        return;
      }

      if (req.method === 'DELETE' && path === '/api/articles') {
        // "Remove stories": moves every stored story of one creator to
        // data/unmatched/ (kept, not deleted) - see src/remove.ts.
        const entityId = url.searchParams.get('entity') ?? '';
        if (!config.entityById.has(entityId)) { json(res, 404, { error: `unknown creator "${entityId}"` }); return; }
        if (searchesInFlight.has(entityId)) { json(res, 409, { error: 'a search for this creator is running - wait for it to finish' }); return; }
        if (briefsInFlight.has(entityId)) { json(res, 409, { error: 'a brief for this creator is being generated - wait for it to finish' }); return; }
        const result = await removeEntityArticles(config, index, entityId);
        console.log(`  removed ${result.moved} stored record(s) of ${entityId} -> data/unmatched/${entityId}.jsonl`);
        // The analysis still lists the moved stories; refresh it in the background.
        void rebuildSignals().catch((error: unknown) => console.log(`  signals rebuild failed: ${String(error)}`.slice(0, 160)));
        json(res, 200, result);
        return;
      }

      if (req.method === 'GET' && path === '/api/feed') {
        json(res, 200, { events: await recentFeed(50) });
        return;
      }

      if (req.method === 'POST' && path === '/api/entities') {
        const body = (await readBody(req)) as Record<string, unknown>;
        const displayName = String(body.display_name ?? '').trim();
        if (displayName.length < 2) {
          json(res, 400, { error: 'display_name is required' });
          return;
        }
        const id = slugify(displayName);
        if (!id) { json(res, 400, { error: 'name produced an empty id' }); return; }
        if (config.entityById.has(id)) {
          json(res, 409, { error: `"${id}" is already tracked` });
          return;
        }

        const extraAliases = Array.isArray(body.aliases)
          ? body.aliases.map((a) => String(a).trim()).filter((a) => a.length >= 2)
          : [];
        const context = Array.isArray(body.requires_context)
          ? body.requires_context.map((c) => String(c).trim()).filter(Boolean)
          : [];

        const candidate = {
          id,
          display_name: displayName,
          kind: ['artist', 'influencer', 'band'].includes(String(body.kind))
            ? String(body.kind)
            : 'influencer',
          aliases: [...new Set([displayName, ...extraAliases])],
          query_terms: [`"${displayName}"`],
          requires_context: context,
          // Typed by a person who knows how the press writes the name.
          confidence: 'confirmed',
          enabled: true,
        };

        const parsed = Entity.safeParse(candidate);
        if (!parsed.success) {
          json(res, 400, { error: parsed.error.issues.map((i) => i.message).join('; ') });
          return;
        }

        await appendEntity(parsed.data);
        json(res, 201, { entity: parsed.data });
        return;
      }

      if (path === '/api/brief') {
        const entityId = url.searchParams.get('entity') ?? '';
        const entity = config.entityById.get(entityId);
        if (!entity) { json(res, 404, { error: `unknown creator "${entityId}"` }); return; }
        const categories = await loadCategories();

        if (req.method === 'GET') {
          const brief = await readBrief(entityId);
          const prepared = await prepare(entity, categories, DEFAULT_OPTIONS);
          json(res, 200, {
            brief,
            pending: briefsInFlight.has(entityId),
            // What a (re)build would cost, so the button can say it.
            next: {
              stories_sent: prepared.sent.length,
              stories_available: prepared.storiesAvailable,
              dollars: Math.round(prepared.estimate.dollars * 100) / 100,
              up_to_date: brief?.input_hash === prepared.inputHash,
            },
          });
          return;
        }
        if (req.method === 'POST') {
          if (briefsInFlight.has(entityId)) { json(res, 409, { error: 'already generating this brief' }); return; }
          const prepared = await prepare(entity, categories, DEFAULT_OPTIONS);
          if (prepared.sent.length === 0) { json(res, 400, { error: 'nothing stored for this creator yet - search the press first' }); return; }
          briefsInFlight.add(entityId);
          try {
            const answer = await askModel(prepared);
            json(res, 200, { brief: await assemble(prepared, categories, answer, DEFAULT_OPTIONS) });
          } catch (error) {
            json(res, error instanceof BriefError ? 502 : 500, { error: error instanceof Error ? error.message : String(error) });
          } finally {
            briefsInFlight.delete(entityId);
          }
          return;
        }
      }

      if (req.method === 'POST' && path === '/api/names') {
        const body = (await readBody(req)) as Record<string, unknown>;
        const handle = String(body.handle ?? '').replace(/^@/, '').trim().toLowerCase();
        if (!config.entities.some((e) => e.handle === handle)) { json(res, 404, { error: `no tracked creator @${handle}` }); return; }
        const raw = body.name;
        const name = raw === null || raw === '-' ? null : raw === 'clear' ? 'clear' : String(raw ?? '').trim();
        if (typeof name === 'string' && name !== 'clear') {
          const problem = validateName(name);
          if (problem) { json(res, 400, { error: problem }); return; }
        }
        const result = await applyNameChanges([{ handle, name }]);
        config = result.config;
        json(res, 200, { rematched: result.rematched });
        return;
      }

      if (req.method === 'GET' && path === '/api/search') {
        const entityId = url.searchParams.get('entity');
        const entity = entityId ? config.entityById.get(entityId) : undefined;
        if (!entity) { json(res, 400, { error: 'unknown entity' }); return; }
        await liveSearch(res, entity, {
          days: Number(url.searchParams.get('days') ?? 60),
          rss: url.searchParams.get('rss') !== '0',
        });
        return;
      }

      json(res, 404, { error: 'not found' });
    } catch (error) {
      json(res, 500, { error: error instanceof Error ? error.message : String(error) });
    }
  })();
});

// The inspector must outlive any one bad request.
process.on('unhandledRejection', (error) => {
  console.log(`  unhandled: ${error instanceof Error ? error.message : String(error)}`.slice(0, 160));
});
// ...and any one publisher hanging up mid-download (src/pipeline/net.ts).
survivePeerDisconnects();

// A brief can take a couple of minutes; Node's default request timeout is 5.
server.requestTimeout = 15 * 60 * 1000;

server.listen(port, '127.0.0.1', () => {
  console.log(`\nBrandFit news inspector\n`);
  console.log(`  http://127.0.0.1:${port}\n`);
  console.log(`  ${config.entities.length} creator(s) · ${config.sources.length} trusted source(s) ·`
    + ` ${config.sources.reduce((n, s) => n + s.rss.length, 0)} feed(s)`);
  console.log(`  localhost only, no auth, and it can write - do not expose it\n`);
  console.log(`  Ctrl+C to stop\n`);
});

const shutdown = (): void => {
  server.close();
  index.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
