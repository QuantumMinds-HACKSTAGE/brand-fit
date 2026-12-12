// Clientul urql: HTTP + WebSocket către API, sau mock-uri, sau demo cache (06-frontend.md).

import { Client, cacheExchange, fetchExchange, ssrExchange, subscriptionExchange, type Exchange, type SSRData } from "urql";
import { createClient as createWSClient } from "graphql-ws";
import { mockExchange } from "../mocks/exchange";
import { demoCacheExchange } from "./demoCacheExchange";

export type DataMode = "api" | "mocks" | "demo_cache";

export const DATA_MODE: DataMode =
  process.env.NEXT_PUBLIC_DEMO_CACHE === "true" ? "demo_cache" : process.env.NEXT_PUBLIC_USE_MOCKS === "true" ? "mocks" : "api";

export const GRAPHQL_URL = process.env.NEXT_PUBLIC_GRAPHQL_URL ?? "http://localhost:4000/graphql";
/** O adresă relativă („/graphql”) înseamnă același server ca site-ul; WebSocket-ul cere una completă. */
const absolute = (url: string) => (url.startsWith("/") && typeof location !== "undefined" ? `${location.origin}${url}` : url);
export const GRAPHQL_WS_URL = process.env.NEXT_PUBLIC_GRAPHQL_WS_URL ?? absolute(GRAPHQL_URL).replace(/^http/, "ws");

/**
 * Clientul și schimbul SSR. Pe server, paginile aduc datele dinainte (lib/ssr.ts) și le pun în `ssr` (app/providers.tsx,
 * Seed); în browser aceleași date servesc prima randare, ca HTML-ul de pe server și cel din browser să fie identice.
 */
/**
 * fetch cu răbdare: cât timp API-ul repornește (o publicare nouă, 1–3 s), nginx răspunde 502 sau conexiunea cade.
 * Cererea se reîncearcă de câteva ori, pe la 0,5–4 s, înainte să apară „Ceva nu a mers”.
 */
const patientFetch: typeof fetch = async (input, init) => {
  for (let attempt = 0; ; attempt++) {
    const last = attempt >= 6 || init?.signal?.aborted;
    try {
      const res = await fetch(input, init);
      if (last || ![502, 503, 504].includes(res.status)) return res;
    } catch (e) {
      if (last) throw e;
    }
    await new Promise((r) => setTimeout(r, Math.min(4000, 500 * 2 ** attempt)));
  }
};

export function makeClient(): { client: Client; ssr: ReturnType<typeof ssrExchange> } {
  const browser = typeof window !== "undefined";
  const ssr = ssrExchange({ isClient: browser });
  let exchanges: Exchange[];
  if (DATA_MODE === "mocks") {
    exchanges = [cacheExchange, mockExchange];
  } else if (DATA_MODE === "demo_cache") {
    exchanges = [demoCacheExchange];
  } else if (!browser) {
    // pe server nu pleacă nicio cerere din componente: ce nu a fost adus dinainte se încarcă în browser
    exchanges = [cacheExchange, ssr];
  } else {
    const ws = createWSClient({ url: GRAPHQL_WS_URL, retryAttempts: Infinity, shouldRetry: () => true });
    exchanges = [
      cacheExchange,
      ssr,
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
  return { client: new Client({ url: GRAPHQL_URL, exchanges, requestPolicy: "cache-first", preferGetMethod: false, ...(browser && { fetch: patientFetch }) }), ssr };
}

export type { SSRData };
