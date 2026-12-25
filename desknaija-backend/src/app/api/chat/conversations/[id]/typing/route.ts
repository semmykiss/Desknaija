import { NextResponse } from "next/server";
import { guardPermission, forbidden } from "@/lib/authz/http";
import { canAccessConversation } from "@/lib/authz/chat";
import { loadConversationForActor } from "@/lib/authz/chat-server";
import { getTyping, markTyping } from "@/lib/chat-presence";
import { publishConversation, publishInbox } from "@/lib/chat-events";
import { isUuid } from "@/lib/authz/actor";

// Agent endpoint: GET polls typing state, POST signals the agent is typing.
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("chat.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isUuid(id))
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  const conv = await loadConversationForActor(guard.actor, id);
  if (!conv) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!canAccessConversation(guard.actor, conv.conversation))
    return forbidden();
  return NextResponse.json(getTyping(id));
}

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("chat.reply");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const conv = await loadConversationForActor(guard.actor, id);
  if (!conv) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!canAccessConversation(guard.actor, conv.conversation))
    return forbidden();
  markTyping(id, "agent");
  publishConversation(id, "typing", { who: "agent" });
  publishInbox(guard.actor.tenantId, "typing", {
    conversationId: id,
    who: "agent",
    assigneeId: conv.conversation.assigneeId,
  });
  return NextResponse.json({ ok: true });
}
