/**
 * Toggle a per-tenant feature flag (tenants.settings.features.<flag>).
 *
 * Usage:
 *   node scripts/set-feature.mjs <tenant-slug> --list
 *   node scripts/set-feature.mjs <tenant-slug> <flag> on|off
 *
 * Flags are read from src/lib/features.ts so this script never drifts.
 * Idempotent: sets the flag, preserves the rest of the tenant settings,
 * and prints the resulting features map.
 *
 * Env: DATABASE_URL (defaults to the local PGlite socket server).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const connectionString =
  process.env.DATABASE_URL ?? "postgres://postgres:postgres@127.0.0.1:5432/desknaija";

const featuresSource = fs.readFileSync(path.join(root, "src/lib/features.ts"), "utf8");
const block = featuresSource.slice(
  featuresSource.indexOf("export const FEATURE_FLAGS"),
  featuresSource.indexOf("};", featuresSource.indexOf("export const FEATURE_FLAGS"))
);
const KNOWN_FLAGS = [...block.matchAll(/^\s{2}(\w+):\s*\{\s*$/gm)].map((m) => m[1]);

const [slug, flag, state] = process.argv.slice(2);
if (!slug || (!flag && state === undefined)) {
  console.error("Usage: node scripts/set-feature.mjs <tenant-slug> --list");
  console.error("       node scripts/set-feature.mjs <tenant-slug> <flag> on|off");
  process.exit(1);
}

const sql = postgres(connectionString, { max: 1, onnotice: () => {} });

try {
  const [tenant] = await sql`select id, slug, name, settings from tenants where slug = ${slug} limit 1`;
  if (!tenant) {
    console.error(`Tenant not found: ${slug}`);
    process.exit(1);
  }
  /** @type {Record<string, unknown>} */
  const settings = tenant.settings && typeof tenant.settings === "object" ? tenant.settings : {};
  /** @type {Record<string, unknown>} */
  const features = { ...(settings.features && typeof settings.features === "object" ? settings.features : {}) };

  if (flag === "--list") {
    console.log(`${tenant.slug} (${tenant.name}) features:`);
    for (const key of KNOWN_FLAGS) console.log(`  ${key.padEnd(14)} ${features[key] === true ? "on" : "off"}`);
    process.exit(0);
  }

  if (!KNOWN_FLAGS.includes(flag)) {
    console.error(`Unknown feature flag: ${flag}`);
    console.error(`Known flags: ${KNOWN_FLAGS.join(", ")}`);
    process.exit(1);
  }
  const lower = (state ?? "").toLowerCase();
  if (!["on", "off", "true", "false", "1", "0"].includes(lower)) {
    console.error(`State must be on or off (got: ${state ?? ""})`);
    process.exit(1);
  }
  const enabled = ["on", "true", "1"].includes(lower);
  const nextSettings = { ...settings, features: { ...features, [flag]: enabled } };
  await sql`update tenants set settings = ${sql.json(nextSettings)}, updated_at = now() where id = ${tenant.id}`;
  console.log(`${tenant.slug}: ${flag} = ${enabled ? "on" : "off"}`);
  console.log("features:", JSON.stringify(nextSettings.features));
} finally {
  await sql.end({ timeout: 5 });
}
