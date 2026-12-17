import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/desknaija";

// Use a singleton across hot reloads in dev.
const globalForDb = globalThis as unknown as {
  __desknaijaClient?: postgres.Sql;
};

const client =
  globalForDb.__desknaijaClient ?? postgres(connectionString, { max: 1 });

// Note: the embedded PGlite socket server (npm run db:local) only accepts a
// single connection, so the app client must stay capped at max: 1.
// Concurrent queries are serialized by the pool instead of opening more sockets.

if (process.env.NODE_ENV !== "production") globalForDb.__desknaijaClient = client;

export const db = drizzle(client, { schema });
export { schema };
