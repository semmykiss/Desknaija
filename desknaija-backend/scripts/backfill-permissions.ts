/**
 * One-off backfill: grant system roles the permissions added to the catalogue
 * after a tenant was provisioned (e.g. customer.edit). Idempotent — safe to
 * re-run after every permission-catalogue change.
 *
 * Stop the dev server first: the embedded PGlite socket server accepts a
 * single connection.
 *
 * Run: npx tsx --env-file-if-exists=.env.local scripts/backfill-permissions.ts
 */
import {
  backfillNewSystemPermissions,
  ensurePermissionsCatalogue,
  syncSystemRolePermissions,
} from "../src/lib/services/rbac";

async function main() {
  await ensurePermissionsCatalogue();
  const inserted = await syncSystemRolePermissions();
  const newPermissions = await backfillNewSystemPermissions();
  console.log(
    `Backfilled ${inserted} system-role permission row(s) and ${newPermissions} newly introduced permission row(s).`,
  );
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
