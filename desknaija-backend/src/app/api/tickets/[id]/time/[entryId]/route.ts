import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import {
  deleteTimeEntry,
  stopTicketTimer,
  updateTimeEntry,
} from "@/lib/services/ticket-time";

/** Stop a running timer (`action: "stop"`) or edit a completed entry. */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string; entryId: string }> },
) {
  const guard = await guardPermission("ticket.update");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { id, entryId } = await params;
  try {
    if (body.action === "stop") {
      const time = await stopTicketTimer(guard.actor, id, entryId);
      return NextResponse.json(time);
    }
    const time = await updateTimeEntry(guard.actor, id, entryId, {
      ...(body.minutes !== undefined
        ? { minutes: body.minutes as number }
        : {}),
      ...(body.note !== undefined
        ? { note: body.note === null ? null : String(body.note) }
        : {}),
      ...(body.billable !== undefined
        ? { billable: Boolean(body.billable) }
        : {}),
    });
    return NextResponse.json(time);
  } catch (e) {
    return errorResponse(e);
  }
}

/** Delete a time entry. */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string; entryId: string }> },
) {
  const guard = await guardPermission("ticket.update");
  if (!guard.ok) return guard.response;
  const { id, entryId } = await params;
  try {
    const time = await deleteTimeEntry(guard.actor, id, entryId);
    return NextResponse.json(time);
  } catch (e) {
    return errorResponse(e);
  }
}
