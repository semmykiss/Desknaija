import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import {
  listConversations,
  createConversation,
  getOrCreateVisitor,
  getUnreadCount,
} from "@/lib/services/chat";
import { z } from "zod";

const listQuery = z.object({
  status: z.string().optional(),
  assigneeId: z.string().uuid().optional(),
  search: z.string().optional(),
  limit: z.coerce.number().min(1).max(100).optional().default(50),
});

const createBody = z.object({
  visitorId: z.string().uuid(),
  subject: z.string().max(300).optional(),
  assigneeId: z.string().uuid().optional(),
});

export async function GET(req: Request) {
  const session = await getSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const parsed = listQuery.safeParse(Object.fromEntries(searchParams.entries()));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const conversations = await listConversations({
    tenantId: session.user.tenantId,
    status: parsed.data.status,
    assigneeId: parsed.data.assigneeId,
    search: parsed.data.search,
    limit: parsed.data.limit,
  });

  const unreadCount = await getUnreadCount({
    tenantId: session.user.tenantId,
    userId: session.user.role === "agent" ? session.user.id : null,
  });

  return NextResponse.json({ conversations, unreadCount });
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const parsed = createBody.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const conversation = await createConversation({
    tenantId: session.user.tenantId,
    visitorId: parsed.data.visitorId,
    subject: parsed.data.subject,
    assigneeId: parsed.data.assigneeId,
  });

  return NextResponse.json({ conversation }, { status: 201 });
}
