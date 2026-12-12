import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // each test file opens its own in-memory database; migrations take a moment
    testTimeout: 30_000,
  },
});
