import { NextResponse } from "next/server";
import { guardPermission } from "@/lib/authz/http";
import { findPossibleDuplicates } from "@/lib/services/ticket-links";
import { isFeatureEnabled } from "@/lib/features";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

/**
 * Duplicate pre-check (`ticketLinks` flag): returns likely existing
 * tickets for a subject/body/customer the actor is about to file. Scoped to
 * tickets the actor can see.
 */
export async function GET(req: Request) {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, actor.tenantId))
    .limit(1);
  if (!isFeatureEnabled("ticketLinks", tenant?.settings)) {
    return NextResponse.json({ duplicates: [], enabled: false });
  }

  const sp = new URL(req.url).searchParams;
  const subject = sp.get("subject") ?? "";
  const body = sp.get("body") ?? undefined;
  const customerId = sp.get("customerId");
  const departmentId = sp.get("departmentId");

  const duplicates = await findPossibleDuplicates(actor, actor.tenantId, {
    subject,
    body,
    customerId:
      customerId &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        customerId,
      )
        ? customerId
        : null,
    departmentId:
      departmentId &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        departmentId,
      )
        ? departmentId
        : null,
  });
  return NextResponse.json({ duplicates, enabled: true });
}
