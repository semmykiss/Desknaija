/**
 * Zero-setup local Postgres for development & demos.
 * Runs PGlite (Postgres in WASM) behind a wire-protocol server so the app's
 * normal `postgres` driver connects to postgres://postgres:postgres@localhost:5432/desknaija
 *
 * For real deployments use a managed Postgres (Neon/Supabase/Railway) via DATABASE_URL.
 */
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.join(root, ".pglite-data");
fs.mkdirSync(dataDir, { recursive: true });

const db = await PGlite.create({ dataDir });
// The frontend and backend run as separate processes (each with its own DB
// pool), so allow several connections and let the socket server queue queries.
const maxConnections = Math.max(1, Number(process.env.PGLITE_MAX_CONNECTIONS ?? 20) || 20);
const server = new PGLiteSocketServer({ db, port: 5432, host: "127.0.0.1", maxConnections });
await server.start();
console.log(
  `🐘 Local embedded Postgres listening on 127.0.0.1:5432 (data: .pglite-data, max connections: ${maxConnections})`,
);

const shutdown = async () => {
  await server.stop();
  await db.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
