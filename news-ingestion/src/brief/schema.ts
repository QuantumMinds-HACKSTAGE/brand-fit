/**
 * The two shapes of a press brief.
 *
 *   ModelBrief  what the AI is allowed to answer (structured output - the API
 *               guarantees this shape). Facts with citations, no numbers.
 *   PressBrief  what is stored in data/briefs/<entity>.json after code has
 *               checked every citation and computed every score.
 *
 * Uses zod/v4 because the Anthropic SDK's structured-output helper does; the
 * rest of the module stays on zod v3 (the package ships both).
 */
import * as z from 'zod/v4';

import { ISSUE_TYPE_IDS } from './issues.js';

const Quote = z.object({
  article_id: z.string().describe('The id attribute of the <article> the quote is copied from, e.g. "a7".'),
  text: z.string().describe('A short passage copied EXACTLY, character for character, from that article (10-40 words). Never paraphrase or translate.'),
});

export const ModelBrief = z.object({
  identity: z.array(z.object({
    article_id: z.string(),
    about_creator: z.enum(['yes', 'no', 'unclear']).describe(
      'yes = the article is about THIS creator (the online creator described in <creator>). ' +
      'no = it is about a different person who shares the name, or the name is used as an ordinary word. ' +
      'unclear = cannot tell from the text.'),
    reason: z.string().describe('One short sentence: what in the article decides it.'),
  })).describe('One entry for EVERY article provided, in order.'),

  overview: z.array(z.object({
    sentence: z.string(),
    article_ids: z.array(z.string()).describe('Articles that support this sentence. Only articles marked about_creator = yes.'),
  })).describe('3 to 8 plain sentences a brand manager should read first: who this creator is in the press, what they are known for, and the most important issues. Neutral tone. No scores, no advice.'),

  findings: z.array(z.object({
    type: z.enum(ISSUE_TYPE_IDS),
    title: z.string().describe('Under 12 words, factual.'),
    summary: z.string().describe('2-3 sentences: what happened, according to whom, and how it ended if known.'),
    severity: z.enum(['low', 'medium', 'high']).describe(
      'For a brand associating with them. low = minor/embarrassing; medium = would draw criticism to a sponsor; high = a sponsor would likely be dragged into it.'),
    status: z.enum(['alleged', 'confirmed', 'resolved']).describe(
      'alleged = claims, accusations, investigations, denials, rumours. confirmed = admitted by the creator, a court/regulator decision, or reported as fact by several outlets. resolved = cleared, dropped, apologised for and settled.'),
    article_ids: z.array(z.string()),
    quotes: z.array(Quote).describe('1-3 verbatim quotes that show the issue.'),
  })).describe('Each distinct issue once, merging coverage of the same event. Empty if there are none - that is a valid answer.'),

  positives: z.array(z.object({
    title: z.string(),
    summary: z.string(),
    article_ids: z.array(z.string()),
    quotes: z.array(Quote),
  })).describe('Charity, awards, education, public-interest work, well-received campaigns.'),

  partnerships: z.array(z.object({
    brand: z.string(),
    category_id: z.string().describe('One of the category ids listed in <categories>, or "other".'),
    article_ids: z.array(z.string()),
    quote: Quote,
  })).describe('Brands they have worked with or promoted, as reported.'),

  notes_for_reviewer: z.array(z.string()).describe('Anything a human should double-check: ambiguous identities, one-source claims, contradictions between outlets.'),
});
export type ModelBrief = z.infer<typeof ModelBrief>;

/* ---- stored form ------------------------------------------------------ */

export interface ArticleRef {
  ref: string;              // a1, a2 ... as the model saw it
  id: string;               // store article id
  url: string;
  title: string;
  source: string;
  tier: number;
  published_at: string;
}

export interface ValidQuote { article_id: string; text: string }

export interface Finding {
  type: string;
  label: string;
  title: string;
  summary: string;
  severity: 'low' | 'medium' | 'high';
  status: 'alleged' | 'confirmed' | 'resolved';
  article_ids: string[];      // store ids
  quotes: ValidQuote[];
  first_seen: string;
  last_seen: string;
}

export interface Rating {
  category_id: string;
  name: string;
  adults_only: boolean;
  /** null when there is too little coverage to rate. */
  score: number | null;
  band: 'go' | 'caution' | 'review' | 'avoid' | 'insufficient';
  drivers: { finding: string; type: string; contribution: number }[];
  notes: string[];
}

export interface PressBrief {
  schema_version: 1;
  entity_id: string;
  display_name: string;
  handle: string | null;
  name_confidence: string | null;
  generated_at: string;
  model: string;
  served_by: string;
  prompt_version: string;
  input_hash: string;
  language: string;
  coverage: {
    stories_available: number;
    stories_sent: number;
    about_creator: number;
    not_about_creator: number;
    unclear: number;
    bodies_shortened: number;
    first: string | null;
    last: string | null;
  };
  articles: (ArticleRef & { about_creator: 'yes' | 'no' | 'unclear'; reason: string })[];
  overview: { sentence: string; article_ids: string[] }[];
  findings: Finding[];
  positives: { title: string; summary: string; article_ids: string[]; quotes: ValidQuote[] }[];
  partnerships: { brand: string; category_id: string; article_ids: string[]; quote: ValidQuote | null }[];
  ratings: Rating[];
  notes_for_reviewer: string[];
  /** What code threw out of the model's answer, and why. Kept for audit. */
  rejected: { what: string; reason: string }[];
  usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens: number };
}
