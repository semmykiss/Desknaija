import { NextResponse } from "next/server";
import { z } from "zod";
import {
  guardPermission,
  readJson,
  errorResponse,
  forbidden,
} from "@/lib/authz/http";
import { canAccessConversation } from "@/lib/authz/chat";
import { loadConversationForActor } from "@/lib/authz/chat-server";
import { forkConversation } from "@/lib/services/chat";

const forkBody = z.object({
  messageId: z.string().uuid().optional(),
  assigneeId: z.string().uuid().optional(),
});

/** Fork a live chat into a new linked conversation for the same visitor. */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("chat.reply");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const body = await readJson(req);
  const parsed = forkBody.safeParse(body ?? {});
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

    const conversation = await forkConversation({
      tenantId: actor.tenantId,
      conversationId: id,
      messageId: parsed.data.messageId ?? null,
      actorId: actor.userId,
      actorName: actor.name,
      assigneeId: parsed.data.assigneeId,
    });
    return NextResponse.json({ conversation }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
