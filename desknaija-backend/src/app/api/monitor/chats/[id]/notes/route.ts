import { NextResponse } from "next/server";
import {
  guardMonitorPermission,
  readJson,
  errorResponse,
  forbidden,
} from "@/lib/authz/http";
import { isUuid } from "@/lib/authz/actor";
import { hasPermission } from "@/lib/authz/policy";
import { monitorChatScope } from "@/lib/authz/monitor";
import { monitorChatScopeAllowsConversation } from "@/lib/monitor-stream";
import { createMessage, getConversation } from "@/lib/services/chat";
import { z } from "zod";

export const dynamic = "force-dynamic";

const noteBody = z.object({
  body: z
    .string()
    .trim()
    .min(1, "Internal note cannot be empty")
    .max(2000, "Internal note is too long"),
});

/**
 * Silent Supervisor Monitor: add a staff-only internal note while observing a
 * monitored live chat.
 *
 * Deliberately NOT a chat reply endpoint: the message is always internal, is
 * never delivered to the visitor widget, and the monitor cannot post public
 * messages through the monitor routes. The handling agent (and staff who can
 * legitimately view the conversation) sees the note in the conversation's
 * internal notes.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardMonitorPermission();
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  if (!hasPermission(actor, "monitor.note"))
    return forbidden("Missing permission: monitor.note");

  const { id } = await params;
  if (!isUuid(id))
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  const raw = await readJson(req);
  const parsed = noteBody.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Internal note must be between 1 and 2000 characters",
      },
      { status: 400 },
    );
  }

  try {
    const conv = await getConversation({ tenantId: actor.tenantId, id });
    if (!conv) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const scope = await monitorChatScope(actor);
    if (!monitorChatScopeAllowsConversation(scope, conv.conversation))
      return NextResponse.json({ error: "Not found" }, { status: 404 });

    const message = await createMessage({
      tenantId: actor.tenantId,
      conversationId: id,
      authorType: "agent",
      authorId: actor.userId,
      authorName: actor.name,
      body: parsed.data.body,
      // Always internal: monitor mode can never send a customer-visible reply.
      isInternal: true,
    });

    return NextResponse.json({ message }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
