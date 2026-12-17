import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { listMessages, createMessage, getConversation } from "@/lib/services/chat";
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
});

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const { searchParams } = new URL(req.url);
  const parsed = listQuery.safeParse(Object.fromEntries(searchParams.entries()));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  // Verify conversation belongs to tenant
  const conv = await getConversation({ tenantId: session.user.tenantId, id });
  if (!conv) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const messages = await listMessages({
    tenantId: session.user.tenantId,
    conversationId: id,
    limit: parsed.data.limit,
  });

  return NextResponse.json({ messages });
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const body = await req.json();
  const parsed = createBody.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  // Verify conversation belongs to tenant
  const conv = await getConversation({ tenantId: session.user.tenantId, id });
  if (!conv) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const msg = await createMessage({
    tenantId: session.user.tenantId,
    conversationId: id,
    authorType: parsed.data.authorType,
    authorId: parsed.data.authorId ?? session.user.id,
    authorName: parsed.data.authorName,
    body: parsed.data.body,
    isInternal: parsed.data.isInternal,
  });

  return NextResponse.json({ message: msg }, { status: 201 });
}
