import { NextResponse } from "next/server";
import { guardPermission, errorResponse, forbidden } from "@/lib/authz/http";
import { canAccessConversation } from "@/lib/authz/chat";
import { loadConversationForActor } from "@/lib/authz/chat-server";
import { convertChatToTicket } from "@/lib/services/chat";
import { ServiceError } from "@/lib/services/errors";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("chat.manage");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const { id } = await params;
  try {
    const conv = await loadConversationForActor(actor, id);
    if (!conv) throw new ServiceError(404, "Conversation not found");
    if (!canAccessConversation(actor, conv.conversation)) return forbidden();

    const ticket = await convertChatToTicket({
      tenantId: actor.tenantId,
      conversationId: id,
      actorId: actor.userId,
      actorName: actor.name,
    });
    return NextResponse.json({ ticket }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
