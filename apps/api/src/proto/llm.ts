// Apelurile la model pentru prototip: `claude -p` (Claude Code, cu abonamentul utilizatorului logat pe mașină),
// fără cheie API. Promptul de sistem e al nostru (--system-prompt), fără unelte, cu răspuns structurat (--json-schema).
// Fiecare răspuns se păstrează pe disc după hash-ul cererii, ca aceeași întrebare să nu plece de două ori.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR } from "./paths";

const CACHE_DIR = join(DATA_DIR, "llm-cache");
const MODEL = process.env.PROTO_MODEL ?? "opus";
/** Efortul de gândire (low, medium, high); gol = implicitul CLI-ului. */
const EFFORT = process.env.PROTO_EFFORT ?? "";
const MAX_PARALLEL = Number(process.env.PROTO_LLM_PARALLEL ?? 4);
const TIMEOUT_MS = 180_000;

const LLM_MODE = process.env.PROTO_LLM ?? "on";
/**
 * Ce apeluri pleacă la model, după PROTO_LLM:
 * - off: niciunul (căutările rămân pe cuvinte-cheie, parsarea brief-ului e euristică);
 * - brief: doar parsarea brief-ului;
 * - campaign: campania (brief, fit, rezumat), fără căutări în clipuri: clipurile sunt deja procesate, riscul vine din
 *   verdictele și detecțiile salvate; o campanie se termină în sub un minut;
 * - on: tot, inclusiv verificarea în clipuri a condițiilor excluse.
 */
const MODES: Record<string, string[] | "all"> = { off: [], brief: ["brief"], campaign: ["brief", "fit", "summary"], on: "all" };
const allowed = MODES[LLM_MODE] ?? "all";
export const modelFor = (name: string) => allowed === "all" || allowed.includes(name);
/** Căutările în clipuri (search, scan) merg la model: doar cu PROTO_LLM=on. */
export const LLM_ENABLED = allowed === "all";
/** Măcar un tip de apel merge la model (altfel totul e local și rapid). */
export const LLM_ANY = allowed === "all" || allowed.length > 0;

let running = 0;
const waiting: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

function runClaude(system: string, prompt: string, schema: object): Promise<unknown> {
  const args = [
    "-p",
    "--output-format", "json",
    "--json-schema", JSON.stringify(schema),
    "--system-prompt", system,
    "--tools", "",
    "--model", MODEL,
    "--no-session-persistence",
    ...(EFFORT ? ["--effort", EFFORT] : []),
  ];
  return new Promise((resolve, reject) => {
    const child = spawn("claude", args, { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("claude -p: timeout"));
    }, TIMEOUT_MS);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        // la eroare de API (de exemplu limita abonamentului) motivul e în JSON-ul de pe stdout, nu pe stderr
        let reason = err.slice(0, 300);
        try {
          reason = String((JSON.parse(out) as { result?: string }).result ?? reason).slice(0, 300);
        } catch {}
        return reject(new Error(`claude -p a ieșit cu ${code}: ${reason}`));
      }
      try {
        const r = JSON.parse(out) as { is_error?: boolean; structured_output?: unknown; result?: string };
        if (r.is_error) return reject(new Error(`claude -p: ${String(r.result).slice(0, 300)}`));
        resolve(r.structured_output ?? JSON.parse(r.result ?? "null"));
      } catch (e) {
        reject(new Error(`claude -p: răspuns ilizibil (${(e as Error).message})`));
      }
    });
    child.stdin.end(prompt);
  });
}

/**
 * Un apel la model, cu răspunsul validat de `check` (de obicei un safeParse zod). Un singur retry la eroare.
 * Rezultatul valid se păstrează în cache; un rezultat eșuat nu.
 */
export async function ask<T>(name: string, system: string, prompt: string, schema: object, check: (x: unknown) => T): Promise<T> {
  const key = createHash("sha256").update(JSON.stringify([MODEL, system, prompt, schema])).digest("hex").slice(0, 32);
  const file = join(CACHE_DIR, `${name}-${key}.json`);
  if (existsSync(file)) return check(JSON.parse(readFileSync(file, "utf8")));
  if (!modelFor(name)) throw new Error(`Modelul e oprit pentru „${name}” (PROTO_LLM=${LLM_MODE}).`);
  let last: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await slot(() => runClaude(system, prompt, schema));
      const value = check(raw);
      mkdirSync(CACHE_DIR, { recursive: true });
      writeFileSync(file, JSON.stringify(raw));
      return value;
    } catch (e) {
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}
