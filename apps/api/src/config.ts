// Environment variables, validated with zod (doc/01).

import { z } from "zod";

const Env = z.object({
  DATABASE_URL: z
    .string()
    .regex(/^(memory:|pglite:.+|postgres(ql)?:\/\/.+)$/, "expected memory:, pglite:<folder> or postgres://…")
    .default("pglite:./.pglite"),
  DATA_ROOT: z.string().min(1).optional(),
});

export type Config = z.infer<typeof Env>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const r = Env.safeParse(env);
  if (!r.success) {
    const issues = r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment: ${issues}`);
  }
  return r.data;
}

/** DATA_ROOT is needed only by the steps that read files; they call this. */
export function requireDataRoot(config: Config): string {
  if (!config.DATA_ROOT) throw new Error("DATA_ROOT is not set (see apps/api/.env.example).");
  return config.DATA_ROOT;
}
