import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { chatConversations, chatVisitors } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { resolveTenantId, DEFAULT_TENANT_SLUG } from "@/lib/tenants";
import { updateConversationStatus } from "@/lib/services/chat";

const body = z.object({
  sessionId: z.string().min(1),
});

/** Visitor-initiated end chat for the widget conversation they own. */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const tenantId = await resolveTenantId(
    req.headers.get("x-desknija-tenant") ?? DEFAULT_TENANT_SLUG,
  );
  if (!tenantId)
    return NextResponse.json({ error: "Unknown tenant" }, { status: 400 });
  const { id } = await params;

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }
  const parsed = body.safeParse(json);
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const [visitor] = await db
    .select({ id: chatVisitors.id })
    .from(chatVisitors)
    .where(
      and(
        eq(chatVisitors.tenantId, tenantId),
        eq(chatVisitors.sessionId, parsed.data.sessionId),
      ),
    )
    .limit(1);
  if (!visitor)
    return NextResponse.json({ error: "Visitor not found" }, { status: 404 });

  const [conv] = await db
    .select({ id: chatConversations.id, status: chatConversations.status })
    .from(chatConversations)
    .where(
      and(
        eq(chatConversations.id, id),
        eq(chatConversations.tenantId, tenantId),
        eq(chatConversations.visitorId, visitor.id),
      ),
    )
    .limit(1);
  if (!conv)
    return NextResponse.json(
      { error: "Conversation not found" },
      { status: 404 },
    );

  if (conv.status !== "closed") {
    await updateConversationStatus({
      tenantId,
      conversationId: conv.id,
      status: "closed",
      actorName: "Visitor",
    });
  }
  return NextResponse.json({ ok: true, status: "closed" });
}
