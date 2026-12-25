// Cross-platform wrapper that runs `next build` with a dedicated output
// directory (.next-build) so it never clobbers a running `next dev` server's
// .next cache. Usage: node scripts/build.mjs
import { spawnSync } from "node:child_process";

const result = spawnSync("npx", ["next", "build"], {
  env: { ...process.env, NEXT_DIST_DIR: ".next-build" },
  stdio: "inherit",
  shell: process.platform === "win32",
});

process.exit(result.status ?? 0);
