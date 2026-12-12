// Fallback-ul extrem din 06-frontend.md: NEXT_PUBLIC_DEMO_CACHE=true.
// Fiecare operație primește răspunsul salvat de scripts/exportDemoCache.ts în public/demo_cache/:
//   {NumeOperatie}.{var1=val1_var2=val2}.json   (variabilele nevide, sortate alfabetic)
//   {NumeOperatie}.json                          (fallback, fără variabile)
// Conținutul fișierului: { "data": ... } (rezultatul GraphQL).
// Subscription-ul Activity se reia din Activity.json după mutația RunMonitoring:
//   [{ "delayMs": 800, "data": { "monitoringEvents": { ... } } }, ...]

import { makeErrorResult, makeResult, type Exchange, type Operation, type OperationResult } from "@urql/core";
import type { DocumentNode, ExecutionResult } from "graphql";
import { filter, make, merge, mergeMap, pipe, share, takeUntil, type Source } from "wonka";

const BASE = "/demo_cache";

export function operationName(doc: DocumentNode) {
  for (const d of doc.definitions) if (d.kind === "OperationDefinition" && d.name) return d.name.value;
  return "anonymous";
}

export function variablesKey(vars: Record<string, unknown> | undefined) {
  return Object.keys(vars ?? {})
    .filter((k) => vars![k] !== undefined && vars![k] !== null && vars![k] !== "")
    .sort()
    .map((k) => `${k}=${String(vars![k])}`)
    .join("_");
}

async function load(name: string, vars: Record<string, unknown> | undefined): Promise<unknown> {
  const key = variablesKey(vars);
  const urls = key ? [`${BASE}/${name}.${key}.json`, `${BASE}/${name}.json`] : [`${BASE}/${name}.json`];
  for (const url of urls) {
    const res = await fetch(url);
    if (res.ok) return res.json();
  }
  throw new Error(`Lipsește din demo cache: ${name}${key ? ` (${key})` : ""}`);
}

const replayListeners = new Set<() => void>();

function run(op: Operation): Source<OperationResult> {
  return make<OperationResult>((observer) => {
    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const name = operationName(op.query);

    if (op.kind === "subscription") {
      const replay = () => {
        load(name, undefined)
          .then((events) => {
            let t = 0;
            for (const ev of events as (ExecutionResult & { delayMs?: number })[]) {
              t += ev.delayMs ?? 700;
              timers.push(setTimeout(() => !cancelled && observer.next(makeResult(op, ev)), t));
            }
          })
          .catch(() => {});
      };
      replayListeners.add(replay);
      return () => {
        cancelled = true;
        replayListeners.delete(replay);
        timers.forEach(clearTimeout);
      };
    }

    load(name, op.variables as Record<string, unknown>)
      .then((json) => {
        if (cancelled) return;
        observer.next(makeResult(op, json as ExecutionResult));
        observer.complete();
        if (name === "RunMonitoring") replayListeners.forEach((fn) => fn());
      })
      .catch((err: Error) => {
        if (cancelled) return;
        observer.next(makeErrorResult(op, err));
        observer.complete();
      });
    return () => {
      cancelled = true;
    };
  });
}

const handled = (op: Operation) => op.kind === "query" || op.kind === "mutation" || op.kind === "subscription";

export const demoCacheExchange: Exchange =
  ({ forward }) =>
  (ops$) => {
    const shared = share(ops$);
    const results = pipe(
      shared,
      filter(handled),
      mergeMap((op) =>
        pipe(
          run(op),
          takeUntil(pipe(shared, filter((o) => o.kind === "teardown" && o.key === op.key))),
        ),
      ),
    );
    return merge([results, pipe(shared, filter((op) => !handled(op)), forward)]);
  };
