import { NextResponse } from "next/server";
import { guardPermission, errorResponse } from "@/lib/authz/http";
import { listTicketStatuses } from "@/lib/services/ticket-statuses";

/** Active status catalogue for pickers and public ticket surfaces. */
export async function GET() {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;
  try {
    const statuses = await listTicketStatuses(guard.actor.tenantId);
    return NextResponse.json({ statuses });
  } catch (e) {
    return errorResponse(e);
  }
}
