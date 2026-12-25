import { NextResponse } from "next/server";
import { z } from "zod";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { mergeTickets } from "@/lib/services/ticket-links";
import { isFeatureEnabled } from "@/lib/features";
import { db } from "@/lib/db";
import { tenants, tickets } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";

const schema = z.object({
  duplicateId: z.string().uuid().optional(),
  /** Alternative to duplicateId: the duplicate's ticket number within the tenant. */
  duplicateNumber: z.coerce.number().int().positive().optional(),
  reason: z.string().max(500).nullable().optional(),
});

/**
 * Merge a duplicate ticket into this one (`ticketLinks` flag).
 * Requires `ticket.merge` on BOTH tickets; the duplicate is closed and marked
 * merged - its history moves here and nothing is deleted.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("ticket.merge");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, actor.tenantId))
    .limit(1);
  if (!isFeatureEnabled("ticketLinks", tenant?.settings)) {
    return NextResponse.json(
      { error: "Ticket merging is disabled for this workspace" },
      { status: 404 },
    );
  }

  const parsed = schema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  if (!parsed.data.duplicateId && !parsed.data.duplicateNumber) {
    return NextResponse.json(
      { error: "Provide duplicateId or duplicateNumber" },
      { status: 400 },
    );
  }

  const { id } = await params;
  try {
    let duplicateId = parsed.data.duplicateId;
    if (!duplicateId && parsed.data.duplicateNumber) {
      const [dup] = await db
        .select({ id: tickets.id })
        .from(tickets)
        .where(
          and(
            eq(tickets.tenantId, actor.tenantId),
            eq(tickets.number, parsed.data.duplicateNumber),
          ),
        )
        .limit(1);
      if (!dup)
        return NextResponse.json(
          { error: "No ticket with that number in this workspace" },
          { status: 404 },
        );
      duplicateId = dup.id;
    }
    const result = await mergeTickets(
      actor,
      id,
      duplicateId!,
      parsed.data.reason ?? null,
    );
    return NextResponse.json({
      primary: result.primary,
      duplicate: result.duplicate,
    });
  } catch (e) {
    return errorResponse(e);
  }
}
