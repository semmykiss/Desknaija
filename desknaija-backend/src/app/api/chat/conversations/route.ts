import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { chatRestrictToUserId } from "@/lib/authz/chat";
import {
  listConversations,
  createConversation,
  getUnreadCount,
} from "@/lib/services/chat";
import { z } from "zod";

const listQuery = z.object({
  status: z.string().optional(),
  assigneeId: z.string().uuid().optional(),
  search: z.string().optional(),
  filter: z.enum(["missed", "active", "active-calls", "mine"]).optional(),
  limit: z.coerce.number().min(1).max(100).optional().default(50),
});

const createBody = z.object({
  visitorId: z.string().uuid(),
  subject: z.string().max(300).optional(),
  assigneeId: z.string().uuid().optional(),
});

export async function GET(req: Request) {
  const guard = await guardPermission("chat.view");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const { searchParams } = new URL(req.url);
  const parsed = listQuery.safeParse(
    Object.fromEntries(searchParams.entries()),
  );
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const restrictToUserId = chatRestrictToUserId(actor);
  const [conversations, unreadCount] = await Promise.all([
    listConversations({
      tenantId: actor.tenantId,
      status: parsed.data.status === "all" ? undefined : parsed.data.status,
      assigneeId: parsed.data.assigneeId,
      search: parsed.data.search,
      missedOnly: parsed.data.filter === "missed",
      activeOnly: parsed.data.filter === "active",
      activeCallsOnly: parsed.data.filter === "active-calls",
      mineUserId: parsed.data.filter === "mine" ? actor.userId : null,
      limit: parsed.data.limit,
      restrictToUserId,
    }),
    getUnreadCount({
      tenantId: actor.tenantId,
      userId: restrictToUserId,
    }),
  ]);

  return NextResponse.json({ conversations, unreadCount });
}

export async function POST(req: Request) {
  const guard = await guardPermission("chat.reply");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const body = await readJson(req);
  const parsed = createBody.safeParse(body);
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  try {
    const conversation = await createConversation({
      tenantId: actor.tenantId,
      visitorId: parsed.data.visitorId,
      subject: parsed.data.subject,
      assigneeId: parsed.data.assigneeId,
    });
    return NextResponse.json({ conversation }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
