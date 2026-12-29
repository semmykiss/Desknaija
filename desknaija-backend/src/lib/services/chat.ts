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
import { publishConversation, publishInbox } from "../chat-events";
import { syncVisitorContact } from "./contact-intelligence";
import { writeAudit } from "@/lib/audit";
import { formatChatTranscript } from "@/lib/chat-transcript";
import {
  buildReplyPreview,
  remapReplyTarget,
  resolveForkMessages,
  validateReplyTarget,
  type ChatReplyPreview,
} from "@/lib/chat-replies";
import { ServiceError } from "./errors";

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
  const {
    tenantId,
    sessionId,
    name,
    email,
    phone,
    company,
    country,
    city,
    device,
    browser,
    ipAddress,
    userAgent,
    metadata: incomingMeta,
  } = params;

  let [visitor] = await db
    .select()
    .from(chatVisitors)
    .where(
      and(
        eq(chatVisitors.tenantId, tenantId),
        eq(chatVisitors.sessionId, sessionId),
      ),
    )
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
        merged.context = {
          ...((existing.context as object) ?? {}),
          ...(incoming.context as object),
        };
      }
      // Preserve planTier and leadScore from being overwritten by generic context nav updates
      if (incoming.planTier !== undefined) merged.planTier = incoming.planTier;
      if (incoming.leadScore !== undefined)
        merged.leadScore = incoming.leadScore;
      updates.metadata = merged;
    }
    if (Object.keys(updates).length > 1) {
      [visitor] = await db
        .update(chatVisitors)
        .set(updates)
        .where(eq(chatVisitors.id, visitor.id))
        .returning();
    }
    // Fire-and-forget: keep the visitor's contact record enriched & up to date
    void syncVisitorContact({ tenantId, visitorId: visitor.id });
    return visitor;
  }

  [visitor] = await db
    .insert(chatVisitors)
    .values({
      tenantId,
      sessionId,
      name,
      email,
      phone,
      company,
      country,
      city,
      device,
      browser,
      ipAddress,
      userAgent,
      metadata: incomingMeta ?? {},
    })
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
      sql`exists (select 1 from chat_conversations c where c.visitor_id = chat_visitors.id and c.tenant_id = ${tenantId} and (c.assignee_id is null or c.assignee_id = ${restrictToUserId}))`,
    );
  }
  if (search) {
    conditions.push(
      sql`(${chatVisitors.name} ilike ${`%${search}%`} or ${chatVisitors.email} ilike ${`%${search}%`} or ${chatVisitors.sessionId} ilike ${`%${search}%`})`,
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
    .where(
      and(
        eq(chatVisitors.tenantId, params.tenantId),
        eq(chatVisitors.id, params.id),
      ),
    )
    .limit(1);
  return row ?? null;
}

/* ---------- Conversations ---------- */

export async function listConversations(params: {
  tenantId: string;
  status?: string;
  assigneeId?: string | null;
  search?: string;
  /** Only conversations that contain a missed-call system entry. */
  missedOnly?: boolean;
  /** Only conversations that are still open or pending. */
  activeOnly?: boolean;
  /** Only conversations that are routed to or assigned to this user. */
  mineUserId?: string | null;
  /** Only conversations that have at least one call_log entry. */
  activeCallsOnly?: boolean;
  limit?: number;
  /** When set (non-tenant-scoped chat staff), only own or unassigned conversations are returned. */
  restrictToUserId?: string | null;
  /**
   * When provided (even empty), limits results to conversations assigned to
   * one of these users. Used by the silent Supervisor Monitor; an empty list
   * yields no rows.
   */
  allowedAssigneeIds?: string[];
}) {
  const {
    tenantId,
    assigneeId,
    search,
    missedOnly,
    activeOnly,
    mineUserId,
    activeCallsOnly,
    limit = 50,
    restrictToUserId,
    allowedAssigneeIds,
  } = params;
  const conditions: any[] = [eq(chatConversations.tenantId, tenantId)];
  if (restrictToUserId) {
    conditions.push(
      or(
        eq(chatConversations.assigneeId, restrictToUserId),
        isNull(chatConversations.assigneeId),
      ),
    );
  }
  if (allowedAssigneeIds !== undefined) {
    const ids = [...new Set(allowedAssigneeIds)];
    conditions.push(
      ids.length > 0
        ? inArray(chatConversations.assigneeId, ids)
        : sql`false`,
    );
  }
  const status =
    params.status && params.status !== "all" ? params.status : undefined;
  if (status) conditions.push(eq(chatConversations.status, status));
  if (assigneeId) conditions.push(eq(chatConversations.assigneeId, assigneeId));
  if (missedOnly) {
    conditions.push(
      sql`exists (select 1 from chat_messages m where m.conversation_id = ${chatConversations.id} and m.tenant_id = ${tenantId} and m.author_type = 'system' and m.body like 'Missed voice call%')`,
    );
  }
  if (activeOnly) {
    // Qualified: the list query joins tickets, which also has a status column.
    conditions.push(sql`${chatConversations.status} in ('open','pending')`);
  }
  if (mineUserId) {
    // "My assigned chats": directly assigned to the agent OR routed to them by
    // the live-chat routing engine (even if the assignment later changed).
    conditions.push(
      or(
        eq(chatConversations.assigneeId, mineUserId),
        sql`exists (select 1 from chat_routing_decisions rd where rd.tenant_id = ${tenantId} and rd.conversation_id = ${chatConversations.id} and rd.assignee_id = ${mineUserId})`,
      ),
    );
  }
  if (activeCallsOnly) {
    conditions.push(
      sql`exists (select 1 from call_log cl where cl.conversation_id = ${chatConversations.id})`,
    );
  }
  if (search) {
    conditions.push(
      sql`exists (select 1 from chat_visitors v where v.id = ${chatConversations.visitorId} and (v.name ilike ${`%${search}%`} or v.email ilike ${`%${search}%`} or v.session_id ilike ${`%${search}%`}))`,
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
    .orderBy(
      sql`coalesce(${chatConversations.lastMessageAt}, ${chatConversations.createdAt}) desc`,
    )
    .limit(limit);
}

export async function getConversation(params: {
  tenantId: string;
  id: string;
}) {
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
    .where(
      and(
        eq(chatConversations.tenantId, params.tenantId),
        eq(chatConversations.id, params.id),
      ),
    )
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
    .select({
      id: chatVisitors.id,
      name: chatVisitors.name,
      email: chatVisitors.email,
      sessionId: chatVisitors.sessionId,
    })
    .from(chatVisitors)
    .where(
      and(
        eq(chatVisitors.id, params.visitorId),
        eq(chatVisitors.tenantId, params.tenantId),
      ),
    )
    .limit(1);
  if (!visitor) throw new Error("Visitor not found");
  if (params.assigneeId) {
    const [assignee] = await db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.id, params.assigneeId),
          eq(users.tenantId, params.tenantId),
          eq(users.isActive, true),
        ),
      )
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

  // Real-time inbox push: a new chat appears immediately for signed-in agents.
  try {
    publishInbox(params.tenantId, "conversation.created", {
      conversation: conv,
      visitorName: visitor.name,
      visitorEmail: visitor.email,
      visitorSession: visitor.sessionId,
      assigneeId: conv.assigneeId,
      assigneeName: null,
    });
  } catch {
    /* push is best-effort */
  }
  return conv;
}

export async function assignConversation(params: {
  tenantId: string;
  conversationId: string;
  assigneeId: string | null;
  actorId: string;
  actorName: string;
}) {
  if (params.assigneeId) {
    const [assignee] = await db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.id, params.assigneeId),
          eq(users.tenantId, params.tenantId),
          eq(users.isActive, true),
        ),
      )
      .limit(1);
    if (!assignee) throw new Error("Assignee not found");
  }

  const [conv] = await db
    .update(chatConversations)
    .set({ assigneeId: params.assigneeId, updatedAt: new Date() })
    .where(
      and(
        eq(chatConversations.id, params.conversationId),
        eq(chatConversations.tenantId, params.tenantId),
      ),
    )
    .returning();
  if (!conv) throw new Error("Conversation not found");

  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.actorId,
    actorName: params.actorName,
    action: "chat.assigned",
    entityType: "chat_conversation",
    entityId: conv.id,
    details: { assigneeId: params.assigneeId },
  });

  publishConversation(conv.id, "conversation", {
    status: conv.status,
    assigneeId: conv.assigneeId,
    priority: conv.priority,
  });
  try {
    publishInbox(params.tenantId, "conversation.updated", {
      conversationId: conv.id,
      assigneeId: conv.assigneeId,
      status: conv.status,
      priority: conv.priority,
    });
  } catch {
    /* push is best-effort */
  }

  if (params.assigneeId) {
    await notifyUsers(params.tenantId, [params.assigneeId], {
      title: "New chat assigned",
      body: "You've been assigned to a live chat.",
      type: "chat",
      link: `/dashboard/chat/${conv.id}`,
    });
  }
  return conv;
}

/* ---------- Messages ---------- */

type ChatMessageRow = typeof chatMessages.$inferSelect;

export type ChatMessageView = ChatMessageRow & {
  replyTo: ChatReplyPreview | null;
};

/**
 * Attach the quoted target preview used by both the agent and widget clients.
 * One batched lookup keeps message listing to two queries regardless of count.
 */
async function attachReplyPreviews(
  tenantId: string,
  rows: ChatMessageRow[],
): Promise<ChatMessageView[]> {
  const replyIds = [
    ...new Set(
      rows
        .map((r) => r.replyToMessageId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  if (replyIds.length === 0) {
    return rows.map((row) => ({ ...row, replyTo: null }));
  }
  const targets = await db
    .select()
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.tenantId, tenantId),
        inArray(chatMessages.id, replyIds),
      ),
    );
  const byId = new Map(targets.map((t) => [t.id, t]));
  return rows.map((row) => {
    const target = row.replyToMessageId ? byId.get(row.replyToMessageId) : null;
    return { ...row, replyTo: target ? buildReplyPreview(target) : null };
  });
}

export async function listMessages(params: {
  tenantId: string;
  conversationId: string;
  limit?: number;
}) {
  const rows = await db
    .select()
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.tenantId, params.tenantId),
        eq(chatMessages.conversationId, params.conversationId),
      ),
    )
    .orderBy(asc(chatMessages.createdAt))
    .limit(params.limit ?? 100);
  return attachReplyPreviews(params.tenantId, rows);
}

export async function createMessage(params: {
  tenantId: string;
  conversationId: string;
  authorType: "agent" | "customer" | "system";
  authorId?: string | null;
  authorName: string;
  body: string;
  isInternal?: boolean;
  replyToMessageId?: string | null;
}) {
  const isInternal = params.isInternal ?? false;
  let replyReplyTo: ChatReplyPreview | null = null;
  if (params.replyToMessageId) {
    const [target] = await db
      .select()
      .from(chatMessages)
      .where(
        and(
          eq(chatMessages.id, params.replyToMessageId),
          eq(chatMessages.conversationId, params.conversationId),
          eq(chatMessages.tenantId, params.tenantId),
        ),
      )
      .limit(1);
    const check = validateReplyTarget(target, { isInternal });
    if (!check.ok || !target)
      throw new ServiceError(
        400,
        check.ok ? "Reply target not found" : check.error,
      );
    replyReplyTo = buildReplyPreview(target);
  }

  const [msg] = await db
    .insert(chatMessages)
    .values({
      tenantId: params.tenantId,
      conversationId: params.conversationId,
      authorType: params.authorType,
      authorId: params.authorId ?? null,
      authorName: params.authorName,
      body: params.body,
      isInternal,
      replyToMessageId: params.replyToMessageId ?? null,
    })
    .returning();
  const enriched: ChatMessageView = { ...msg, replyTo: replyReplyTo };

  await db
    .update(chatConversations)
    .set({ lastMessageAt: new Date(), updatedAt: new Date() })
    .where(eq(chatConversations.id, params.conversationId));

  // Instant delivery to any connected SSE clients (agent + widget)
  publishConversation(params.conversationId, "message", enriched);

  // Live inbox: lightweight push with the conversation's assignee for access filtering.
  try {
    const [conv] = await db
      .select({ assigneeId: chatConversations.assigneeId })
      .from(chatConversations)
      .where(
        and(
          eq(chatConversations.id, params.conversationId),
          eq(chatConversations.tenantId, params.tenantId),
        ),
      )
      .limit(1);
    publishInbox(params.tenantId, "message", {
      conversationId: params.conversationId,
      assigneeId: conv?.assigneeId ?? null,
      message: {
        id: msg.id,
        authorType: msg.authorType,
        authorName: msg.authorName,
        body: msg.body,
        isInternal: msg.isInternal,
        createdAt: msg.createdAt,
      },
    });
  } catch {
    /* push is best-effort */
  }

  return enriched;
}

/**
 * Branch a live chat into a new conversation for the same visitor, copying
 * the transcript through the chosen message. The fork is assigned to the
 * agent who created it so restricted-scope staff can continue immediately.
 */
export async function forkConversation(params: {
  tenantId: string;
  conversationId: string;
  messageId?: string | null;
  actorId: string;
  actorName: string;
  assigneeId?: string | null;
}) {
  const source = await getConversation({
    tenantId: params.tenantId,
    id: params.conversationId,
  });
  if (!source) throw new ServiceError(404, "Conversation not found");

  const sourceMessages = await db
    .select()
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.tenantId, params.tenantId),
        eq(chatMessages.conversationId, params.conversationId),
      ),
    )
    .orderBy(asc(chatMessages.createdAt), asc(chatMessages.id));
  const selection = resolveForkMessages(
    sourceMessages,
    params.messageId ?? null,
  );
  if (!selection.ok) throw new ServiceError(404, selection.error);

  const actorExists = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.id, params.actorId),
        eq(users.tenantId, params.tenantId),
        eq(users.isActive, true),
      ),
    )
    .limit(1);
  if (!actorExists.length)
    throw new ServiceError(
      400,
      "Actor is not an active user in this workspace",
    );

  const finalAssigneeId = params.assigneeId || params.actorId;

  const forked = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(chatConversations)
      .values({
        tenantId: params.tenantId,
        visitorId: source.conversation.visitorId,
        subject: source.conversation.subject,
        assigneeId: finalAssigneeId,
        priority: source.conversation.priority,
        offline: source.conversation.offline,
        status: "open",
        forkedFromConversationId: source.conversation.id,
        forkedFromMessageId: params.messageId ?? null,
        lastMessageAt: new Date(),
      })
      .returning();

    const idMap = new Map<string, string>();
    for (const original of selection.messages) {
      const [copy] = await tx
        .insert(chatMessages)
        .values({
          tenantId: params.tenantId,
          conversationId: created.id,
          authorType: original.authorType,
          authorId: original.authorId,
          authorName: original.authorName,
          body: original.body,
          isInternal: original.isInternal,
          replyToMessageId: remapReplyTarget(original.replyToMessageId, idMap),
          createdAt: original.createdAt,
        })
        .returning({ id: chatMessages.id });
      idMap.set(original.id, copy.id);
    }
    return { conversation: created, copied: selection.messages.length };
  });

  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.actorId,
    actorName: params.actorName,
    action: "chat.forked",
    entityType: "chat_conversation",
    entityId: forked.conversation.id,
    details: {
      sourceConversationId: source.conversation.id,
      sourceMessageId: params.messageId ?? null,
      copiedMessages: forked.copied,
    },
  });

  try {
    publishInbox(params.tenantId, "conversation.created", {
      conversation: forked.conversation,
      visitorName: source.visitor?.name ?? null,
      visitorEmail: source.visitor?.email ?? null,
      visitorSession: source.visitor?.sessionId ?? null,
      assigneeId: forked.conversation.assigneeId,
      assigneeName: params.actorName,
    });
  } catch {
    /* push is best-effort */
  }

  return forked.conversation;
}

export async function updateConversationStatus(params: {
  tenantId: string;
  conversationId: string;
  status: string;
  actorId?: string;
  actorName?: string;
}) {
  const [conv] = await db
    .update(chatConversations)
    .set({ status: params.status, updatedAt: new Date() })
    .where(
      and(
        eq(chatConversations.id, params.conversationId),
        eq(chatConversations.tenantId, params.tenantId),
      ),
    )
    .returning();
  if (conv) {
    await writeAudit({
      tenantId: params.tenantId,
      actorId: params.actorId ?? null,
      actorName: params.actorName ?? null,
      action: "chat.status_changed",
      entityType: "chat_conversation",
      entityId: conv.id,
      details: { status: params.status },
    });
    publishConversation(params.conversationId, "conversation", {
      status: params.status,
      assigneeId: conv.assigneeId,
      priority: conv.priority,
    });
    try {
      publishInbox(params.tenantId, "conversation.updated", {
        conversationId: conv.id,
        status: conv.status,
        assigneeId: conv.assigneeId,
        priority: conv.priority,
      });
    } catch {
      /* push is best-effort */
    }
  }
  return conv;
}

export async function updateConversationPriority(params: {
  tenantId: string;
  conversationId: string;
  priority: string;
  actorId?: string;
  actorName?: string;
}) {
  const [conv] = await db
    .update(chatConversations)
    .set({ priority: params.priority, updatedAt: new Date() })
    .where(
      and(
        eq(chatConversations.id, params.conversationId),
        eq(chatConversations.tenantId, params.tenantId),
      ),
    )
    .returning();
  if (conv) {
    await writeAudit({
      tenantId: params.tenantId,
      actorId: params.actorId ?? null,
      actorName: params.actorName ?? null,
      action: "chat.priority_changed",
      entityType: "chat_conversation",
      entityId: conv.id,
      details: { priority: params.priority },
    });
    publishConversation(params.conversationId, "conversation", {
      status: conv.status,
      assigneeId: conv.assigneeId,
      priority: conv.priority,
    });
    try {
      publishInbox(params.tenantId, "conversation.updated", {
        conversationId: conv.id,
        status: conv.status,
        assigneeId: conv.assigneeId,
        priority: conv.priority,
      });
    } catch {
      /* push is best-effort */
    }
  }
  return conv;
}

/* ---------- Chat -> Ticket conversion ---------- */

export async function convertChatToTicket(params: {
  tenantId: string;
  conversationId: string;
  actorId: string;
  actorName: string;
}) {
  const conv = await getConversation({
    tenantId: params.tenantId,
    id: params.conversationId,
  });
  if (!conv) throw new Error("Conversation not found");
  if (conv.conversation.ticketId)
    throw new Error("Already converted to a ticket");

  const chatMsgRows = await listMessages({
    tenantId: params.tenantId,
    conversationId: params.conversationId,
  });
  const body = chatMsgRows.map((m) => `${m.authorName}: ${m.body}`).join("\n");
  const transcriptBody = formatChatTranscript(chatMsgRows);

  // Find or create customer
  let customer = conv.visitor?.email
    ? (
        await db
          .select()
          .from(customers)
          .where(
            and(
              eq(customers.tenantId, params.tenantId),
              eq(customers.email, conv.visitor.email),
            ),
          )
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
    .select({
      nextNumber: sql<number>`coalesce(max(${tickets.number}), 0) + 1`,
    })
    .from(tickets)
    .where(eq(tickets.tenantId, params.tenantId));

  const { getDefaultDepartment } = await import("./rbac");
  const defaultDept = await getDefaultDepartment(params.tenantId);

  // Tier 2: prefer the department hint from the routing decision that assigned
  // this conversation; fall back to the generic keyword hint, then the default.
  let routedDeptId = defaultDept?.id ?? null;
  let routingHint: string | null = null;
  try {
    const { chatRoutingDecisions, chatRoutingRules, departments } =
      await import("@/lib/db/schema");
    const [decision] = await db
      .select({ ruleId: chatRoutingDecisions.ruleId })
      .from(chatRoutingDecisions)
      .where(
        and(
          eq(chatRoutingDecisions.tenantId, params.tenantId),
          eq(chatRoutingDecisions.conversationId, params.conversationId),
        ),
      )
      .orderBy(desc(chatRoutingDecisions.createdAt))
      .limit(1);
    let ruleDeptId: string | null = null;
    if (decision?.ruleId) {
      const [rule] = await db
        .select({
          departmentId: chatRoutingRules.departmentId,
          name: chatRoutingRules.name,
        })
        .from(chatRoutingRules)
        .where(eq(chatRoutingRules.id, decision.ruleId))
        .limit(1);
      if (rule?.departmentId) {
        const [matched] = await db
          .select({ id: departments.id })
          .from(departments)
          .where(
            and(
              eq(departments.id, rule.departmentId),
              eq(departments.tenantId, params.tenantId),
            ),
          )
          .limit(1);
        if (matched) {
          routedDeptId = matched.id;
          routingHint = rule.name;
        }
      }
    }
    if (!routingHint) {
      const { inferDepartmentHint, DEFAULT_ROUTING_RULES } =
        await import("@/lib/chat-routing");
      const hint = inferDepartmentHint(body, DEFAULT_ROUTING_RULES);
      if (hint) {
        routingHint = hint.departmentName ?? hint.departmentId;
        const [matched] = await db
          .select({ id: departments.id })
          .from(departments)
          .where(
            and(
              eq(departments.tenantId, params.tenantId),
              eq(departments.name, routingHint),
            ),
          )
          .limit(1);
        if (matched) routedDeptId = matched.id;
      }
    }
  } catch {
    /* routing hints are best-effort; never block conversion */
  }

  // Carry the conversation's status and priority into the ticket so the agent
  // does not have to re-set them after conversion. Chat status shares the
  // ticket status vocabulary; unknown values fall back to the safe default.
  const chatStatus = conv.conversation.status;
  const ticketStatus =
    chatStatus === "pending" ||
    chatStatus === "resolved" ||
    chatStatus === "closed"
      ? chatStatus
      : "open";
  const chatPriority = conv.conversation.priority;
  const ticketPriority =
    chatPriority === "low" ||
    chatPriority === "high" ||
    chatPriority === "urgent"
      ? chatPriority
      : "medium";

  const [ticket] = await db
    .insert(tickets)
    .values({
      tenantId: params.tenantId,
      number: nextNumber,
      subject: conv.conversation.subject ?? "Live chat transcript",
      status: ticketStatus,
      priority: ticketPriority,
      type: "question",
      channel: "chat",
      customerId: customer.id,
      assigneeId: conv.conversation.assigneeId ?? null,
      departmentId: routedDeptId,
      tags: routingHint
        ? ["chat-converted", `routed:${routingHint}`]
        : ["chat-converted"],
      metadata: {
        source: "chat",
        conversationId: conv.conversation.id,
        routingHint,
      },
    })
    .returning();

  await db.insert(messages).values({
    tenantId: params.tenantId,
    ticketId: ticket.id,
    authorType: "system",
    authorId: params.actorId,
    authorName: params.actorName,
    body: transcriptBody,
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

  await db
    .update(chatConversations)
    .set({ ticketId: ticket.id })
    .where(eq(chatConversations.id, conv.conversation.id));

  const agentIds = await getAgentIds(params.tenantId);
  await notifyUsers(params.tenantId, agentIds, {
    title: `New ticket from chat #${ticket.number}`,
    body: conv.conversation.subject ?? "Live chat transcript",
    type: "ticket",
    link: `/dashboard/tickets/${ticket.id}`,
  });

  return ticket;
}

export async function getUnreadCount(params: {
  tenantId: string;
  userId?: string | null;
}) {
  const conditions = [
    eq(chatConversations.tenantId, params.tenantId),
    eq(chatConversations.status, "open"),
  ];
  if (params.userId)
    conditions.push(eq(chatConversations.assigneeId, params.userId));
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
      and(
        eq(chatConversations.id, params.conversationId),
        eq(chatConversations.tenantId, params.tenantId),
      ),
    )
    .returning();
  return conv;
}

/** Count staff agents currently available - used to decide offline messaging. */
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
        inArray(users.role, ["owner", "admin", "agent"]),
      ),
    );
  const { isAvailabilityOnline } = await import("@/lib/chat-engagement");
  return agents.filter((a) => isAvailabilityOnline(a.availability)).length;
}
