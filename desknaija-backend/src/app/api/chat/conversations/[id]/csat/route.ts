import { NextResponse } from "next/server";
import { guardPermission, readJson } from "@/lib/authz/http";
import { setChatCsat } from "@/lib/services/chat";
import { canAccessConversation } from "@/lib/authz/chat";
import { getConversation } from "@/lib/services/chat";
import { z } from "zod";

type Params = { params: Promise<{ id: string }> };

const body = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().max(2000).optional(),
});

/** Agent records a CSAT rating on behalf of the visitor (from the ChatWindow prompt). */
export async function POST(req: Request, { params }: Params) {
  const guard = await guardPermission("chat.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const parsed = body.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid rating" }, { status: 400 });

  const conversation = await getConversation({
    tenantId: guard.actor.tenantId,
    id,
  });
  if (
    !conversation ||
    !canAccessConversation(guard.actor, conversation.conversation)
  ) {
    return NextResponse.json(
      { error: "Conversation not found" },
      { status: 404 },
    );
  }

  const updated = await setChatCsat({
    tenantId: guard.actor.tenantId,
    conversationId: id,
    rating: parsed.data.rating,
    comment: parsed.data.comment ?? null,
  });
  return NextResponse.json({ ok: true, row: updated });
}
