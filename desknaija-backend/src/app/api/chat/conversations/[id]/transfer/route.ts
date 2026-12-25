import { NextResponse } from "next/server";
import {
  guardPermission,
  readJson,
  errorResponse,
  forbidden,
} from "@/lib/authz/http";
import { canAccessConversation } from "@/lib/authz/chat";
import { loadConversationForActor } from "@/lib/authz/chat-server";
import { assignConversation } from "@/lib/services/chat";
import { z } from "zod";

const transferBody = z.object({
  assigneeId: z.string().uuid(),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("chat.manage");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const body = await readJson(req);
  const parsed = transferBody.safeParse(body);
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const { id } = await params;
  try {
    const conv = await loadConversationForActor(actor, id);
    if (!conv)
      return NextResponse.json(
        { error: "Conversation not found" },
        { status: 404 },
      );
    if (!canAccessConversation(actor, conv.conversation)) return forbidden();

    const updated = await assignConversation({
      tenantId: actor.tenantId,
      conversationId: id,
      assigneeId: parsed.data.assigneeId,
      actorId: actor.userId,
      actorName: actor.name,
    });
    return NextResponse.json({ conversation: updated });
  } catch (e) {
    return errorResponse(e);
  }
}
