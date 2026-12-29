import { NextResponse } from "next/server";
import { guardMonitorPermission } from "@/lib/authz/http";
import { monitorChatScope } from "@/lib/authz/monitor";
import { listConversations } from "@/lib/services/chat";
import { z } from "zod";

export const dynamic = "force-dynamic";

const listQuery = z.object({
  status: z.string().optional(),
  assigneeId: z.string().uuid().optional(),
  search: z.string().optional(),
  filter: z.enum(["missed", "active", "active-calls"]).optional(),
  limit: z.coerce.number().min(1).max(100).optional().default(50),
});

/**
 * Silent Supervisor Monitor: read-only live-chat conversation list. Scoped by
 * monitor.view; chat conversations have no department/group column, so scoped
 * monitors see conversations assigned to agents in their monitored groups or
 * departments. GET only.
 */
export async function GET(req: Request) {
  const guard = await guardMonitorPermission();
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const { searchParams } = new URL(req.url);
  const parsed = listQuery.safeParse(
    Object.fromEntries(searchParams.entries()),
  );
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const scope = await monitorChatScope(actor);
  if (!scope.all && scope.assigneeIds.length === 0) {
    return NextResponse.json({
      conversations: [],
      scope: { all: false, assigneeCount: 0 },
    });
  }

  const conversations = await listConversations({
    tenantId: actor.tenantId,
    status: parsed.data.status === "all" ? undefined : parsed.data.status,
    assigneeId: parsed.data.assigneeId,
    search: parsed.data.search,
    missedOnly: parsed.data.filter === "missed",
    activeOnly: parsed.data.filter === "active",
    activeCallsOnly: parsed.data.filter === "active-calls",
    limit: parsed.data.limit,
    allowedAssigneeIds: scope.all ? undefined : scope.assigneeIds,
  });

  return NextResponse.json({
    conversations,
    scope: { all: scope.all, assigneeCount: scope.assigneeIds.length },
  });
}
