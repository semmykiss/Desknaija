import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const connectionString =
  process.env.DATABASE_URL ??
  "postgres://postgres:postgres@localhost:5432/desknaija";

// Use a singleton across hot reloads in dev.
const globalForDb = globalThis as unknown as {
  __desknaijaClient?: postgres.Sql;
};

// PGlite's socket server (npm run db:local) accepts one connection, so the
// client must stay capped at max: 1 on local embedded databases. Real Postgres
// deployments (any non-loopback host, or DB_POOL_MAX set explicitly) get a
// normal pool so requests are not serialised behind a single socket.
const isLoopbackDb = /(?:^|@)(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/)/i.test(
  connectionString,
);
const poolMaxRaw = Number(process.env.DB_POOL_MAX);
const poolMax =
  Number.isFinite(poolMaxRaw) && poolMaxRaw >= 1
    ? Math.min(Math.floor(poolMaxRaw), 50)
    : isLoopbackDb
      ? 1
      : 10;

const client =
  globalForDb.__desknaijaClient ??
  postgres(connectionString, {
    max: poolMax,
    idle_timeout: 20,
    connect_timeout: 10,
  });

if (process.env.NODE_ENV !== "production")
  globalForDb.__desknaijaClient = client;

export const db = drizzle(client, { schema });
export { schema };
