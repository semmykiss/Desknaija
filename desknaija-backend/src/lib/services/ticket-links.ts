/**
 * ticket relationships: merge, parent/child links and duplicate
 * detection. Everything here is tenant-scoped and visibility-checked: a
 * ticket the actor cannot see does not exist for these operations.
 */
import { db } from "@/lib/db";
import {
  tickets,
  messages,
  ticketEvents,
  attachments,
  type Ticket,
} from "@/lib/db/schema";
import { and, eq, inArray, isNull, or, sql, desc, type SQL } from "drizzle-orm";
import { authorizeTicket } from "@/lib/authz/tickets";
import { isUuid } from "@/lib/authz/actor";
import { visibleTicketSql } from "@/lib/authz/scope";
import type { Actor } from "@/lib/authz/policy";
import { ServiceError } from "./errors";
import { addTicketEvent, notifyUsers } from "./events";
import { writeAudit } from "@/lib/audit";
import { getTicketStatusKeyForStage } from "./ticket-statuses";

/* -------------------------------------------------------------------------- */
/* Duplicate scoring (pure - unit tested)                                      */
/* -------------------------------------------------------------------------- */

const STOP_WORDS = new Set([
  "the",
  "a",
  "an",
  "and",
  "or",
  "is",
  "are",
  "to",
  "of",
  "in",
  "for",
  "on",
  "my",
  "our",
  "i",
]);

export function tokenize(text: string): string[] {
  return (text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t));
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let intersection = 0;
  for (const x of a) if (b.has(x)) intersection++;
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Similarity score in [0,1]: 70% subject / 30% body Jaccard, plus small
 * boosts for shared customer, department and type.
 */
export function scoreSimilarity(params: {
  subjectA: string;
  bodyA: string;
  subjectB: string;
  bodyB: string;
  sameCustomer?: boolean;
  sameDepartment?: boolean;
  sameType?: boolean;
}): number {
  const subjA = new Set(tokenize(params.subjectA));
  const subjB = new Set(tokenize(params.subjectB));
  const bodyA = new Set(tokenize(params.bodyA));
  const bodyB = new Set(tokenize(params.bodyB));
  let score = 0.7 * jaccard(subjA, subjB) + 0.3 * jaccard(bodyA, bodyB);
  if (params.sameCustomer) score += 0.15;
  if (params.sameDepartment) score += 0.05;
  if (params.sameType) score += 0.05;
  return Math.min(1, score);
}

export const DUPLICATE_THRESHOLD = 0.3;

/* -------------------------------------------------------------------------- */
/* Cycle detection (pure - unit tested)                                        */
/* -------------------------------------------------------------------------- */

/** True when linking `childId → newParentId` would create a parent cycle. */
export function createsCycle(params: {
  childId: string;
  newParentId: string;
  parentOf: (id: string) => string | null;
}): boolean {
  const { childId, newParentId, parentOf } = params;
  if (childId === newParentId) return true;
  let cursor: string | null = newParentId;
  let guard = 0;
  while (cursor && guard++ < 1000) {
    if (cursor === childId) return true;
    cursor = parentOf(cursor);
  }
  return false;
}

/* -------------------------------------------------------------------------- */
/* Queries                                                                     */
/* -------------------------------------------------------------------------- */

export type DuplicateCandidate = {
  id: string;
  number: number;
  subject: string;
  status: string;
  departmentId: string | null;
  customerId: string | null;
  type: string;
  createdAt: Date;
  score: number;
};

/**
 * Find likely duplicates for a prospective ticket. Candidates are limited to
 * open/pending, non-merged tickets the actor can see; scoring is in-memory.
 */
export async function findPossibleDuplicates(
  actor: Actor,
  tenantId: string,
  input: {
    subject: string;
    body?: string;
    customerId?: string | null;
    departmentId?: string | null;
  },
  limit = 5,
): Promise<DuplicateCandidate[]> {
  if (!input.subject || input.subject.trim().length < 3) return [];

  // Cheap SQL pre-filter: same customer OR any subject word matches.
  const words = tokenize(input.subject).slice(0, 5);
  const { listActiveTicketStatuses } = await import("./ticket-statuses");
  const activeStatusKeys = (await listActiveTicketStatuses(tenantId))
    .filter((s) => s.stage === "open" || s.stage === "pending")
    .map((s) => s.key);
  const conditions: SQL[] = [
    eq(tickets.tenantId, tenantId),
    inArray(
      tickets.status,
      activeStatusKeys.length ? activeStatusKeys : ["open", "pending"],
    ),
    isNull(tickets.mergedIntoId),
    visibleTicketSql(actor),
  ];
  const orParts: SQL[] = [];
  if (input.customerId) orParts.push(eq(tickets.customerId, input.customerId));
  for (const w of words)
    orParts.push(sql`${tickets.subject} ilike ${"%" + w + "%"}`);
  const orClause = orParts.length ? or(...orParts) : undefined;
  if (orClause) conditions.push(orClause);

  const rows = await db
    .select({
      id: tickets.id,
      number: tickets.number,
      subject: tickets.subject,
      status: tickets.status,
      departmentId: tickets.departmentId,
      customerId: tickets.customerId,
      type: tickets.type,
      createdAt: tickets.createdAt,
      body: messages.body,
    })
    .from(tickets)
    .leftJoin(
      messages,
      and(eq(messages.ticketId, tickets.id), eq(messages.isInternal, false)),
    )
    .where(and(...conditions))
    .orderBy(desc(tickets.createdAt))
    .limit(300);

  const scored: DuplicateCandidate[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    const score = scoreSimilarity({
      subjectA: input.subject,
      bodyA: input.body ?? "",
      subjectB: row.subject,
      bodyB: row.body ?? "",
      sameCustomer: Boolean(
        input.customerId && row.customerId === input.customerId,
      ),
      sameDepartment: Boolean(
        input.departmentId && row.departmentId === input.departmentId,
      ),
      sameType: false,
    });
    if (score >= DUPLICATE_THRESHOLD) {
      scored.push({
        id: row.id,
        number: row.number,
        subject: row.subject,
        status: row.status,
        departmentId: row.departmentId,
        customerId: row.customerId,
        type: row.type,
        createdAt: row.createdAt,
        score: Math.round(score * 100) / 100,
      });
    }
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}

/* -------------------------------------------------------------------------- */
/* Merge                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Merge `duplicateId` into `primaryId`: messages, events and attachments move
 * to the primary, missing custom fields/tags/followers are copied over, and
 * the duplicate is closed and marked `merged_into_id`. Nothing is deleted.
 */
export async function mergeTickets(
  actor: Actor,
  primaryId: string,
  duplicateId: string,
  reason?: string | null,
): Promise<{ primary: Ticket; duplicate: Ticket }> {
  if (primaryId === duplicateId)
    throw new ServiceError(400, "A ticket cannot be merged into itself");
  // Both tickets must be visible AND carry ticket.merge for this actor.
  await authorizeTicket(actor, primaryId, "ticket.merge");
  await authorizeTicket(actor, duplicateId, "ticket.merge");
  // The merged-away ticket moves to the tenant's closed-stage status.
  const closedStatusKey = await getTicketStatusKeyForStage(
    actor.tenantId,
    "closed",
  );

  const result = await db.transaction(async (tx) => {
    const [primaryRow] = await tx
      .select()
      .from(tickets)
      .where(
        and(eq(tickets.id, primaryId), eq(tickets.tenantId, actor.tenantId)),
      )
      .limit(1);
    const [duplicateRow] = await tx
      .select()
      .from(tickets)
      .where(
        and(eq(tickets.id, duplicateId), eq(tickets.tenantId, actor.tenantId)),
      )
      .limit(1);
    if (!primaryRow || !duplicateRow)
      throw new ServiceError(404, "Ticket not found");
    if (duplicateRow.mergedIntoId || duplicateRow.mergedAt) {
      throw new ServiceError(400, "That ticket has already been merged");
    }

    // Move history to the primary.
    await tx
      .update(messages)
      .set({ ticketId: primaryRow.id })
      .where(eq(messages.ticketId, duplicateRow.id));
    await tx
      .update(ticketEvents)
      .set({ ticketId: primaryRow.id })
      .where(eq(ticketEvents.ticketId, duplicateRow.id));
    await tx
      .update(attachments)
      .set({ ticketId: primaryRow.id })
      .where(eq(attachments.ticketId, duplicateRow.id));

    // Copy custom fields the primary is missing; union tags and followers.
    const pFields = (primaryRow.customFields as Record<string, unknown>) ?? {};
    const dFields =
      (duplicateRow.customFields as Record<string, unknown>) ?? {};
    const mergedFields: Record<string, unknown> = { ...dFields };
    for (const [k, v] of Object.entries(pFields)) {
      if (v !== undefined && v !== null && v !== "") mergedFields[k] = v;
    }
    const mergedTags = [
      ...new Set([...(primaryRow.tags ?? []), ...(duplicateRow.tags ?? [])]),
    ];
    const mergedFollowers = [
      ...new Set([
        ...(primaryRow.followers ?? []),
        ...(duplicateRow.followers ?? []),
      ]),
    ];

    const now = new Date();
    const [updatedPrimary] = await tx
      .update(tickets)
      .set({
        customFields: mergedFields,
        tags: mergedTags,
        followers: mergedFollowers,
        updatedAt: now,
      })
      .where(eq(tickets.id, primaryRow.id))
      .returning();
    const [updatedDuplicate] = await tx
      .update(tickets)
      .set({
        status: closedStatusKey,
        closedAt: now,
        mergedIntoId: primaryRow.id,
        mergedAt: now,
        updatedAt: now,
      })
      .where(eq(tickets.id, duplicateRow.id))
      .returning();

    return { primary: updatedPrimary, duplicate: updatedDuplicate };
  });

  await addTicketEvent({
    tenantId: actor.tenantId,
    ticketId: result.primary.id,
    type: "updated",
    actorId: actor.userId,
    actorName: actor.name,
    message: `merged duplicate #${result.duplicate.number} into this ticket${reason ? ` - ${reason}` : ""}`,
    meta: { mergedTicketId: result.duplicate.id },
  });
  await addTicketEvent({
    tenantId: actor.tenantId,
    ticketId: result.duplicate.id,
    type: "updated",
    actorId: actor.userId,
    actorName: actor.name,
    message: `merged into #${result.primary.number}${reason ? ` - ${reason}` : ""}`,
    meta: { mergedIntoId: result.primary.id },
  });

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "ticket.merged",
    entityType: "ticket",
    entityId: result.duplicate.id,
    details: {
      primaryTicketId: result.primary.id,
      primaryNumber: result.primary.number,
      duplicateNumber: result.duplicate.number,
      reason: reason ?? null,
    },
  });

  const targets = [
    ...new Set(
      [...(result.primary.followers ?? []), result.primary.assigneeId].filter(
        Boolean,
      ),
    ),
  ] as string[];
  if (targets.length) {
    await notifyUsers(actor.tenantId, targets, {
      title: `Ticket #${result.duplicate.number} merged into #${result.primary.number}`,
      body: result.primary.subject,
      type: "ticket",
      link: `/dashboard/tickets/${result.primary.id}`,
    });
  }

  return result;
}

/* -------------------------------------------------------------------------- */
/* Parent / child                                                              */
/* -------------------------------------------------------------------------- */

/** Link or unlink a parent ticket (cycle-safe, visibility-checked). */
export async function setParentTicket(
  actor: Actor,
  ticketId: string,
  parentId: string | null,
): Promise<Ticket> {
  const ticket = await authorizeTicket(actor, ticketId, "ticket.update");

  if (parentId === null) {
    const [updated] = await db
      .update(tickets)
      .set({ parentTicketId: null, updatedAt: new Date() })
      .where(
        and(eq(tickets.id, ticket.id), eq(tickets.tenantId, actor.tenantId)),
      )
      .returning();
    await addTicketEvent({
      tenantId: actor.tenantId,
      ticketId: ticket.id,
      type: "updated",
      actorId: actor.userId,
      actorName: actor.name,
      message: "removed the parent ticket link",
    });
    await writeAudit({
      tenantId: actor.tenantId,
      actorId: actor.userId,
      actorName: actor.name,
      action: "ticket.parent_updated",
      entityType: "ticket",
      entityId: ticket.id,
      details: { parentId: null },
    });
    return updated;
  }

  if (parentId === ticket.id)
    throw new ServiceError(400, "A ticket cannot be its own parent");
  const parent = await authorizeTicket(actor, parentId, "ticket.view");

  // Cycle check: preload the parent chain, then run the pure cycle test.
  const parents = new Map<string, string | null>();
  const collect = async (id: string): Promise<void> => {
    if (parents.has(id)) return;
    const [row] = await db
      .select({ parentTicketId: tickets.parentTicketId })
      .from(tickets)
      .where(and(eq(tickets.id, id), eq(tickets.tenantId, actor.tenantId)))
      .limit(1);
    parents.set(id, row?.parentTicketId ?? null);
    if (row?.parentTicketId) await collect(row.parentTicketId);
  };
  await collect(parent.id);
  if (
    createsCycle({
      childId: ticket.id,
      newParentId: parent.id,
      parentOf: (id) => parents.get(id) ?? null,
    })
  ) {
    throw new ServiceError(
      400,
      "That link would create a circular parent chain",
    );
  }

  const [updated] = await db
    .update(tickets)
    .set({ parentTicketId: parent.id, updatedAt: new Date() })
    .where(and(eq(tickets.id, ticket.id), eq(tickets.tenantId, actor.tenantId)))
    .returning();
  await addTicketEvent({
    tenantId: actor.tenantId,
    ticketId: ticket.id,
    type: "updated",
    actorId: actor.userId,
    actorName: actor.name,
    message: `linked to parent ticket #${parent.number}`,
    meta: { parentId: parent.id },
  });
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "ticket.parent_updated",
    entityType: "ticket",
    entityId: ticket.id,
    details: { parentId: parent.id, parentNumber: parent.number },
  });
  return updated;
}

/** Children of a ticket (visible to the actor only). */
export async function listChildTickets(
  actor: Actor,
  tenantId: string,
  ticketId: string,
): Promise<
  Array<Pick<Ticket, "id" | "number" | "subject" | "status" | "priority">>
> {
  return db
    .select({
      id: tickets.id,
      number: tickets.number,
      subject: tickets.subject,
      status: tickets.status,
      priority: tickets.priority,
    })
    .from(tickets)
    .where(
      and(
        eq(tickets.tenantId, tenantId),
        eq(tickets.parentTicketId, ticketId),
        visibleTicketSql(actor),
      ),
    )
    .orderBy(desc(tickets.createdAt));
}

/* -------------------------------------------------------------------------- */
/* Split a message into a new child ticket                                    */
/* -------------------------------------------------------------------------- */

/**
 * Split one message out of `ticketId` into a brand-new ticket linked to the
 * source as its parent. The original message stays on the source ticket (so
 * history is never lost) and a copy is added to the child via createTicket.
 */
export async function splitTicketMessage(
  actor: Actor,
  ticketId: string,
  messageId: string,
  opts: { subject?: string | null; body?: string | null } = {},
): Promise<{ ticket: Ticket; sourceNumber: number }> {
  // Must be able to see the source and create tickets in its scope.
  const source = await authorizeTicket(actor, ticketId, "ticket.create");
  if (!isUuid(messageId)) throw new ServiceError(404, "Message not found");

  const [sourceTicket] = await db
    .select()
    .from(tickets)
    .where(and(eq(tickets.id, ticketId), eq(tickets.tenantId, actor.tenantId)))
    .limit(1);
  if (!sourceTicket) throw new ServiceError(404, "Ticket not found");

  const [message] = await db
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.id, messageId),
        eq(messages.ticketId, ticketId),
        eq(messages.tenantId, actor.tenantId),
      ),
    )
    .limit(1);
  if (!message) throw new ServiceError(404, "Message not found");

  const rawSubject = (opts.subject ?? "").trim();
  const subject = (
    rawSubject || `Split from #${source.number}: ${sourceTicket.subject}`
  ).slice(0, 300);
  const body = (opts.body ?? "").trim() || message.body;

  const { createTicket } = await import("./tickets");
  const created = await createTicket({
    tenantId: actor.tenantId,
    subject: subject.length >= 2 ? subject : `Split from #${source.number}`,
    body,
    customerId: sourceTicket.customerId,
    priority: sourceTicket.priority,
    channel: sourceTicket.channel,
    type: sourceTicket.type,
    category: sourceTicket.category,
    departmentId: sourceTicket.departmentId,
    groupId: sourceTicket.groupId,
    tags: [...(sourceTicket.tags ?? [])],
    authorName: actor.name,
    authorId: actor.userId,
    source: `split:${sourceTicket.id}`,
  });

  const [child] = await db
    .update(tickets)
    .set({ parentTicketId: sourceTicket.id, updatedAt: new Date() })
    .where(
      and(eq(tickets.id, created.id), eq(tickets.tenantId, actor.tenantId)),
    )
    .returning();

  await addTicketEvent({
    tenantId: actor.tenantId,
    ticketId: sourceTicket.id,
    type: "updated",
    actorId: actor.userId,
    actorName: actor.name,
    message: `split a message into new ticket #${child.number}`,
    meta: {
      childTicketId: child.id,
      childNumber: child.number,
      messageId: message.id,
    },
  });
  await addTicketEvent({
    tenantId: actor.tenantId,
    ticketId: child.id,
    type: "updated",
    actorId: actor.userId,
    actorName: actor.name,
    message: `created by splitting a message from parent ticket #${source.number}`,
    meta: {
      parentTicketId: sourceTicket.id,
      parentNumber: source.number,
      messageId: message.id,
    },
  });
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "ticket.split",
    entityType: "ticket",
    entityId: child.id,
    details: {
      sourceTicketId: sourceTicket.id,
      sourceNumber: source.number,
      childNumber: child.number,
      messageId: message.id,
    },
  });

  return { ticket: child, sourceNumber: source.number };
}
