/**
 * Migration runner — applies versioned, reversible SQL migrations.
 *
 * Usage:
 *   node scripts/migrate.mjs up            apply all pending migrations
 *   node scripts/migrate.mjs down [N]      revert the last N applied migrations (default 1)
 *   node scripts/migrate.mjs status        show applied / pending
 *   node scripts/migrate.mjs backup        write a JSON snapshot of every table to backups/
 *
 * Env:
 *   DATABASE_URL   target database (defaults to local PGlite socket server)
 *   MIGRATE_BACKUP "0" to skip the pre-up snapshot
 *
 * Each migration is `migrations/NNN_name.up.sql` accompanied by
 * `migrations/NNN_name.down.sql`. Every migration runs inside its own
 * transaction together with its ledger row, so a failure leaves no partial
 * migration behind. Before applying pending migrations the runner writes a
 * logical snapshot to `backups/` unless disabled.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrationsDir = path.join(root, "migrations");
const backupsDir = path.join(root, "backups");
const connectionString =
  process.env.DATABASE_URL ?? "postgres://postgres:postgres@127.0.0.1:5432/desknaija";

const sql = postgres(connectionString, { max: 1, onnotice: () => {} });
const cmd = process.argv[2] ?? "up";
const arg = process.argv[3];

function discover() {
  if (!fs.existsSync(migrationsDir)) return [];
  const ups = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".up.sql"))
    .sort();
  return ups.map((up) => {
    const id = up.replace(/\.up\.sql$/, "");
    const downPath = path.join(migrationsDir, `${id}.down.sql`);
    return {
      id,
      upSql: fs.readFileSync(path.join(migrationsDir, up), "utf8"),
      downSql: fs.existsSync(downPath) ? fs.readFileSync(downPath, "utf8") : null,
    };
  });
}

async function ensureLedger() {
  await sql`
    create table if not exists schema_migrations (
      id varchar(200) primary key,
      applied_at timestamptz not null default now(),
      reverted_at timestamptz
    )
  `;
}

async function appliedIds() {
  const rows = await sql`select id from schema_migrations where reverted_at is null order by id`;
  return new Set(rows.map((r) => r.id));
}

async function snapshot() {
  const tables = await sql`
    select table_name from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE'
    order by table_name
  `;
  const dump = {};
  for (const { table_name } of tables) {
    dump[table_name] = await sql`select * from ${sql(table_name)}`;
  }
  fs.mkdirSync(backupsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(backupsDir, `snapshot-${stamp}.json`);
  fs.writeFileSync(file, JSON.stringify({ createdAt: new Date().toISOString(), tables: dump }, null, 2));
  return file;
}

async function up() {
  await ensureLedger();
  const all = discover();
  const applied = await appliedIds();
  const pending = all.filter((m) => !applied.has(m.id));
  if (!pending.length) {
    console.log("Nothing to apply — database is up to date.");
    return;
  }
  if (process.env.MIGRATE_BACKUP !== "0") {
    const file = await snapshot();
    console.log(`Snapshot written: ${path.relative(root, file)}`);
  }
  for (const m of pending) {
    try {
      await sql.begin(async (tx) => {
        await tx.unsafe(m.upSql);
        await tx`insert into schema_migrations (id) values (${m.id})
          on conflict (id) do update set applied_at = now(), reverted_at = null`;
      });
      console.log(`  applied  ${m.id}`);
    } catch (err) {
      console.error(`  FAILED   ${m.id}: ${err.message}`);
      throw err;
    }
  }
  console.log(`Applied ${pending.length} migration(s).`);
}

async function down() {
  await ensureLedger();
  const n = Math.max(1, Number(arg ?? 1) || 1);
  const rows = await sql`
    select id from schema_migrations where reverted_at is null order by id desc limit ${n}
  `;
  if (!rows.length) {
    console.log("Nothing to revert.");
    return;
  }
  const byId = new Map(discover().map((m) => [m.id, m]));
  for (const { id } of rows) {
    const m = byId.get(id);
    if (!m || !m.downSql) {
      console.error(`  cannot revert ${id}: missing ${id}.down.sql`);
      process.exitCode = 1;
      continue;
    }
    try {
      await sql.begin(async (tx) => {
        await tx.unsafe(m.downSql);
        await tx`update schema_migrations set reverted_at = now() where id = ${id}`;
      });
      console.log(`  reverted ${id}`);
    } catch (err) {
      console.error(`  FAILED   revert ${id}: ${err.message}`);
      throw err;
    }
  }
}

async function status() {
  await ensureLedger();
  const applied = await sql`select id, applied_at, reverted_at from schema_migrations order by id`;
  const state = new Map(applied.filter((r) => !r.reverted_at).map((r) => [r.id, r.applied_at]));
  for (const m of discover()) {
    console.log(`${state.has(m.id) ? "applied" : "pending"}  ${m.id}${state.has(m.id) ? `  (${new Date(state.get(m.id)).toISOString()})` : ""}`);
  }
}

try {
  if (cmd === "up") await up();
  else if (cmd === "down") await down();
  else if (cmd === "status") await status();
  else if (cmd === "backup") console.log(`Snapshot written: ${path.relative(root, await snapshot())}`);
  else {
    console.error("Usage: node scripts/migrate.mjs <up|down [N]|status|backup>");
    process.exitCode = 1;
  }
} finally {
  await sql.end({ timeout: 5 });
}
