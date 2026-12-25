/**
 * Server-side catalogue + knowledge-base queries shared by the public portal
 * pages. Every query is explicitly scoped to the resolved tenant.
 */
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  customFields,
  kbArticles,
  kbCategories,
  services,
  ticketTypes,
} from "@/lib/db/schema";
import type {
  PortalCustomFieldOption,
  PortalServiceOption,
  PortalTicketTypeOption,
} from "@/lib/portal-types";

export type PortalServiceRow = PortalServiceOption & {
  description: string | null;
  position: number;
};

export async function listPortalServices(
  tenantId: string,
): Promise<PortalServiceRow[]> {
  return db
    .select({
      id: services.id,
      name: services.name,
      slug: services.slug,
      description: services.description,
      departmentId: services.departmentId,
      position: services.position,
    })
    .from(services)
    .where(and(eq(services.tenantId, tenantId), eq(services.isActive, true)))
    .orderBy(asc(services.position), asc(services.name));
}

/** Every active ticket type for the tenant (tenant-wide + department-scoped). */
export async function listPortalTicketTypes(
  tenantId: string,
): Promise<Array<PortalTicketTypeOption & { color: string }>> {
  const rows = await db
    .select({
      slug: ticketTypes.slug,
      name: ticketTypes.name,
      description: ticketTypes.description,
      departmentId: ticketTypes.departmentId,
      color: ticketTypes.color,
    })
    .from(ticketTypes)
    .where(
      and(eq(ticketTypes.tenantId, tenantId), eq(ticketTypes.isActive, true)),
    )
    .orderBy(asc(ticketTypes.position), asc(ticketTypes.name));
  return rows;
}

/** Every active custom field for the tenant (tenant-wide + department-scoped). */
export async function listPortalCustomFields(
  tenantId: string,
): Promise<PortalCustomFieldOption[]> {
  const rows = await db
    .select({
      slug: customFields.slug,
      name: customFields.name,
      fieldType: customFields.fieldType,
      options: customFields.options,
      isRequired: customFields.isRequired,
      departmentId: customFields.departmentId,
      helpText: customFields.helpText,
    })
    .from(customFields)
    .where(
      and(eq(customFields.tenantId, tenantId), eq(customFields.isActive, true)),
    )
    .orderBy(asc(customFields.position), asc(customFields.name));
  return rows;
}

export type PortalKbCategory = {
  /** Query-string value used by `/portal/kb?category=`. */
  slug: string;
  name: string;
  count: number;
};

/**
 * Published-article counts per category: structured categories first, then
 * legacy free-text categories that have no structured category reference.
 */
export async function listPortalKbCategories(
  tenantId: string,
): Promise<PortalKbCategory[]> {
  const structured = await db
    .select({
      slug: kbCategories.slug,
      name: kbCategories.name,
      count: sql<number>`count(${kbArticles.id})::int`,
    })
    .from(kbCategories)
    .leftJoin(
      kbArticles,
      and(
        eq(kbArticles.categoryId, kbCategories.id),
        eq(kbArticles.tenantId, tenantId),
        eq(kbArticles.published, true),
      ),
    )
    .where(eq(kbCategories.tenantId, tenantId))
    .groupBy(
      kbCategories.id,
      kbCategories.slug,
      kbCategories.name,
      kbCategories.position,
    )
    .orderBy(asc(kbCategories.position), asc(kbCategories.name));

  const legacy = await db
    .select({
      category: kbArticles.category,
      count: sql<number>`count(*)::int`,
    })
    .from(kbArticles)
    .where(
      and(
        eq(kbArticles.tenantId, tenantId),
        eq(kbArticles.published, true),
        isNull(kbArticles.categoryId),
        sql`${kbArticles.category} is not null and btrim(${kbArticles.category}) <> ''`,
      ),
    )
    .groupBy(kbArticles.category)
    .orderBy(desc(sql`count(*)`));

  const seen = new Set(structured.map((c) => c.slug.toLowerCase()));
  const result: PortalKbCategory[] = structured.map((c) => ({
    slug: c.slug,
    name: c.name,
    count: Number(c.count),
  }));
  for (const row of legacy) {
    const name = (row.category ?? "").trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ slug: name, name, count: Number(row.count) });
  }
  return result;
}
