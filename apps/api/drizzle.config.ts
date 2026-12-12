import { defineConfig } from "drizzle-kit";

// Only generates SQL migrations from src/db/schema.ts; it does not need a running database.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./src/db/migrations",
});
