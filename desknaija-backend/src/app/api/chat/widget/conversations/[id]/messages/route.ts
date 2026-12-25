import { NextResponse } from "next/server";
import {
  createMessage,
  getConversation,
  listMessages,
} from "@/lib/services/chat";
import { resolveTenantId, DEFAULT_TENANT_SLUG } from "@/lib/tenants";
import { getTyping, markActive } from "@/lib/chat-presence";
import { visitorPresenceKey } from "@/lib/chat-stream";
import { z } from "zod";

const body = z.object({
  sessionId: z.string().min(1),
  body: z.string().min(1).max(5000),
});

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const tenantId = await resolveTenantId(
    req.headers.get("x-desknija-tenant") ?? DEFAULT_TENANT_SLUG,
  );
  if (!tenantId)
    return NextResponse.json({ error: "Unknown tenant" }, { status: 400 });
  const { id } = await params;
  const { searchParams } = new URL(req.url);
  const sessionId = searchParams.get("sessionId");
  if (!sessionId)
    return NextResponse.json({ error: "sessionId required" }, { status: 400 });

  const { chatVisitors, chatConversations } = await import("@/lib/db/schema");
  const { eq, and } = await import("drizzle-orm");
  const { db } = await import("@/lib/db");

  const [visitor] = await db
    .select()
    .from(chatVisitors)
    .where(
      and(
        eq(chatVisitors.tenantId, tenantId),
        eq(chatVisitors.sessionId, sessionId),
      ),
    )
    .limit(1);
  if (!visitor)
    return NextResponse.json({ error: "Visitor not found" }, { status: 404 });

  const [conv] = await db
    .select()
    .from(chatConversations)
    .where(
      and(
        eq(chatConversations.id, id),
        eq(chatConversations.visitorId, visitor.id),
      ),
    )
    .limit(1);
  if (!conv)
    return NextResponse.json(
      { error: "Conversation not found" },
      { status: 404 },
    );

  const messages = await listMessages({
    tenantId,
    conversationId: id,
    limit: 200,
  });
  // Widget visitors should never see internal notes (or quotes of them).
  const visible = messages
    .filter((m) => !m.isInternal)
    .map((m) => (m.replyTo?.isInternal ? { ...m, replyTo: null } : m));
  markActive("visitor:" + visitor.id);
  markActive(visitorPresenceKey(tenantId, sessionId));
  return NextResponse.json({
    messages: visible,
    typing: getTyping(id),
    status: conv.status,
    csatRating: conv.csatRating ?? null,
    offline: conv.offline ?? false,
  });
}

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
  const parsed = body.safeParse(await req.json());
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  // Find visitor by sessionId, then find their conversation
  const { chatVisitors, chatConversations } = await import("@/lib/db/schema");
  const { eq, and } = await import("drizzle-orm");
  const { db } = await import("@/lib/db");

  const [visitor] = await db
    .select()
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
    .select()
    .from(chatConversations)
    .where(
      and(
        eq(chatConversations.id, id),
        eq(chatConversations.visitorId, visitor.id),
      ),
    )
    .limit(1);
  if (!conv)
    return NextResponse.json(
      { error: "Conversation not found" },
      { status: 404 },
    );

  const msg = await createMessage({
    tenantId,
    conversationId: id,
    authorType: "customer",
    authorId: visitor.id,
    authorName: visitor.name ?? "Visitor",
    body: parsed.data.body,
  });

  markActive("visitor:" + visitor.id);
  markActive(visitorPresenceKey(tenantId, parsed.data.sessionId));
  return NextResponse.json({ message: msg }, { status: 201 });
}
