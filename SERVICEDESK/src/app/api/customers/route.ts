import { NextResponse } from "next/server";
import { guardPermission } from "@/lib/authz/http";
import { hasTenantScope } from "@/lib/authz/policy";
import { visibleTicketSql } from "@/lib/authz/scope";
import { db } from "@/lib/db";
import { customers } from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { ticketCountsByCustomer } from "@/lib/services/customers";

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
            sql`exists (select 1 from tickets where tickets.customer_id = customers.id and ${visibleTicketSql(actor)})`
          )
    )
    .orderBy(customers.createdAt);

  const counts = await ticketCountsByCustomer(actor.tenantId, rows.map((r) => r.customer.id));

  const filtered = search
    ? rows.filter((r) =>
        [r.customer.name, r.customer.email, r.customer.phone, r.customer.company].some((v) =>
          (v ?? "").toLowerCase().includes(search)
        )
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
