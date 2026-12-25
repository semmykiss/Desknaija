/**
 * tenant host resolution for workspace subdomains.
 *
 * Precedence:
 *   1. exact `tenants.domain` match (e.g. acme.desknaija.app or a custom host);
 *   2. `<slug>.<PLATFORM_ROOT_DOMAIN>` subdomain.
 *
 * Raw localhost / IP hosts never resolve, so local development on
 * http://localhost:3001 keeps working unchanged.
 */
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { tenants, type Tenant } from "@/lib/db/schema";
import {
  hostnameFromHeader,
  isLocalOrIpHost,
  parseTenantHost,
  rootDomainFromEnv,
} from "@/lib/platform-engine";

export function requestHostFromHeaders(headers: {
  get(name: string): string | null;
}): string | null {
  return headers.get("x-forwarded-host") ?? headers.get("host");
}

export async function resolveTenantByHost(
  hostHeader?: string | null,
): Promise<Tenant | null> {
  const hostname = hostnameFromHeader(hostHeader);
  if (!hostname || isLocalOrIpHost(hostname)) return null;

  const [byDomain] = await db
    .select()
    .from(tenants)
    .where(sql`lower(${tenants.domain}) = ${hostname}`)
    .limit(1);
  if (byDomain) return byDomain;

  const slug = parseTenantHost(hostname, rootDomainFromEnv());
  if (!slug) return null;
  const [bySlug] = await db
    .select()
    .from(tenants)
    .where(sql`lower(${tenants.slug}) = ${slug}`)
    .limit(1);
  return bySlug ?? null;
}
