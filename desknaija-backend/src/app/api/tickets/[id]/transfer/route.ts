import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { transferTicket } from "@/lib/services/tickets";
import { z } from "zod";

const schema = z
  .object({
    toDepartmentId: z.string().uuid().optional(),
    toGroupId: z.string().uuid().nullable().optional(),
    toAssigneeId: z.string().uuid().optional(),
    reason: z.string().max(500).nullable().optional(),
  })
  .refine(
    (v) =>
      Boolean(v.toDepartmentId || v.toAssigneeId) &&
      !(v.toDepartmentId && v.toAssigneeId),
    { message: "Choose either toDepartmentId or toAssigneeId" },
  );

/** Transfer a ticket to another department/group or another agent. Logged in ticket_transfers + audit_logs. */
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
      toAssigneeId: parsed.data.toAssigneeId,
      reason: parsed.data.reason ?? null,
    });
    return NextResponse.json({ ticket });
  } catch (e) {
    return errorResponse(e);
  }
}

