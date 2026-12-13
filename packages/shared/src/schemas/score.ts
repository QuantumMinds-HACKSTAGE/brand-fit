import { z } from "zod";

// ScoreResult.explanation, după doc/02-contracte-api-si-date.md

const Id = z.union([z.number(), z.string()]).transform(String);

export const FitBreakdownItem = z.object({
  criterion_id: z.string(),
  match: z.number(),
  weight: z.number(),
  video_ids: z.array(z.string()).default([]),
  /** De ce potrivirea are valoarea asta (motivul modelului sau al calculului); lipsește în scorurile vechi. */
  reason: z.string().nullish(),
});

export const OwnRisk = z.object({
  criterion_id: z.string().nullable(), // null = condiție căutată în clipuri
  condition: z.string().default(""),
  severity: z.number(),
  confidence: z.number(),
  video_ids: z.array(z.string()).default([]),
});

export const Penalty = z.object({
  neighbor_id: Id,
  w: z.number(),
  neighbor_risk: z.number(),
  delta: z.number(),
  reason: z.string(),
  video_ids: z.array(z.string()).default([]),
});

export const ScoreExplanation = z.object({
  fit_breakdown: z.array(FitBreakdownItem).default([]),
  own_risk: OwnRisk.nullish(),
  penalties: z.array(Penalty).default([]),
  text: z.string().default(""),
});

export type FitBreakdownItem = z.infer<typeof FitBreakdownItem>;
export type OwnRisk = z.infer<typeof OwnRisk>;
export type Penalty = z.infer<typeof Penalty>;
export type ScoreExplanation = z.infer<typeof ScoreExplanation>;
