/**
 * Build one creator's press brief: select articles -> ask the model ->
 * validate every citation -> compute ratings -> write data/briefs/<id>.json.
 */
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { readFile } from 'node:fs/promises';

import type { LoadedConfig } from '../config.js';
import { abs } from '../paths.js';
import { articlesFor, toClusters } from '../read.js';
import type { Entity } from '../schema.js';
import { sha256, writeCache } from '../store.js';
import type { Category } from './categories.js';
import { PROMPT_VERSION, systemPrompt, userPrompt } from './prompt.js';
import { ModelBrief, type PressBrief } from './schema.js';
import { rate } from './score.js';
import { validate, type SentArticle } from './validate.js';

/** The team's default model (claude-api skill default); override with BRIEF_MODEL. */
export const MODEL = process.env.BRIEF_MODEL?.trim() || 'claude-opus-5-5';
const ALL_TIME = 36_500;
/** List prices per million tokens, for the dry-run estimate only. */
const PRICE = { input: 4, output: 20 };

export interface BriefOptions {
  language: 'en' | 'ro';
  /** Most stories to send. */
  maxStories: number;
  /** Rough budget for all article text, in characters (~3.5 per token). */
  maxChars: number;
  /** A longer article body is cut here, and the brief records how many were. */
  maxBodyChars: number;
}

export const DEFAULT_OPTIONS: BriefOptions = {
  language: 'en',
  maxStories: 200,
  maxChars: 450_000,
  maxBodyChars: 6_000,
};

export const briefPath = (entityId: string): string => `briefs/${entityId}.json`;

export async function readBrief(entityId: string): Promise<PressBrief | null> {
  try {
    return JSON.parse(await readFile(abs(briefPath(entityId)), 'utf8')) as PressBrief;
  } catch {
    return null;
  }
}

export interface Prepared {
  entity: Entity;
  sent: SentArticle[];
  storiesAvailable: number;
  bodiesShortened: number;
  system: string;
  user: string;
  inputHash: string;
  estimate: { inputTokens: number; dollars: number };
}

/**
 * Pick what the model reads. Stories where the creator is the subject come
 * first, then by prominence, outlet tier and recency; then the chosen set is
 * put in date order, which is how a reader follows a story.
 */
export async function prepare(
  entity: Entity,
  categories: Category[],
  opts: BriefOptions,
): Promise<Prepared> {
  const clusters = toClusters(await articlesFor(entity.id, ALL_TIME));
  const ranked = [...clusters].sort((a, b) =>
    Number(b.is_primary_subject) - Number(a.is_primary_subject) ||
    b.top_prominence - a.top_prominence ||
    a.canonical.source.tier - b.canonical.source.tier ||
    b.published_at.localeCompare(a.published_at));

  const chosen: typeof ranked = [];
  let chars = 0;
  for (const c of ranked) {
    if (chosen.length >= opts.maxStories) break;
    const len = Math.min(c.canonical.body_text.length, opts.maxBodyChars);
    if (chars + len > opts.maxChars && chosen.length > 0) break;
    chosen.push(c);
    chars += len;
  }
  chosen.sort((a, b) => a.published_at.localeCompare(b.published_at));

  let bodiesShortened = 0;
  const sent: SentArticle[] = chosen.map((c, i) => {
    const a = c.canonical;
    let body = a.body_text;
    if (body.length > opts.maxBodyChars) {
      bodiesShortened++;
      // Cut at a sentence end, and say so in the text the model reads.
      const cut = body.slice(0, opts.maxBodyChars);
      body = cut.slice(0, Math.max(cut.lastIndexOf('. ') + 1, opts.maxBodyChars * 0.8)) + ' [...article continues; shortened]';
    }
    return {
      ref: `a${i + 1}`, id: a.id, url: a.canonical_url, title: a.title,
      source: a.source.name, tier: a.source.tier, published_at: a.published_at, body,
    };
  });

  const system = systemPrompt(categories, opts.language);
  const user = userPrompt(
    { display_name: entity.display_name, handle: entity.handle ?? null, aliases: entity.aliases, confidence: entity.confidence ?? null },
    sent,
  );
  const inputTokens = Math.round((system.length + user.length) / 3.5);
  return {
    entity, sent, storiesAvailable: clusters.length, bodiesShortened, system, user,
    inputHash: sha256(`${MODEL}\n${PROMPT_VERSION}\n${system}\n${user}`).slice(0, 16),
    estimate: {
      inputTokens,
      // Output: findings plus one identity line per article; thinking extra.
      dollars: (inputTokens * PRICE.input + (4_000 + sent.length * 60) * PRICE.output) / 1e6,
    },
  };
}

export class BriefError extends Error {}

/** One API call. Throws BriefError with a plain-language reason on failure. */
export async function askModel(prepared: Prepared): Promise<{ model: ModelBrief; servedBy: string; usage: PressBrief['usage'] }> {
  const client = new Anthropic();
  try {
    const stream = client.beta.messages.stream({
      model: MODEL,
      // Streaming, so a long answer for a heavily covered creator never hits
      // the SDK's non-streaming timeout. Thinking counts against this too.
      max_tokens: 64_000,
      // If the model declines, the API reruns the request on a fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'high', format: betaZodOutputFormat(ModelBrief) },
      system: prepared.system,
      messages: [{ role: 'user', content: prepared.user }],
    });
    const message = await stream.finalMessage();

    if (message.stop_reason === 'refusal') {
      throw new BriefError(`the model declined (${message.stop_details?.category ?? 'no category'}): ${message.stop_details?.explanation ?? ''}`);
    }
    if (message.stop_reason === 'max_tokens') {
      throw new BriefError('the answer was cut off at max_tokens - send fewer stories (--max-stories)');
    }
    if (!message.parsed_output) throw new BriefError('the answer did not match the brief schema');
    return {
      model: message.parsed_output,
      servedBy: message.model,
      usage: {
        input_tokens: message.usage.input_tokens,
        output_tokens: message.usage.output_tokens,
        cache_read_input_tokens: message.usage.cache_read_input_tokens ?? 0,
      },
    };
  } catch (error) {
    if (error instanceof BriefError) throw error;
    const noCredentials = error instanceof Anthropic.AuthenticationError ||
      (error instanceof Anthropic.AnthropicError && /credential|api key|apikey|auth token/i.test(error.message));
    if (noCredentials) {
      throw new BriefError('no valid Anthropic credentials - run `ant auth login`, or put ANTHROPIC_API_KEY=... in news-ingestion/.env');
    }
    if (error instanceof Anthropic.RateLimitError) throw new BriefError('rate limited by the API - wait a minute and run again');
    if (error instanceof Anthropic.BadRequestError) throw new BriefError(`the API rejected the request: ${error.message}`);
    if (error instanceof Anthropic.APIError) throw new BriefError(`API error ${error.status}: ${error.message}`);
    if (error instanceof Anthropic.AnthropicError) throw new BriefError(error.message);
    throw error;
  }
}

/** Turn a model answer into a stored brief. Pure apart from the write. */
export async function assemble(
  prepared: Prepared,
  categories: Category[],
  answer: { model: ModelBrief; servedBy: string; usage: PressBrief['usage'] },
  opts: BriefOptions,
): Promise<PressBrief> {
  const checked = validate(answer.model, prepared.sent, new Set(categories.map((c) => c.id)));
  const about = checked.articles.filter((a) => a.about_creator === 'yes');
  const dates = about.map((a) => a.published_at).sort();
  const e = prepared.entity;

  const brief: PressBrief = {
    schema_version: 1,
    entity_id: e.id,
    display_name: e.display_name,
    handle: e.handle ?? null,
    name_confidence: e.confidence ?? null,
    generated_at: new Date().toISOString(),
    model: MODEL,
    served_by: answer.servedBy,
    prompt_version: PROMPT_VERSION,
    input_hash: prepared.inputHash,
    language: opts.language,
    coverage: {
      stories_available: prepared.storiesAvailable,
      stories_sent: prepared.sent.length,
      about_creator: about.length,
      not_about_creator: checked.articles.filter((a) => a.about_creator === 'no').length,
      unclear: checked.articles.filter((a) => a.about_creator === 'unclear').length,
      bodies_shortened: prepared.bodiesShortened,
      first: dates[0] ?? null,
      last: dates[dates.length - 1] ?? null,
    },
    ...checked,
    ratings: [],
    usage: answer.usage,
  };
  brief.ratings = rate(categories, brief);
  await writeCache(briefPath(e.id), JSON.stringify(brief, null, 2) + '\n');
  return brief;
}

export async function rescoreAll(config: LoadedConfig, categories: Category[]): Promise<number> {
  let n = 0;
  for (const entity of config.entities) {
    const brief = await readBrief(entity.id);
    if (!brief) continue;
    brief.ratings = rate(categories, brief);
    await writeCache(briefPath(entity.id), JSON.stringify(brief, null, 2) + '\n');
    n++;
  }
  return n;
}
