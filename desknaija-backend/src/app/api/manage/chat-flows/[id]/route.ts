import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import {
  deleteChatFlow,
  getChatFlow,
  updateChatFlow,
} from "@/lib/services/chat-flows";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  const guard = await guardPermission("chat.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    const flow = await getChatFlow(guard.actor.tenantId, id);
    if (!flow)
      return NextResponse.json(
        { error: "Chat flow not found" },
        { status: 404 },
      );
    return NextResponse.json({ flow });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  const guard = await guardPermission("chat.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const body = await readJson(req);
  if (!body || typeof body !== "object")
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const flow = await updateChatFlow(
      guard.actor.tenantId,
      { userId: guard.actor.userId, name: guard.actor.name },
      id,
      body as Record<string, unknown>,
    );
    return NextResponse.json({ flow });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  const guard = await guardPermission("chat.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    await deleteChatFlow(
      guard.actor.tenantId,
      { userId: guard.actor.userId, name: guard.actor.name },
      id,
    );
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
