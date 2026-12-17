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
    // Generous: the first run compiles Next.js API routes on demand.
    testTimeout: 60_000,
    hookTimeout: 180_000,
  },
});
