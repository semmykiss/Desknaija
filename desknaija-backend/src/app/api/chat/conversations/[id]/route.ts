import { NextResponse } from "next/server";
import {
  guardPermission,
  readJson,
  errorResponse,
  forbidden,
} from "@/lib/authz/http";
import { canAccessConversation } from "@/lib/authz/chat";
import {
  assignConversation,
  updateConversationPriority,
  updateConversationStatus,
} from "@/lib/services/chat";
import { loadConversationForActor } from "@/lib/authz/chat-server";
import { z } from "zod";

const patchBody = z.object({
  assigneeId: z.string().uuid().nullable().optional(),
  status: z.enum(["open", "pending", "resolved", "closed"]).optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
});

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("chat.view");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const { id } = await params;
  const row = await loadConversationForActor(actor, id);
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!canAccessConversation(actor, row.conversation)) return forbidden();

  return NextResponse.json({ conversation: row });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("chat.manage");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const { id } = await params;
  const body = await readJson(req);
  const parsed = patchBody.safeParse(body);
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  try {
    const row = await loadConversationForActor(actor, id);
    if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (!canAccessConversation(actor, row.conversation)) return forbidden();

    let updated: unknown;
    if (parsed.data.assigneeId !== undefined) {
      updated = await assignConversation({
        tenantId: actor.tenantId,
        conversationId: id,
        assigneeId: parsed.data.assigneeId,
        actorId: actor.userId,
        actorName: actor.name,
      });
    }
    if (parsed.data.status !== undefined) {
      updated = await updateConversationStatus({
        tenantId: actor.tenantId,
        conversationId: id,
        status: parsed.data.status,
        actorId: actor.userId,
        actorName: actor.name,
      });
    }
    if (parsed.data.priority !== undefined) {
      updated = await updateConversationPriority({
        tenantId: actor.tenantId,
        conversationId: id,
        priority: parsed.data.priority,
        actorId: actor.userId,
        actorName: actor.name,
      });
    }
    return NextResponse.json({ ok: true, conversation: updated });
  } catch (e) {
    return errorResponse(e);
  }
}
