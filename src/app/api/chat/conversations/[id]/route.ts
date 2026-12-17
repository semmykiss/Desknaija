import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import {
  getConversation,
  assignConversation,
  updateConversationStatus,
} from "@/lib/services/chat";
import { z } from "zod";

const patchBody = z.object({
  assigneeId: z.string().uuid().nullable().optional(),
  status: z.enum(["open", "pending", "resolved", "closed"]).optional(),
});

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const row = await getConversation({ tenantId: session.user.tenantId, id });
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });

  return NextResponse.json({ conversation: row });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const body = await req.json();
  const parsed = patchBody.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  if (parsed.data.assigneeId !== undefined) {
    await assignConversation({
      tenantId: session.user.tenantId,
      conversationId: id,
      assigneeId: parsed.data.assigneeId,
      actorId: session.user.id,
      actorName: session.user.name,
    });
  }
  if (parsed.data.status !== undefined) {
    await updateConversationStatus({
      tenantId: session.user.tenantId,
      conversationId: id,
      status: parsed.data.status,
    });
  }

  return NextResponse.json({ ok: true });
}
