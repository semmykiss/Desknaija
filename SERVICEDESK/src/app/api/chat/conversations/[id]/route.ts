import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse, forbidden } from "@/lib/authz/http";
import { canAccessConversation } from "@/lib/authz/chat";
import {
  assignConversation,
  updateConversationStatus,
} from "@/lib/services/chat";
import { loadConversationForActor } from "@/lib/authz/chat-server";
import { z } from "zod";

const patchBody = z.object({
  assigneeId: z.string().uuid().nullable().optional(),
  status: z.enum(["open", "pending", "resolved", "closed"]).optional(),
});

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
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
  { params }: { params: Promise<{ id: string }> }
) {
  const guard = await guardPermission("chat.manage");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const { id } = await params;
  const body = await readJson(req);
  const parsed = patchBody.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  try {
    const row = await loadConversationForActor(actor, id);
    if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (!canAccessConversation(actor, row.conversation)) return forbidden();

    if (parsed.data.assigneeId !== undefined) {
      await assignConversation({
        tenantId: actor.tenantId,
        conversationId: id,
        assigneeId: parsed.data.assigneeId,
        actorId: actor.userId,
        actorName: actor.name,
      });
    }
    if (parsed.data.status !== undefined) {
      await updateConversationStatus({
        tenantId: actor.tenantId,
        conversationId: id,
        status: parsed.data.status,
      });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
