/**
 * B2B companies / accounts.
 *
 * A company belongs to one tenant and groups customer contacts. Tickets reach
 * the company through their customer (`customers.company_id`). Visibility uses
 * `company.view`; writes use `company.manage`.
 */
import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { companies, customers, tickets, type Company } from "@/lib/db/schema";
import { ServiceError } from "./errors";
import { writeAudit } from "@/lib/audit";

export type CompanyInput = {
  name?: string;
  domain?: string | null;
  industry?: string | null;
  website?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  city?: string | null;
  country?: string | null;
  notes?: string | null;
  isActive?: boolean;
};

export type CompanyView = Company & {
  contactCount: number;
  ticketCount: number;
  openTicketCount: number;
};

function clean(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  return v ? v.slice(0, max) : null;
}

function requireName(value: unknown): string {
  const name = clean(value, 200);
  if (!name || name.length < 2)
    throw new ServiceError(400, "Company name must be at least 2 characters");
  return name;
}

export async function listCompanies(
  tenantId: string,
  opts: { search?: string; includeInactive?: boolean } = {},
): Promise<CompanyView[]> {
  const rows = await db
    .select()
    .from(companies)
    .where(eq(companies.tenantId, tenantId))
    .orderBy(asc(companies.name));
  const contacts = await db
    .select({
      companyId: customers.companyId,
      count: sql<number>`count(*)::int`,
    })
    .from(customers)
    .where(
      and(
        eq(customers.tenantId, tenantId),
        sql`${customers.companyId} is not null`,
      ),
    )
    .groupBy(customers.companyId);
  const ticketRows = await db
    .select({
      companyId: customers.companyId,
      total: sql<number>`count(*)::int`,
      open: sql<number>`count(*) filter (where ${tickets.status} in ('open','pending'))::int`,
    })
    .from(tickets)
    .innerJoin(customers, eq(tickets.customerId, customers.id))
    .where(
      and(
        eq(tickets.tenantId, tenantId),
        sql`${customers.companyId} is not null`,
      ),
    )
    .groupBy(customers.companyId);
  const contactMap = new Map(
    contacts.map((c) => [c.companyId, Number(c.count)]),
  );
  const ticketMap = new Map(ticketRows.map((t) => [t.companyId, t]));
  const q = opts.search?.trim().toLowerCase() ?? "";
  return rows
    .filter((c) => (opts.includeInactive ? true : c.isActive))
    .filter(
      (c) =>
        !q ||
        [c.name, c.domain, c.industry, c.email, c.city, c.country].some((v) =>
          (v ?? "").toLowerCase().includes(q),
        ),
    )
    .map((c) => {
      const t = ticketMap.get(c.id);
      return {
        ...c,
        contactCount: contactMap.get(c.id) ?? 0,
        ticketCount: Number(t?.total ?? 0),
        openTicketCount: Number(t?.open ?? 0),
      };
    });
}

export async function getCompany(tenantId: string, id: string) {
  const [company] = await db
    .select()
    .from(companies)
    .where(and(eq(companies.id, id), eq(companies.tenantId, tenantId)))
    .limit(1);
  if (!company) return null;
  const contacts = await db
    .select()
    .from(customers)
    .where(and(eq(customers.tenantId, tenantId), eq(customers.companyId, id)))
    .orderBy(asc(customers.name));
  const [ticketStats] = await db
    .select({
      total: sql<number>`count(*)::int`,
      open: sql<number>`count(*) filter (where ${tickets.status} in ('open','pending'))::int`,
    })
    .from(tickets)
    .innerJoin(customers, eq(tickets.customerId, customers.id))
    .where(and(eq(tickets.tenantId, tenantId), eq(customers.companyId, id)));
  return {
    company: {
      ...company,
      contactCount: contacts.length,
      ticketCount: Number(ticketStats?.total ?? 0),
      openTicketCount: Number(ticketStats?.open ?? 0),
    } as CompanyView,
    contacts,
  };
}

async function assertUniqueName(
  tenantId: string,
  name: string,
  excludeId?: string,
) {
  const rows = await db
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.tenantId, tenantId), eq(companies.name, name)));
  if (rows.some((r) => r.id !== excludeId))
    throw new ServiceError(409, "A company with that name already exists");
}

export async function createCompany(
  tenantId: string,
  actor: { userId: string; name: string },
  input: CompanyInput,
): Promise<Company> {
  const name = requireName(input.name);
  await assertUniqueName(tenantId, name);
  try {
    const [created] = await db
      .insert(companies)
      .values({
        tenantId,
        name,
        domain: clean(input.domain, 255)?.toLowerCase() ?? null,
        industry: clean(input.industry, 120),
        website: clean(input.website, 500),
        email: clean(input.email, 320)?.toLowerCase() ?? null,
        phone: clean(input.phone, 50),
        address: clean(input.address, 500),
        city: clean(input.city, 120),
        country: clean(input.country, 120),
        notes: clean(input.notes, 4000),
        isActive: input.isActive ?? true,
      })
      .returning();
    await writeAudit({
      tenantId,
      actorId: actor.userId,
      actorName: actor.name,
      action: "company.created",
      entityType: "company",
      entityId: created.id,
      details: { name: created.name },
    });
    return created;
  } catch (e) {
    if ((e as { code?: string }).code === "23505")
      throw new ServiceError(409, "A company with that name already exists");
    throw e;
  }
}

export async function updateCompany(
  tenantId: string,
  actor: { userId: string; name: string },
  id: string,
  input: CompanyInput,
): Promise<Company> {
  const [existing] = await db
    .select()
    .from(companies)
    .where(and(eq(companies.id, id), eq(companies.tenantId, tenantId)))
    .limit(1);
  if (!existing) throw new ServiceError(404, "Company not found");
  const patch: Partial<typeof companies.$inferInsert> = {
    updatedAt: new Date(),
  };
  const changed: string[] = [];
  if (input.name !== undefined) {
    const name = requireName(input.name);
    if (name !== existing.name) {
      await assertUniqueName(tenantId, name, id);
      patch.name = name;
      changed.push("name");
    }
  }
  const textFields: Array<
    [keyof CompanyInput, keyof typeof companies.$inferInsert, number]
  > = [
    ["domain", "domain", 255],
    ["industry", "industry", 120],
    ["website", "website", 500],
    ["email", "email", 320],
    ["phone", "phone", 50],
    ["address", "address", 500],
    ["city", "city", 120],
    ["country", "country", 120],
    ["notes", "notes", 4000],
  ];
  for (const [inputKey, col, max] of textFields) {
    const raw = input[inputKey];
    if (raw === undefined) continue;
    let value = clean(raw, max);
    if ((inputKey === "domain" || inputKey === "email") && value)
      value = value.toLowerCase();
    if ((existing as Record<string, unknown>)[col as string] !== value) {
      (patch as Record<string, unknown>)[col as string] = value;
      changed.push(String(inputKey));
    }
  }
  if (input.isActive !== undefined && input.isActive !== existing.isActive) {
    patch.isActive = input.isActive;
    changed.push("isActive");
  }
  if (!changed.length) return existing;
  try {
    const [updated] = await db
      .update(companies)
      .set(patch)
      .where(and(eq(companies.id, id), eq(companies.tenantId, tenantId)))
      .returning();
    await writeAudit({
      tenantId,
      actorId: actor.userId,
      actorName: actor.name,
      action: "company.updated",
      entityType: "company",
      entityId: id,
      details: { fields: changed },
    });
    return updated;
  } catch (e) {
    if ((e as { code?: string }).code === "23505")
      throw new ServiceError(409, "A company with that name already exists");
    throw e;
  }
}

/** Deactivate (soft-delete) a company; contacts keep their history and are unlinked. */
export async function deactivateCompany(
  tenantId: string,
  actor: { userId: string; name: string },
  id: string,
): Promise<{ ok: true }> {
  const [existing] = await db
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.id, id), eq(companies.tenantId, tenantId)))
    .limit(1);
  if (!existing) throw new ServiceError(404, "Company not found");
  await db
    .update(companies)
    .set({ isActive: false, updatedAt: new Date() })
    .where(and(eq(companies.id, id), eq(companies.tenantId, tenantId)));
  await writeAudit({
    tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "company.deactivated",
    entityType: "company",
    entityId: id,
    details: {},
  });
  return { ok: true };
}

/** Link or unlink a customer contact to a company, keeping the free-text company field in sync. */
export async function setCustomerCompany(
  tenantId: string,
  customerId: string,
  companyId: string | null | undefined,
): Promise<
  { companyId: string | null; companyName: string | null } | undefined
> {
  if (companyId === undefined) return undefined;
  if (companyId === null) {
    await db
      .update(customers)
      .set({ companyId: null, updatedAt: new Date() })
      .where(
        and(eq(customers.id, customerId), eq(customers.tenantId, tenantId)),
      );
    return { companyId: null, companyName: null };
  }
  const [company] = await db
    .select({
      id: companies.id,
      name: companies.name,
      isActive: companies.isActive,
    })
    .from(companies)
    .where(and(eq(companies.id, companyId), eq(companies.tenantId, tenantId)))
    .limit(1);
  if (!company || !company.isActive)
    throw new ServiceError(400, "Company not found or inactive");
  await db
    .update(customers)
    .set({
      companyId: company.id,
      company: company.name,
      updatedAt: new Date(),
    })
    .where(and(eq(customers.id, customerId), eq(customers.tenantId, tenantId)));
  return { companyId: company.id, companyName: company.name };
}

/** Validate a company id belongs to the tenant (for customer create/update). */
export async function resolveCompanyForCustomer(
  tenantId: string,
  companyId: string | null | undefined,
) {
  if (companyId === undefined || companyId === null) return null;
  const [company] = await db
    .select({
      id: companies.id,
      name: companies.name,
      isActive: companies.isActive,
    })
    .from(companies)
    .where(and(eq(companies.id, companyId), eq(companies.tenantId, tenantId)))
    .limit(1);
  if (!company || !company.isActive)
    throw new ServiceError(400, "Company not found or inactive");
  return company;
}
