import { NextResponse } from "next/server";
import { guardActor, forbidden } from "@/lib/authz/http";
import { hasPermission } from "@/lib/authz/policy";
import {
  listActiveTicketTypes,
  listActiveCustomFields,
} from "@/lib/services/ticket-fields";
import { isFeatureEnabled } from "@/lib/features";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

/**
 * active ticket types + custom fields applicable to a department.
 * Used by the new-ticket form and ticket detail screen.
 */
export async function GET(req: Request) {
  const guard = await guardActor();
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  if (
    !hasPermission(actor, "ticket.create") &&
    !hasPermission(actor, "ticket.view")
  ) {
    return forbidden();
  }

  const [tenantRow] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, actor.tenantId))
    .limit(1);
  if (!isFeatureEnabled("customFields", tenantRow?.settings)) {
    return NextResponse.json({ types: [], fields: [], enabled: false });
  }

  const sp = new URL(req.url).searchParams;
  const departmentId = sp.get("departmentId");
  const [types, fields] = await Promise.all([
    listActiveTicketTypes(actor.tenantId, departmentId),
    listActiveCustomFields(actor.tenantId, departmentId),
  ]);
  return NextResponse.json({ types, fields, enabled: true });
}
