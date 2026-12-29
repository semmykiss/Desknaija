import { NextResponse } from "next/server";
import { guardMonitorPermission } from "@/lib/authz/http";
import { isUuid } from "@/lib/authz/actor";
import { monitorChatScopeAllowsConversation } from "@/lib/monitor-stream";
import { monitorChatScope } from "@/lib/authz/monitor";
import { getConversation, listMessages } from "@/lib/services/chat";
import { z } from "zod";

export const dynamic = "force-dynamic";

const query = z.object({
  limit: z.coerce.number().min(1).max(200).optional().default(200),
});

/** Silent Supervisor Monitor: read-only conversation transcript. GET only. */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardMonitorPermission();
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const { id } = await params;
  if (!isUuid(id))
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { searchParams } = new URL(req.url);
  const parsed = query.safeParse(Object.fromEntries(searchParams.entries()));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const conversation = await getConversation({
    tenantId: actor.tenantId,
    id,
  });
  if (!conversation)
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  const scope = await monitorChatScope(actor);
  if (!monitorChatScopeAllowsConversation(scope, conversation.conversation))
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  const messages = await listMessages({
    tenantId: actor.tenantId,
    conversationId: id,
    limit: parsed.data.limit,
  });

  return NextResponse.json({ conversation, messages });
}
