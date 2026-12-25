import { NextResponse } from "next/server";
import {
  guardPermission,
  readJson,
  errorResponse,
  forbidden,
} from "@/lib/authz/http";
import { canAccessConversation } from "@/lib/authz/chat";
import { loadConversationForActor } from "@/lib/authz/chat-server";
import { listMessages, createMessage } from "@/lib/services/chat";
import { z } from "zod";

const listQuery = z.object({
  limit: z.coerce.number().min(1).max(200).optional().default(100),
});

const createBody = z.object({
  authorType: z.enum(["agent", "customer", "system"]).default("agent"),
  authorId: z.string().uuid().optional(),
  authorName: z.string().min(1),
  body: z.string().min(1),
  isInternal: z.boolean().optional(),
  replyToMessageId: z.string().uuid().optional(),
});

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("chat.view");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const { id } = await params;
  const { searchParams } = new URL(req.url);
  const parsed = listQuery.safeParse(
    Object.fromEntries(searchParams.entries()),
  );
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const conv = await loadConversationForActor(actor, id);
  if (!conv) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!canAccessConversation(actor, conv.conversation)) return forbidden();

  const messages = await listMessages({
    tenantId: actor.tenantId,
    conversationId: id,
    limit: parsed.data.limit,
  });

  return NextResponse.json({ messages });
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("chat.reply");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const { id } = await params;
  const body = await readJson(req);
  const parsed = createBody.safeParse(body);
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  try {
    const conv = await loadConversationForActor(actor, id);
    if (!conv)
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (!canAccessConversation(actor, conv.conversation)) return forbidden();

    // Staff messages are always attributed to the authenticated actor, never a body-supplied id.
    const msg = await createMessage({
      tenantId: actor.tenantId,
      conversationId: id,
      authorType: "agent",
      authorId: actor.userId,
      authorName: actor.name,
      body: parsed.data.body,
      isInternal: parsed.data.isInternal,
      replyToMessageId: parsed.data.replyToMessageId ?? null,
    });

    return NextResponse.json({ message: msg }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
