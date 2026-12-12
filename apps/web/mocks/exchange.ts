// Exchange urql care răspunde la orice operație executând schema GraphQL reală (din codegen) pe datele mock.
// Activ când NEXT_PUBLIC_USE_MOCKS=true. Răspunsurile au exact forma API-ului din 02.

import { makeErrorResult, makeResult, type Exchange, type Operation, type OperationResult } from "@urql/core";
import { buildClientSchema, execute, type ExecutionResult, type IntrospectionQuery } from "graphql";
import { filter, make, merge, mergeMap, pipe, share, takeUntil, type Source } from "wonka";
import introspection from "../gql/introspection.json";
import { bus, rootValue } from "./server";

const schema = buildClientSchema(introspection as unknown as IntrospectionQuery);

const handled = (op: Operation) => op.kind === "query" || op.kind === "mutation" || op.kind === "subscription";

function run(op: Operation): Source<OperationResult> {
  return make<OperationResult>((observer) => {
    let cancelled = false;
    const emit = (res: ExecutionResult | Promise<ExecutionResult>) =>
      Promise.resolve(res)
        .then((r) => !cancelled && observer.next(makeResult(op, r as ExecutionResult)))
        .catch((err: Error) => !cancelled && observer.next(makeErrorResult(op, err)));

    if (op.kind === "subscription") {
      const unsubscribe = bus.subscribe((event) => {
        void emit(execute({ schema, document: op.query, rootValue: { monitoringEvents: event }, variableValues: op.variables as Record<string, unknown> }));
      });
      return () => {
        cancelled = true;
        unsubscribe();
      };
    }

    // întârziere mică, ca stările de încărcare să fie vizibile în dezvoltare
    const timer = setTimeout(() => {
      void emit(execute({ schema, document: op.query, rootValue, variableValues: op.variables as Record<string, unknown> })).then(() => observer.complete());
    }, 120 + Math.random() * 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  });
}

export const mockExchange: Exchange =
  ({ forward }) =>
  (ops$) => {
    const shared = share(ops$);
    const results = pipe(
      shared,
      filter(handled),
      mergeMap((op) => {
        const teardown$ = pipe(
          shared,
          filter((o) => o.kind === "teardown" && o.key === op.key),
        );
        return pipe(run(op), takeUntil(teardown$));
      }),
    );
    const rest = pipe(
      shared,
      filter((op) => !handled(op)),
      forward,
    );
    return merge([results, rest]);
  };
