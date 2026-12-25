/**
 * Multi-tenant resolution + branding for the public customer support portal.
 *
 * Tenant reference precedence:
 *   1. explicit reference: `x-desknija-tenant` / `x-desknaija-tenant` header,
 *      request body/query `tenant`, or page `?tenant=` (UUID or slug);
 *   2. `desknaija_portal_tenant` cookie (best-effort, invalid values ignored);
 *   3. custom domain (`tenants.domain`) or `<slug>.<host>` subdomain;
 *   4. default demo slug `desknaija-demo`, then the first workspace.
 *
 * An explicit reference that does not resolve returns null: callers must not
 * fall back to another workspace (prevents cross-tenant leakage from a typo
 * or probing request).
 */
import { asc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { getSettings } from "@/lib/settings";
import {
  buildPortalBranding,
  isUuid,
  type PortalBranding,
} from "@/lib/portal-shared";
import { getTerminology, type Terminology } from "@/lib/terminology";
import { isTenantBlocked } from "@/lib/services/licenses";

export type PortalTenant = typeof tenants.$inferSelect;
export type PortalContext = {
  tenant: PortalTenant;
  settings: ReturnType<typeof getSettings>;
  branding: PortalBranding;
  terminology: Terminology;
};

export const PORTAL_TENANT_COOKIE = "desknaija_portal_tenant";

function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return part.slice(idx + 1).trim();
      }
    }
  }
  return null;
}

/** Resolve a tenant UUID or slug to the tenant row; null when not found. */
export async function resolvePortalTenant(
  ref?: string | null,
): Promise<PortalTenant | null> {
  const value = ref?.trim();
  if (!value || value.length > 120) return null;
  if (isUuid(value)) {
    const [row] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.id, value))
      .limit(1);
    if (!row || (await isTenantBlocked(row.id))) return null;
    return row;
  }
  const slug = value.toLowerCase();
  const [row] = await db
    .select()
    .from(tenants)
    .where(sql`lower(${tenants.slug}) = ${slug}`)
    .limit(1);
  if (!row || (await isTenantBlocked(row.id))) return null;
  return row;
}

/** Default demo workspace, falling back to the first workspace in the database. */
export async function getDefaultPortalTenant(): Promise<PortalTenant | null> {
  const demo = await resolvePortalTenant("desknaija-demo");
  if (demo) return demo;
  const [first] = await db
    .select()
    .from(tenants)
    .orderBy(asc(tenants.createdAt))
    .limit(1);
  if (!first || (await isTenantBlocked(first.id))) return null;
  return first;
}

/** Match `tenants.domain` or a `<slug>.<host>` subdomain (never raw localhost/IP). */
export async function resolvePortalTenantByHost(
  hostHeader?: string | null,
): Promise<PortalTenant | null> {
  if (!hostHeader) return null;
  const raw = hostHeader.split(",")[0]?.trim() ?? "";
  if (!raw) return null;
  const withoutScheme = raw.replace(/^https?:\/\//i, "").split("/")[0];
  const hostname = withoutScheme.split(":")[0].toLowerCase();
  if (
    !hostname ||
    hostname === "localhost" ||
    /^\d+\.\d+\.\d+\.\d+$/.test(hostname) ||
    hostname.includes(":")
  ) {
    return null;
  }
  try {
    const [byDomain] = await db
      .select()
      .from(tenants)
      .where(sql`lower(${tenants.domain}) = ${hostname}`)
      .limit(1);
    if (byDomain) return (await isTenantBlocked(byDomain.id)) ? null : byDomain;
  } catch {
    // tenants.domain may be null for all rows; continue with subdomain lookup.
  }
  if (hostname === "localhost" || !hostname.includes(".")) return null;
  const sub = hostname.split(".")[0];
  if (!sub || sub === "www" || sub === "localhost") return null;
  return resolvePortalTenant(sub);
}

/**
 * Resolve the portal tenant from request headers + explicit references. Used
 * by API routes and (with Next `headers()`) server pages.
 */
export async function resolvePortalTenantFromHeaders(opts: {
  headers: Pick<Headers, "get">;
  tenantRef?: string | null;
  bodyTenant?: string | null;
}): Promise<PortalTenant | null> {
  const { headers } = opts;
  const headerRef =
    headers.get("x-desknija-tenant") ?? headers.get("x-desknaija-tenant");
  for (const candidate of [headerRef, opts.bodyTenant, opts.tenantRef]) {
    const ref = candidate?.trim();
    if (ref) return resolvePortalTenant(ref);
  }
  const cookieRef = readCookie(headers.get("cookie"), PORTAL_TENANT_COOKIE);
  if (cookieRef) {
    const fromCookie = await resolvePortalTenant(cookieRef);
    if (fromCookie) return fromCookie;
  }
  const hostHost = headers.get("x-forwarded-host") ?? headers.get("host");
  const fromHost = await resolvePortalTenantByHost(hostHost);
  if (fromHost) return fromHost;
  return getDefaultPortalTenant();
}

/** Resolve the tenant for an API Request (query `tenant` is also honoured). */
export async function resolvePortalTenantForRequest(
  req: Request,
  opts: { bodyTenant?: string | null } = {},
): Promise<PortalTenant | null> {
  let queryTenant: string | null = null;
  try {
    queryTenant = new URL(req.url).searchParams.get("tenant");
  } catch {
    queryTenant = null;
  }
  return resolvePortalTenantFromHeaders({
    headers: req.headers,
    tenantRef: queryTenant,
    bodyTenant: opts.bodyTenant ?? null,
  });
}

export function getPortalContext(tenant: PortalTenant): PortalContext {
  const settings = getSettings(tenant.settings);
  const branding = buildPortalBranding(tenant, settings.portal);
  return {
    tenant,
    settings,
    branding,
    terminology: getTerminology(tenant.settings),
  };
}

/**
 * Resolve the tenant for a server-rendered portal page from an explicit
 * `?tenant=` value or, when absent, request headers (cookie / host) with the
 * default-workspace fallback. An explicit unknown reference resolves to null
 * so the page can return 404 instead of leaking another workspace.
 */
export async function resolvePortalPageTenant(
  tenantRef?: string | null,
): Promise<PortalTenant | null> {
  if (tenantRef?.trim()) return resolvePortalTenant(tenantRef);
  const { headers } = await import("next/headers");
  const requestHeaders = await headers();
  return resolvePortalTenantFromHeaders({ headers: requestHeaders });
}
