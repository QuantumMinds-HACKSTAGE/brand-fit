import { z } from "zod";

// ParsedBrief, după doc/02-contracte-api-si-date.md

export const Sensitivity = z.enum(["mica", "medie", "mare"]);
export type Sensitivity = z.infer<typeof Sensitivity>;

export const LAMBDA_BY_SENSITIVITY: Record<Sensitivity, number> = {
  mica: 0.3,
  medie: 0.6,
  mare: 0.9,
};

export const RequiredCriterion = z.object({
  criterion_id: z.string().min(1),
  desired: z.string(),
  weight: z.number().min(0).max(1),
});

export const ExcludedCriterion = z.object({
  criterion_id: z.string().min(1),
  condition: z.string(),
  severity: z.number().min(0).max(1),
  hard: z.boolean(),
});

export const ParsedBrief = z.object({
  campaign_name: z.string(),
  brand: z.string().nullish(),
  audience: z
    .object({
      age_range: z.string().nullish(),
      countries: z.array(z.string()).nullish(),
      language: z.string().nullish(),
    })
    .nullish(),
  required: z.array(RequiredCriterion),
  excluded: z.array(ExcludedCriterion),
  sensitivity: Sensitivity,
  lambda: z.number().min(0).max(1),
});

export type RequiredCriterion = z.infer<typeof RequiredCriterion>;
export type ExcludedCriterion = z.infer<typeof ExcludedCriterion>;
export type ParsedBrief = z.infer<typeof ParsedBrief>;
