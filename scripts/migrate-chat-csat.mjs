/**
 * Idempotent migration: add offline-messaging + chat CSAT columns to
 * chat_conversations. Uses raw SQL because `drizzle-kit push` chokes on the
 * team_members composite primary key. Safe to re-run (IF NOT EXISTS).
 *
 * Requires the dev server to be STOPPED (PGlite allows a single connection).
 */
import postgres from "postgres";

const url = process.env.DATABASE_URL ?? "postgres://postgres:postgres@127.0.0.1:5432/desknaija";
const sql = postgres(url, { max: 1 });

const statements = [
  sql`ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS offline boolean DEFAULT false NOT NULL`,
  sql`ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS csat_rating integer`,
  sql`ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS csat_comment text`,
  sql`ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS csat_at timestamptz`,
];

try {
  for (const stmt of statements) await stmt;
  // Verify
  const cols = await sql`
    select column_name from information_schema.columns
    where table_name = 'chat_conversations'
      and column_name in ('offline','csat_rating','csat_comment','csat_at')
    order by column_name
  `;
  console.log("Migration applied. Columns now present:", cols.map((c) => c.column_name).join(", "));
} catch (e) {
  console.error("Migration failed:", e.message);
  process.exitCode = 1;
} finally {
  await sql.end();
}