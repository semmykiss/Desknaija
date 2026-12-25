import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { hasTenantScope } from "@/lib/authz/policy";
import { visibleTicketSql } from "@/lib/authz/scope";
import { db } from "@/lib/db";
import { customers } from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { ticketCountsByCustomer } from "@/lib/services/customers";
import { writeAudit } from "@/lib/audit";
import { z } from "zod";

const profileSchema = z.object({
  jobTitle: z.string().trim().max(120).nullable().optional(),
  website: z.string().trim().max(500).nullable().optional(),
  address: z.string().trim().max(500).nullable().optional(),
  city: z.string().trim().max(120).nullable().optional(),
  country: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
});

const createBody = z.object({
  name: z.string().trim().min(2).max(200),
  email: z.string().trim().email().max(320).nullable().optional(),
  phone: z.string().trim().max(50).nullable().optional(),
  company: z.string().trim().max(200).nullable().optional(),
  companyId: z.string().uuid().nullable().optional(),
  avatarUrl: z.string().trim().url().max(2048).nullable().optional(),
  profile: profileSchema.optional(),
});

/** Scoped customer list with ticket counts (same visibility rules as the Customers page). */
export async function GET(req: Request) {
  const guard = await guardPermission("customer.view");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  const tenantWide = hasTenantScope(actor, "customer.view");
  const sp = new URL(req.url).searchParams;
  const search = sp.get("search")?.trim().toLowerCase() ?? "";

  const rows = await db
    .select({ customer: customers })
    .from(customers)
    .where(
      tenantWide
        ? eq(customers.tenantId, actor.tenantId)
        : and(
            eq(customers.tenantId, actor.tenantId),
            // Literal qualified correlation: drizzle renders interpolated columns
            // unqualified, which would resolve to tickets.id inside this subquery.
            sql`exists (select 1 from tickets where tickets.customer_id = customers.id and ${visibleTicketSql(actor)})`,
          ),
    )
    .orderBy(customers.createdAt);

  const counts = await ticketCountsByCustomer(
    actor.tenantId,
    rows.map((r) => r.customer.id),
  );

  const filtered = search
    ? rows.filter((r) =>
        [
          r.customer.name,
          r.customer.email,
          r.customer.phone,
          r.customer.company,
        ].some((v) => (v ?? "").toLowerCase().includes(search)),
      )
    : rows;

  return NextResponse.json({
    customers: filtered.map(({ customer }) => ({
      ...customer,
      ticketCount: counts.get(customer.id)?.total ?? 0,
      openCount: counts.get(customer.id)?.open ?? 0,
    })),
  });
}

/** Manually create a customer/contact. */
export async function POST(req: Request) {
  const guard = await guardPermission("customer.edit");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const parsed = createBody.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const data = parsed.data;
  const email = data.email || null;

  if (email) {
    const [clash] = await db
      .select({ id: customers.id })
      .from(customers)
      .where(
        and(eq(customers.tenantId, actor.tenantId), eq(customers.email, email)),
      )
      .limit(1);
    if (clash) {
      return NextResponse.json(
        { error: "Another customer in this workspace already uses that email" },
        { status: 409 },
      );
    }
  }

  const profile = data.profile ?? {};
  const metadata: Record<string, unknown> = {};
  const cleanedProfile: Record<string, string> = {};
  for (const [key, value] of Object.entries(profile)) {
    if (value) cleanedProfile[key] = value;
  }
  if (Object.keys(cleanedProfile).length > 0) metadata.profile = cleanedProfile;

  try {
    const { resolveCompanyForCustomer } =
      await import("@/lib/services/companies");
    const linkedCompany = await resolveCompanyForCustomer(
      actor.tenantId,
      data.companyId,
    );
    const [created] = await db
      .insert(customers)
      .values({
        tenantId: actor.tenantId,
        name: data.name,
        email,
        phone: data.phone || null,
        company: data.company || linkedCompany?.name || null,
        companyId: linkedCompany?.id ?? null,
        avatarUrl: data.avatarUrl || null,
        metadata,
      })
      .returning();

    await writeAudit({
      tenantId: actor.tenantId,
      actorId: actor.userId,
      actorName: actor.name,
      action: "customer.created",
      entityType: "customer",
      entityId: created.id,
      details: { name: created.name, email: created.email, source: "manual" },
    });
    return NextResponse.json({ customer: created }, { status: 201 });
  } catch (e) {
    if ((e as { code?: string }).code === "23505") {
      return NextResponse.json(
        { error: "Another customer in this workspace already uses that email" },
        { status: 409 },
      );
    }
    return errorResponse(e);
  }
}
