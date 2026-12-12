import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

import { CONFIG_ROOT } from '../paths.js';
import { ISSUE_TYPES, type IssueType } from './issues.js';

const IssueId = z.enum(Object.keys(ISSUE_TYPES) as [IssueType, ...IssueType[]]);

const Category = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  name: z.string(),
  adults_only: z.boolean().default(false),
  note: z.string().optional(),
  weights: z.record(IssueId, z.number().min(0).max(4)).default({}),
  hard_stops: z.array(IssueId).default([]),
});
export type Category = z.infer<typeof Category>;

export async function loadCategories(): Promise<Category[]> {
  const raw = parseYaml(await readFile(join(CONFIG_ROOT, 'categories.yaml'), 'utf8')) as unknown;
  const parsed = z.object({ categories: z.array(Category).min(1) }).parse(raw);
  const ids = new Set<string>();
  for (const c of parsed.categories) {
    if (ids.has(c.id)) throw new Error(`categories.yaml: duplicate id "${c.id}"`);
    ids.add(c.id);
  }
  return parsed.categories;
}

export function weightOf(category: Category, type: string): number {
  const override = (category.weights as Record<string, number | undefined>)[type];
  if (override !== undefined) return override;
  return (ISSUE_TYPES as Record<string, { weight: number }>)[type]?.weight ?? 1;
}
