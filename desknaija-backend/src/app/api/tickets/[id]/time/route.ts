import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import {
  createManualTimeEntry,
  listTicketTime,
  startTicketTimer,
} from "@/lib/services/ticket-time";

/** List time entries and totals for a ticket. */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    const time = await listTicketTime(guard.actor, id);
    return NextResponse.json(time);
  } catch (e) {
    return errorResponse(e);
  }
}

/** Start a timer (`action: "start"`) or log a manual entry (`action: "manual"`). */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("ticket.update");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { id } = await params;
  const action = String(body.action ?? "");
  try {
    if (action === "start") {
      const time = await startTicketTimer(guard.actor, id, {
        note:
          typeof body.note === "string" || body.note === null
            ? (body.note as string | null)
            : null,
        billable:
          typeof body.billable === "boolean" ? body.billable : undefined,
      });
      return NextResponse.json(time, { status: 201 });
    }
    if (action === "manual") {
      const time = await createManualTimeEntry(guard.actor, id, {
        minutes: body.minutes as number,
        note:
          typeof body.note === "string" || body.note === null
            ? (body.note as string | null)
            : null,
        billable:
          typeof body.billable === "boolean" ? body.billable : undefined,
        startedAt:
          typeof body.startedAt === "string" || body.startedAt === null
            ? (body.startedAt as string | null)
            : null,
      });
      return NextResponse.json(time, { status: 201 });
    }
    return NextResponse.json({ error: "Unknown time action" }, { status: 400 });
  } catch (e) {
    return errorResponse(e);
  }
}
