import { NextResponse } from "next/server";
import { setChatCsat } from "@/lib/services/chat";
import { resolveTenantId, DEFAULT_TENANT_SLUG } from "@/lib/tenants";
import { z } from "zod";

const body = z.object({
  sessionId: z.string().min(1),
  rating: z.number().int().min(1).max(5),
  comment: z.string().max(2000).optional(),
});

// Public endpoint: visitor submits a CSAT rating after their chat is resolved.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const tenantId = await resolveTenantId(
    req.headers.get("x-desknija-tenant") ?? DEFAULT_TENANT_SLUG,
  );
  if (!tenantId)
    return NextResponse.json({ error: "Unknown tenant" }, { status: 400 });

  const parsed = body.safeParse(await req.json());
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const { id } = await params;
  const { chatVisitors, chatConversations } = await import("@/lib/db/schema");
  const { eq, and } = await import("drizzle-orm");
  const { db } = await import("@/lib/db");

  // Validate the visitor owns this conversation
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

  const updated = await setChatCsat({
    tenantId,
    conversationId: id,
    rating: parsed.data.rating,
    comment: parsed.data.comment ?? null,
  });

  return NextResponse.json({
    ok: true,
    csatRating: updated?.csatRating ?? parsed.data.rating,
  });
}
