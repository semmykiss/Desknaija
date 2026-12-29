import { NextResponse } from "next/server";
import { guardMonitorPermission } from "@/lib/authz/http";
import { listMonitorTickets } from "@/lib/services/tickets";

export const dynamic = "force-dynamic";

/**
 * Silent Supervisor Monitor: read-only ticket list scoped by monitor.view.
 * GET only - monitors can never mutate tickets through this endpoint.
 */
export async function GET(req: Request) {
  const guard = await guardMonitorPermission();
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  const sp = new URL(req.url).searchParams;
  const param = (key: string) => sp.get(key) || undefined;

  const tickets = await listMonitorTickets(
    actor.tenantId,
    {
      queue: param("queue") ?? "all",
      status: param("status"),
      priority: param("priority"),
      channel: param("channel"),
      type: param("type"),
      tag: param("tag"),
      assigneeId: param("assigneeId"),
      departmentId: param("departmentId"),
      search: param("search") ?? param("q"),
      sort: param("sort"),
      limit: Math.min(300, Math.max(1, Number(sp.get("limit") ?? 300) || 300)),
    },
    actor,
  );
  return NextResponse.json({ tickets });
}
