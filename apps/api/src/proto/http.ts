// Serverul prototipului: schema GraphQL din packages/shared, executată pe rootValue-ul din server.ts.
// HTTP pe /graphql (interogări și mutații), WebSocket pe aceeași cale (subscription monitoringEvents, protocolul graphql-ws),
// GET /health. Site-ul se leagă cu NEXT_PUBLIC_USE_MOCKS=false și NEXT_PUBLIC_GRAPHQL_URL=http://localhost:4000/graphql.
//
//   pnpm --filter @brand-fit/api proto

import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { buildSchema, graphql } from "graphql";
import { useServer } from "graphql-ws/use/ws";
import { WebSocketServer } from "ws";
import { serveMedia } from "./media";
import { bus, rootValue } from "./server";
import { db } from "./store";

const PORT = Number(process.env.PORT ?? 4000);
// doar local: serverul nu are autentificare; de pe alt calculator se ajunge prin tunel ssh (ssh -L 4000:localhost:4000)
const HOST = process.env.PROTO_HOST ?? "127.0.0.1";
const schemaPath = fileURLToPath(new URL("../../../../packages/shared/graphql/schema.graphql", import.meta.url));
const schema = buildSchema(readFileSync(schemaPath, "utf8"));

/** Evenimentele de pe bus, ca flux asincron pentru subscription-ul monitoringEvents. */
async function* monitoringEvents(): AsyncGenerator<{ monitoringEvents: Record<string, unknown> }> {
  const queue: Record<string, unknown>[] = [];
  let wake: (() => void) | null = null;
  const unsubscribe = bus.subscribe((event) => {
    queue.push(event);
    wake?.();
  });
  try {
    for (;;) {
      while (queue.length) yield { monitoringEvents: queue.shift()! };
      await new Promise<void>((r) => (wake = r));
      wake = null;
    }
  } finally {
    unsubscribe();
  }
}

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, range",
};

const server = createServer((req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, cors).end();
    return;
  }
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { ...cors, "content-type": "application/json" }).end(
      JSON.stringify({ ok: true, influencers: db.influencers.length, videos: db.videos.length, edges: db.edges.length, campaigns: db.campaigns.length }),
    );
    return;
  }
  if (req.method === "GET" && req.url?.startsWith("/media/")) {
    void serveMedia(new URL(req.url, "http://localhost"), req.headers.range, res, cors);
    return;
  }
  if (!req.url?.startsWith("/graphql") || (req.method !== "POST" && req.method !== "GET")) {
    res.writeHead(404, cors).end();
    return;
  }
  // urql trimite interogările prin GET (?query=&variables=&operationName=) și mutațiile prin POST
  const url = new URL(req.url, "http://localhost");
  let body = "";
  req.on("data", (d) => {
    body += d;
    // un brief lung are câteva mii de caractere; peste atât nu e o cerere de la site
    if (body.length > 200_000) req.destroy();
  });
  req.on("end", async () => {
    try {
      const { query, variables, operationName } = (
        req.method === "GET"
          ? {
              query: url.searchParams.get("query") ?? "",
              variables: url.searchParams.get("variables") ? JSON.parse(url.searchParams.get("variables")!) : undefined,
              operationName: url.searchParams.get("operationName") ?? undefined,
            }
          : JSON.parse(body)
      ) as { query: string; variables?: Record<string, unknown>; operationName?: string };
      const started = Date.now();
      const result = await graphql({ schema, source: query, rootValue, variableValues: variables, operationName });
      if (result.errors?.length) console.error(`[graphql] ${operationName ?? "?"}: ${result.errors.map((e) => e.message).join("; ")}`);
      else if (Date.now() - started > 1000) console.log(`[graphql] ${operationName ?? "?"}: ${Date.now() - started} ms`);
      res.writeHead(200, { ...cors, "content-type": "application/json" }).end(JSON.stringify(result));
    } catch (e) {
      res.writeHead(400, { ...cors, "content-type": "application/json" }).end(JSON.stringify({ errors: [{ message: (e as Error).message }] }));
    }
  });
});

const wss = new WebSocketServer({ server, path: "/graphql" });
useServer({ schema, roots: { query: rootValue, mutation: rootValue, subscription: { monitoringEvents } } }, wss);

server.listen(PORT, HOST, () => {
  console.log(`brand-fit prototip: http://${HOST}:${PORT}/graphql (${db.influencers.length} influenceri, ${db.videos.length} clipuri, ${db.edges.length} muchii)`);
});
