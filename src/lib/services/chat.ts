import { db } from "@/lib/db";
import {
  chatVisitors,
  chatConversations,
  chatMessages,
  tickets,
  messages,
  users,
  customers,
  ticketEvents,
  notifications,
} from "@/lib/db/schema";
import { eq, and, or, desc, asc, sql, inArray, isNull } from "drizzle-orm";
import { addTicketEvent, notifyUsers, getAgentIds } from "./events";
import { sendEmail } from "./email";
import { appUrl } from "./email";
import { token } from "./tickets";
import { publish } from "../chat-events";
import { syncVisitorContact } from "./contact-intelligence";

/* ---------- Visitors ---------- */

export async function getOrCreateVisitor(params: {
  tenantId: string;
  sessionId: string;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  company?: string | null;
  country?: string | null;
  city?: string | null;
  device?: string | null;
  browser?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}) {
  const { tenantId, sessionId, name, email, phone, company, country, city, device, browser, ipAddress, userAgent, metadata: incomingMeta } = params;

  let [visitor] = await db
    .select()
    .from(chatVisitors)
    .where(and(eq(chatVisitors.tenantId, tenantId), eq(chatVisitors.sessionId, sessionId)))
    .limit(1);

  if (visitor) {
    const updates: Record<string, unknown> = { lastSeenAt: new Date() };
    // Progressive profiling: only set if not already set
    if (name && !visitor.name) updates.name = name;
    if (email && !visitor.email) updates.email = email;
    if (phone && !visitor.phone) updates.phone = phone;
    if (company && !visitor.company) updates.company = company;
    if (country && !visitor.country) updates.country = country;
    if (city && !visitor.city) updates.city = city;
    if (device && !visitor.device) updates.device = device;
    if (browser && !visitor.browser) updates.browser = browser;
    if (ipAddress && !visitor.ipAddress) updates.ipAddress = ipAddress;
    if (userAgent && !visitor.userAgent) updates.userAgent = userAgent;
    // Merge visitor-context metadata (currentUrl, referrer, pageViews, planTier, leadScore, customVariables).
    // The `context` object is deep-merged so a partial update (e.g. a page navigation that only changes currentUrl/pageViews) doesn't wipe fields.
    if (incomingMeta && Object.keys(incomingMeta).length > 0) {
      const existing = (visitor.metadata ?? {}) as Record<string, unknown>;
      const incoming = incomingMeta as Record<string, unknown>;
      const merged: Record<string, unknown> = { ...existing, ...incoming };
      if (incoming.context && typeof incoming.context === "object") {
        merged.context = { ...((existing.context as object) ?? {}), ...(incoming.context as object) };
      }
      // Preserve planTier and leadScore from being overwritten by generic context nav updates
      if (incoming.planTier !== undefined) merged.planTier = incoming.planTier;
      if (incoming.leadScore !== undefined) merged.leadScore = incoming.leadScore;
      updates.metadata = merged;
    }
    if (Object.keys(updates).length > 1) {
      [visitor] = await db.update(chatVisitors).set(updates).where(eq(chatVisitors.id, visitor.id)).returning();
    }
    // Fire-and-forget: keep the visitor's contact record enriched & up to date
    void syncVisitorContact({ tenantId, visitorId: visitor.id });
    return visitor;
  }

  [visitor] = await db
    .insert(chatVisitors)
    .values({ tenantId, sessionId, name, email, phone, company, country, city, device, browser, ipAddress, userAgent, metadata: incomingMeta ?? {} })
    .returning();
  // New visitor → auto-save as a contact immediately
  void syncVisitorContact({ tenantId, visitorId: visitor.id });
  return visitor;
}

export async function listVisitors(params: {
  tenantId: string;
  status?: string;
  search?: string;
  limit?: number;
  /** When set, only visitors with a conversation visible to this user (own or unassigned) are returned. */
  restrictToUserId?: string | null;
}) {
  const { tenantId, search, limit = 50, restrictToUserId } = params;
  const conditions = [eq(chatVisitors.tenantId, tenantId)];
  if (restrictToUserId) {
    conditions.push(
      sql`exists (select 1 from chat_conversations c where c.visitor_id = ${chatVisitors.id} and c.tenant_id = ${tenantId} and (c.assignee_id is null or c.assignee_id = ${restrictToUserId}))`
    );
  }
  if (search) {
    conditions.push(
      sql`(${chatVisitors.name} ilike ${`%${search}%`} or ${chatVisitors.email} ilike ${`%${search}%`} or ${chatVisitors.sessionId} ilike ${`%${search}%`})`
    );
  }
  return await db
    .select()
    .from(chatVisitors)
    .where(and(...conditions))
    .orderBy(desc(chatVisitors.lastSeenAt))
    .limit(limit);
}

export async function getVisitor(params: { tenantId: string; id: string }) {
  const [row] = await db
    .select()
    .from(chatVisitors)
    .where(and(eq(chatVisitors.tenantId, params.tenantId), eq(chatVisitors.id, params.id)))
    .limit(1);
  return row ?? null;
}

/* ---------- Conversations ---------- */

export async function listConversations(params: {
  tenantId: string;
  status?: string;
  assigneeId?: string | null;
  search?: string;
  limit?: number;
  /** When set (non-tenant-scoped chat staff), only own or unassigned conversations are returned. */
  restrictToUserId?: string | null;
}) {
  const { tenantId, status, assigneeId, search, limit = 50, restrictToUserId } = params;
  const conditions: any[] = [eq(chatConversations.tenantId, tenantId)];
  if (restrictToUserId) {
    conditions.push(or(eq(chatConversations.assigneeId, restrictToUserId), isNull(chatConversations.assigneeId)));
  }
  if (status) conditions.push(eq(chatConversations.status, status));
  if (assigneeId) conditions.push(eq(chatConversations.assigneeId, assigneeId));
  if (search) {
    conditions.push(
      sql`exists (select 1 from chat_visitors v where v.id = ${chatConversations.visitorId} and (v.name ilike ${`%${search}%`} or v.email ilike ${`%${search}%`} or v.session_id ilike ${`%${search}%`}))`
    );
  }
  return await db
    .select({
      conversation: chatConversations,
      visitorName: chatVisitors.name,
      visitorEmail: chatVisitors.email,
      visitorSession: chatVisitors.sessionId,
      assigneeName: users.name,
      ticketNumber: tickets.number,
    })
    .from(chatConversations)
    .leftJoin(chatVisitors, eq(chatConversations.visitorId, chatVisitors.id))
    .leftJoin(users, eq(chatConversations.assigneeId, users.id))
    .leftJoin(tickets, eq(chatConversations.ticketId, tickets.id))
    .where(and(...conditions))
    .orderBy(desc(chatConversations.lastMessageAt ?? chatConversations.createdAt))
    .limit(limit);
}

export async function getConversation(params: { tenantId: string; id: string }) {
  const [row] = await db
    .select({
      conversation: chatConversations,
      visitor: chatVisitors,
      assignee: users,
      ticket: tickets,
    })
    .from(chatConversations)
    .leftJoin(chatVisitors, eq(chatConversations.visitorId, chatVisitors.id))
    .leftJoin(users, eq(chatConversations.assigneeId, users.id))
    .leftJoin(tickets, eq(chatConversations.ticketId, tickets.id))
    .where(and(eq(chatConversations.tenantId, params.tenantId), eq(chatConversations.id, params.id)))
    .limit(1);
  return row ?? null;
}

export async function createConversation(params: {
  tenantId: string;
  visitorId: string;
  subject?: string | null;
  assigneeId?: string | null;
  offline?: boolean;
}) {
  const [visitor] = await db
    .select({ id: chatVisitors.id })
    .from(chatVisitors)
    .where(and(eq(chatVisitors.id, params.visitorId), eq(chatVisitors.tenantId, params.tenantId)))
    .limit(1);
  if (!visitor) throw new Error("Visitor not found");
  if (params.assigneeId) {
    const [assignee] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, params.assigneeId), eq(users.tenantId, params.tenantId), eq(users.isActive, true)))
      .limit(1);
    if (!assignee) throw new Error("Assignee not found");
  }
  const [conv] = await db
    .insert(chatConversations)
    .values({
      tenantId: params.tenantId,
      visitorId: params.visitorId,
      subject: params.subject ?? null,
      assigneeId: params.assigneeId ?? null,
      offline: params.offline ?? false,
      status: "open",
    })
    .returning();
  return conv;
}

export async function assignConversation(params: {
  tenantId: string;
  conversationId: string;
  assigneeId: string | null;
  actorId: string;
  actorName: string;
}) {
  const [conv] = await db
    .update(chatConversations)
    .set({ assigneeId: params.assigneeId, updatedAt: new Date() })
    .where(
      and(eq(chatConversations.id, params.conversationId), eq(chatConversations.tenantId, params.tenantId))
    )
    .returning();
  if (!conv) throw new Error("Conversation not found");

  if (params.assigneeId) {
    const [assignee] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, params.assigneeId), eq(users.tenantId, params.tenantId), eq(users.isActive, true)))
      .limit(1);
    if (!assignee) throw new Error("Assignee not found");
    await notifyUsers(params.tenantId, [params.assigneeId], {
      title: "New chat assigned",
      body: `You've been assigned to a live chat.`,
      type: "chat",
      link: `/dashboard/chat/${conv.id}`,
    });
  }
  return conv;
}

/* ---------- Messages ---------- */

export async function listMessages(params: { tenantId: string; conversationId: string; limit?: number }) {
  return await db
    .select()
    .from(chatMessages)
    .where(
      and(eq(chatMessages.tenantId, params.tenantId), eq(chatMessages.conversationId, params.conversationId))
    )
    .orderBy(asc(chatMessages.createdAt))
    .limit(params.limit ?? 100);
}

export async function createMessage(params: {
  tenantId: string;
  conversationId: string;
  authorType: "agent" | "customer" | "system";
  authorId?: string | null;
  authorName: string;
  body: string;
  isInternal?: boolean;
}) {
  const [msg] = await db
    .insert(chatMessages)
    .values({
      tenantId: params.tenantId,
      conversationId: params.conversationId,
      authorType: params.authorType,
      authorId: params.authorId ?? null,
      authorName: params.authorName,
      body: params.body,
      isInternal: params.isInternal ?? false,
    })
    .returning();

  await db
    .update(chatConversations)
    .set({ lastMessageAt: new Date(), updatedAt: new Date() })
    .where(eq(chatConversations.id, params.conversationId));

  // Instant delivery to any connected SSE clients (agent + widget)
  publish(params.conversationId, "message", msg);

  return msg;
}

export async function updateConversationStatus(params: {
  tenantId: string;
  conversationId: string;
  status: string;
}) {
  const [conv] = await db
    .update(chatConversations)
    .set({ status: params.status, updatedAt: new Date() })
    .where(
      and(eq(chatConversations.id, params.conversationId), eq(chatConversations.tenantId, params.tenantId))
    )
    .returning();
  if (conv) publish(params.conversationId, "conversation", { status: params.status, assigneeId: conv.assigneeId });
  return conv;
}

/* ---------- Chat -> Ticket conversion ---------- */

export async function convertChatToTicket(params: {
  tenantId: string;
  conversationId: string;
  actorId: string;
  actorName: string;
}) {
  const conv = await getConversation({ tenantId: params.tenantId, id: params.conversationId });
  if (!conv) throw new Error("Conversation not found");
  if (conv.conversation.ticketId) throw new Error("Already converted to a ticket");

  const chatMsgRows = await listMessages({
    tenantId: params.tenantId,
    conversationId: params.conversationId,
  });
  const body = chatMsgRows.map((m) => `${m.authorName}: ${m.body}`).join("\n");

  // Find or create customer
  let customer = conv.visitor?.email
    ? (
        await db
          .select()
          .from(customers)
          .where(and(eq(customers.tenantId, params.tenantId), eq(customers.email, conv.visitor.email)))
          .limit(1)
      )[0]
    : null;
  if (!customer) {
    [customer] = await db
      .insert(customers)
      .values({
        tenantId: params.tenantId,
        name: conv.visitor?.name ?? "Chat Visitor",
        email: conv.visitor?.email ?? null,
        metadata: { source: "chat", visitorId: conv.visitor?.id },
      })
      .returning();
  }

  // Generate next ticket number
  const [{ nextNumber = 1 } = {}] = await db
    .select({ nextNumber: sql<number>`coalesce(max(${tickets.number}), 0) + 1` })
    .from(tickets)
    .where(eq(tickets.tenantId, params.tenantId));

  const { getDefaultDepartment } = await import("./rbac");
  const defaultDept = await getDefaultDepartment(params.tenantId);

  // Skill-based routing hint (Phase 3 vision): pick a department by keywords
  // in the transcript when no explicit department exists. This is a hint only —
  // the tenant's real departments are matched by name; otherwise default wins.
  let routedDeptId = defaultDept?.id ?? null;
  let routingHint: string | null = null;
  try {
    const { inferDepartmentHint, DEFAULT_ROUTING_RULES } = await import("@/lib/chat-routing");
    const hint = inferDepartmentHint(body, DEFAULT_ROUTING_RULES);
    if (hint) {
      routingHint = hint.departmentName ?? hint.departmentId;
      const { departments } = await import("@/lib/db/schema");
      const [matched] = await db
        .select({ id: departments.id })
        .from(departments)
        .where(and(eq(departments.tenantId, params.tenantId), eq(departments.name, routingHint)))
        .limit(1);
      if (matched) routedDeptId = matched.id;
    }
  } catch {
    /* routing hints are best-effort; never block conversion */
  }

  const [ticket] = await db
    .insert(tickets)
    .values({
      tenantId: params.tenantId,
      number: nextNumber,
      subject: conv.conversation.subject ?? "Live chat transcript",
      status: "open",
      priority: "medium",
      type: "question",
      channel: "chat",
      customerId: customer.id,
      assigneeId: conv.conversation.assigneeId ?? null,
      departmentId: routedDeptId,
      tags: routingHint ? ["chat-converted", `routed:${routingHint}`] : ["chat-converted"],
      metadata: { source: "chat", conversationId: conv.conversation.id, routingHint },
    })
    .returning();

  await db.insert(messages).values({
    tenantId: params.tenantId,
    ticketId: ticket.id,
    authorType: "system",
    authorId: params.actorId,
    authorName: params.actorName,
    body: `Converted from live chat. Transcript:\n${body}`,
    isInternal: true,
  });

  await addTicketEvent({
    tenantId: params.tenantId,
    ticketId: ticket.id,
    type: "created",
    actorId: params.actorId,
    actorName: params.actorName,
    message: "created the ticket from a live chat conversation",
  });

  await db.update(chatConversations).set({ ticketId: ticket.id }).where(eq(chatConversations.id, conv.conversation.id));

  const agentIds = await getAgentIds(params.tenantId);
  await notifyUsers(params.tenantId, agentIds, {
    title: `New ticket from chat #${ticket.number}`,
    body: conv.conversation.subject ?? "Live chat transcript",
    type: "ticket",
    link: `/dashboard/tickets/${ticket.id}`,
  });

  return ticket;
}

export async function getUnreadCount(params: { tenantId: string; userId?: string | null }) {
  const conditions = [eq(chatConversations.tenantId, params.tenantId), eq(chatConversations.status, "open")];
  if (params.userId) conditions.push(eq(chatConversations.assigneeId, params.userId));
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(chatConversations)
    .where(and(...conditions));
  return Number(row?.count ?? 0);
}

/* ---------- CSAT & agent availability ---------- */

/** Store a visitor's CSAT rating for a conversation (SalesIQ-style feedback). */
export async function setChatCsat(params: {
  tenantId: string;
  conversationId: string;
  rating: number;
  comment?: string | null;
}) {
  const [conv] = await db
    .update(chatConversations)
    .set({
      csatRating: params.rating,
      csatComment: params.comment ?? null,
      csatAt: new Date(),
      updatedAt: new Date(),
    })
    .where(
      and(eq(chatConversations.id, params.conversationId), eq(chatConversations.tenantId, params.tenantId))
    )
    .returning();
  return conv;
}

/** Count staff agents currently available — used to decide offline messaging. */
export async function countOnlineAgents(tenantId: string): Promise<number> {
  // Availability is a free-form varchar: online | away | busy | in_meeting | focus
  // Unset (null) is treated as online by isAvailabilityOnline().
  const agents = await db
    .select({ availability: users.availability })
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        eq(users.isActive, true),
        inArray(users.role, ["owner", "admin", "agent"])
      )
    );
  const { isAvailabilityOnline } = await import("@/lib/chat-engagement");
  return agents.filter((a) => isAvailabilityOnline(a.availability)).length;
}
