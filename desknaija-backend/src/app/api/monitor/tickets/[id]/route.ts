import { NextResponse } from "next/server";
import { guardMonitorPermission } from "@/lib/authz/http";
import { isUuid } from "@/lib/authz/actor";
import { getMonitorTicket } from "@/lib/services/tickets";

export const dynamic = "force-dynamic";

/**
 * Silent Supervisor Monitor: read-only ticket detail scoped by monitor.view.
 * Returns 404 for tickets outside the monitor's scope or tenant.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardMonitorPermission();
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isUuid(id))
    return NextResponse.json({ error: "Ticket not found" }, { status: 404 });

  const data = await getMonitorTicket(guard.actor.tenantId, id, guard.actor);
  if (!data)
    return NextResponse.json({ error: "Ticket not found" }, { status: 404 });

  return NextResponse.json({
    ticket: data.ticket,
    customer: data.customer,
    assigneeName: data.assigneeName,
    teamName: data.teamName,
    departmentName: data.departmentName,
    messages: data.messages,
    events: data.events,
    followers: data.followers,
    liveSla: data.liveSla,
  });
}
