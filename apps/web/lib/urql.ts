// Clientul urql: HTTP + WebSocket către API, sau mock-uri, sau demo cache (06-frontend.md).

import { Client, cacheExchange, fetchExchange, subscriptionExchange, type Exchange } from "urql";
import { createClient as createWSClient } from "graphql-ws";
import { mockExchange } from "../mocks/exchange";
import { demoCacheExchange } from "./demoCacheExchange";

export type DataMode = "api" | "mocks" | "demo_cache";

export const DATA_MODE: DataMode =
  process.env.NEXT_PUBLIC_DEMO_CACHE === "true" ? "demo_cache" : process.env.NEXT_PUBLIC_USE_MOCKS === "true" ? "mocks" : "api";

export const GRAPHQL_URL = process.env.NEXT_PUBLIC_GRAPHQL_URL ?? "http://localhost:4000/graphql";
export const GRAPHQL_WS_URL = process.env.NEXT_PUBLIC_GRAPHQL_WS_URL ?? GRAPHQL_URL.replace(/^http/, "ws");

export function makeClient(): Client {
  let exchanges: Exchange[];
  if (DATA_MODE === "mocks") {
    exchanges = [cacheExchange, mockExchange];
  } else if (DATA_MODE === "demo_cache") {
    exchanges = [demoCacheExchange];
  } else {
    const ws = createWSClient({ url: GRAPHQL_WS_URL, retryAttempts: Infinity, shouldRetry: () => true });
    exchanges = [
      cacheExchange,
      fetchExchange,
      subscriptionExchange({
        forwardSubscription(request) {
          const input = { ...request, query: request.query || "" };
          return {
            subscribe(sink) {
              const unsubscribe = ws.subscribe(input, sink);
              return { unsubscribe };
            },
          };
        },
      }),
    ];
  }
  // POST pentru toate operațiile: serverul prototip (apps/api/src/proto/http.ts) nu acceptă GET pe /graphql.
  // cache-first: o pagină deja văzută nu mai cere datele din nou; mutațiile invalidează rezultatele cu aceleași tipuri,
  // iar monitorizarea reface explicit query-urile (useRefetchOnActivity, network-only).
  return new Client({ url: GRAPHQL_URL, exchanges, requestPolicy: "cache-first", preferGetMethod: false });
}
