import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Integration tests hit a live dev server and are opt-in (RBAC_E2E=1).
    // All live-server suites share one dev server + single-connection PGlite
    // database, so files run serially to keep timing-sensitive tests stable.
    fileParallelism: false,
    // Generous: the first run compiles Next.js API routes on demand.
    testTimeout: 120_000,
    hookTimeout: 240_000,
  },
});
