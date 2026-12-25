import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { transferTicket } from "@/lib/services/tickets";
import { z } from "zod";

const schema = z.object({
  toDepartmentId: z.string().uuid(),
  toGroupId: z.string().uuid().nullable().optional(),
  reason: z.string().max(500).nullable().optional(),
});

/** Transfer a ticket to another department / group. Logged in ticket_transfers + audit_logs. */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("ticket.transfer");
  if (!guard.ok) return guard.response;
  const parsed = schema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const { id } = await params;
  try {
    const ticket = await transferTicket({
      actor: guard.actor,
      ticketId: id,
      toDepartmentId: parsed.data.toDepartmentId,
      toGroupId: parsed.data.toGroupId ?? null,
      reason: parsed.data.reason ?? null,
    });
    return NextResponse.json({ ticket });
  } catch (e) {
    return errorResponse(e);
  }
}
