import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Resolve a tenant reference (UUID or slug) to a tenant UUID.
 * Widget/public endpoints receive a tenant slug (e.g. "desknaija-demo")
 * from a header, but tenantId columns are UUIDs - so we resolve here.
 * Returns null when the tenant cannot be found.
 */
export async function resolveTenantId(
  ref: string | null | undefined,
): Promise<string | null> {
  if (!ref) return null;
  if (UUID_RE.test(ref)) return ref;

  const [tenant] = await db
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.slug, ref))
    .limit(1);
  return tenant?.id ?? null;
}

/** Default demo tenant slug used when no x-desknija-tenant header is supplied. */
export const DEFAULT_TENANT_SLUG = "desknaija-demo";
