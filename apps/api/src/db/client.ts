// Opens the database: in-memory or on-disk PGlite for development and tests, real Postgres on the server.
// The same Drizzle schema and migrations serve all three.

import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import { migrate as migratePostgres } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as schema from "./schema";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface DbHandle {
  db: Db;
  migrate(): Promise<void>;
  close(): Promise<void>;
}

const migrationsFolder = fileURLToPath(new URL("./migrations", import.meta.url));

/** url: `memory:`, `pglite:<folder>` or `postgres://…` (see .env.example). */
export async function openDb(url: string): Promise<DbHandle> {
  if (url === "memory:" || url.startsWith("pglite:")) {
    const client = new PGlite(url === "memory:" ? undefined : url.slice("pglite:".length));
    const db = drizzlePglite(client, { schema });
    return {
      db: db as unknown as Db,
      migrate: () => migratePglite(db, { migrationsFolder }),
      close: () => client.close(),
    };
  }
  const client = postgres(url, { max: 4, onnotice: () => {} });
  const db = drizzlePostgres(client, { schema });
  return {
    db: db as unknown as Db,
    migrate: () => migratePostgres(db, { migrationsFolder }),
    close: () => client.end(),
  };
}

/** A fresh, migrated in-memory database for one test file. */
export async function openTestDb(): Promise<DbHandle> {
  const h = await openDb("memory:");
  await h.migrate();
  return h;
}
