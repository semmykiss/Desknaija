import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { db } from "@/lib/db";
import { customers } from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { writeAudit } from "@/lib/audit";
import { ticketCountsByCustomer } from "@/lib/services/customers";
import { z } from "zod";

const profileSchema = z.object({
  jobTitle: z.string().trim().max(120).nullable().optional(),
  website: z.string().trim().max(500).nullable().optional(),
  address: z.string().trim().max(500).nullable().optional(),
  city: z.string().trim().max(120).nullable().optional(),
  country: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
});

const PROFILE_KEYS = [
  "jobTitle",
  "website",
  "address",
  "city",
  "country",
  "notes",
] as const;

const patchSchema = z.object({
  name: z.string().trim().min(2).max(200).optional(),
  email: z.string().trim().email().max(320).nullable().optional(),
  phone: z.string().trim().max(50).nullable().optional(),
  company: z.string().trim().max(200).nullable().optional(),
  companyId: z.string().uuid().nullable().optional(),
  avatarUrl: z.string().trim().url().max(2048).nullable().optional(),
  profile: profileSchema.optional(),
});

/** Customer detail (staff). Only customers in the actor's tenant are visible. */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("customer.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const [row] = await db
    .select({ customer: customers })
    .from(customers)
    .where(
      and(eq(customers.id, id), eq(customers.tenantId, guard.actor.tenantId)),
    );
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const counts = await ticketCountsByCustomer(guard.actor.tenantId, [
    row.customer.id,
  ]);
  const countsForCustomer = counts.get(row.customer.id) ?? {
    total: 0,
    open: 0,
  };
  return NextResponse.json({
    customer: row.customer,
    ticketCount: countsForCustomer.total,
    openCount: countsForCustomer.open,
  });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("customer.edit");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  const { id } = await params;

  const parsed = patchSchema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const data = parsed.data;

  const [before] = await db
    .select({
      name: customers.name,
      email: customers.email,
      phone: customers.phone,
      company: customers.company,
      companyId: customers.companyId,
      avatarUrl: customers.avatarUrl,
      metadata: customers.metadata,
    })
    .from(customers)
    .where(and(eq(customers.id, id), eq(customers.tenantId, actor.tenantId)));
  if (!before)
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  const email = data.email === undefined ? before.email : data.email;
  if (email) {
    const [clash] = await db
      .select({ id: customers.id })
      .from(customers)
      .where(
        and(
          eq(customers.tenantId, actor.tenantId),
          eq(customers.email, email),
          sql`${customers.id} <> ${id}`,
        ),
      )
      .limit(1);
    if (clash)
      return NextResponse.json(
        { error: "Another customer in this workspace already uses that email" },
        { status: 409 },
      );
  }

  const patch: Partial<typeof customers.$inferInsert> = {
    updatedAt: new Date(),
  };
  const changed: string[] = [];
  if (data.name !== undefined && data.name !== before.name) {
    patch.name = data.name;
    changed.push("name");
  }
  if (
    data.email !== undefined &&
    (data.email ?? null) !== (before.email ?? null)
  ) {
    patch.email = data.email;
    changed.push("email");
  }
  if (
    data.phone !== undefined &&
    (data.phone ?? null) !== (before.phone ?? null)
  ) {
    patch.phone = data.phone;
    changed.push("phone");
  }
  if (
    data.company !== undefined &&
    (data.company ?? null) !== (before.company ?? null)
  ) {
    patch.company = data.company;
    changed.push("company");
  }
  if (data.companyId !== undefined) {
    const { setCustomerCompany } = await import("@/lib/services/companies");
    try {
      const linked = await setCustomerCompany(
        actor.tenantId,
        id,
        data.companyId,
      );
      if (linked && data.company === undefined) {
        // Linking to a company also fills the free-text company label.
        patch.company = linked.companyName;
        if (linked.companyId !== (before.companyId ?? null))
          changed.push("companyId");
      }
    } catch (e) {
      return errorResponse(e);
    }
  }
  if (
    data.avatarUrl !== undefined &&
    (data.avatarUrl ?? null) !== (before.avatarUrl ?? null)
  ) {
    patch.avatarUrl = data.avatarUrl;
    changed.push("avatarUrl");
  }

  if (data.profile) {
    const existingMeta = (before.metadata ?? {}) as Record<string, unknown>;
    const beforeProfile = (existingMeta.profile ?? {}) as Record<
      string,
      unknown
    >;
    const nextProfile: Record<string, unknown> = { ...beforeProfile };
    let profileChanged = false;
    for (const key of PROFILE_KEYS) {
      const incoming = data.profile[key];
      if (
        incoming !== undefined &&
        (incoming ?? null) !== (beforeProfile[key] ?? null)
      ) {
        nextProfile[key] = incoming ?? null;
        changed.push(`profile.${key}`);
        profileChanged = true;
      }
    }
    if (profileChanged) {
      patch.metadata = { ...existingMeta, profile: nextProfile };
    }
  }

  if (changed.length === 0) return NextResponse.json({ customer: before });

  try {
    const [updated] = await db
      .update(customers)
      .set(patch)
      .where(and(eq(customers.id, id), eq(customers.tenantId, actor.tenantId)))
      .returning();
    if (!updated)
      return NextResponse.json({ error: "Not found" }, { status: 404 });

    await writeAudit({
      tenantId: actor.tenantId,
      actorId: actor.userId,
      actorName: actor.name,
      action: "customer.updated",
      entityType: "customer",
      entityId: id,
      details: { fields: changed, before, after: updated },
    });
    return NextResponse.json({ customer: updated });
  } catch (e) {
    // Unique index race on (tenant_id, email): surface as a friendly 409.
    if ((e as { code?: string }).code === "23505") {
      return NextResponse.json(
        { error: "Another customer in this workspace already uses that email" },
        { status: 409 },
      );
    }
    return errorResponse(e);
  }
}

/**
 * Delete a customer (staff, tenant-scoped).
 * Linked tickets are kept and detached (customer_id set to null).
 */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("customer.edit");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  const { id } = await params;

  const [existing] = await db
    .select({
      id: customers.id,
      name: customers.name,
      email: customers.email,
    })
    .from(customers)
    .where(and(eq(customers.id, id), eq(customers.tenantId, actor.tenantId)))
    .limit(1);
  if (!existing)
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  try {
    await db
      .delete(customers)
      .where(and(eq(customers.id, id), eq(customers.tenantId, actor.tenantId)));

    await writeAudit({
      tenantId: actor.tenantId,
      actorId: actor.userId,
      actorName: actor.name,
      action: "customer.deleted",
      entityType: "customer",
      entityId: id,
      details: { name: existing.name, email: existing.email },
    });
    return NextResponse.json({ ok: true, deletedId: id });
  } catch (e) {
    return errorResponse(e);
  }
}
