/**
 * approval requests service.
 *
 * Ticket-linked approval requests (refunds, concessions, priority overrides):
 * agents with `approval.request` raise them on tickets they can see, people
 * whose roles bundle `approval.decide` approve/reject them, and every state
 * change is audited + added to the ticket timeline. Expiry is evaluated
 * lazily on read/decide (no cron required). The workflow engine can also
 * raise approvals via `recordApprovalRequest` (create_approval step).
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  approvalRequests,
  roleAssignments,
  rolePermissions,
  tickets,
  users,
  type ApprovalRequest,
} from "@/lib/db/schema";
import { hasPermission, type Actor } from "@/lib/authz/policy";
import { authorizeTicket } from "@/lib/authz/tickets";
import { writeAudit } from "@/lib/audit";
import { ServiceError } from "./errors";
import { addTicketEvent, notifyUsers } from "./events";
import { requireWorkflowEnabled } from "./workflows";
import {
  APPROVAL_DECISIONS,
  APPROVAL_STATUSES,
  isApprovalExpired as pureIsApprovalExpired,
} from "@/lib/workflows/approvals";

export { APPROVAL_DECISIONS, APPROVAL_STATUSES };

/** Expiry check re-exported from the pure module (see @/lib/workflows/approvals). */
export function isApprovalExpired(
  row: Pick<ApprovalRow, "status" | "expiresAt">,
  now: Date,
): boolean {
  return pureIsApprovalExpired(row, now);
}

export type ApprovalView = {
  id: string;
  ticketId: string | null;
  ticketNumber: number | null;
  ticketSubject: string | null;
  title: string;
  reason: string | null;
  amount: number | null;
  status: string;
  requestedBy: { id: string; name: string } | null;
  requestedAt: string;
  expiresAt: string | null;
  decidedBy: { id: string; name: string } | null;
  decidedAt: string | null;
  decisionNote: string | null;
};

type ApprovalRow = typeof approvalRequests.$inferSelect;

function serializeApproval(
  row: ApprovalRow,
  ctx: {
    ticketNumber?: number | null;
    ticketSubject?: string | null;
    requesterName?: string | null;
    deciderName?: string | null;
  },
): ApprovalView {
  return {
    id: row.id,
    ticketId: row.ticketId ?? null,
    ticketNumber: ctx.ticketNumber ?? null,
    ticketSubject: ctx.ticketSubject ?? null,
    title: row.title,
    reason: row.reason ?? null,
    amount:
      row.amount !== null && row.amount !== undefined
        ? Number(row.amount)
        : null,
    status: row.status,
    requestedBy: row.requestedBy
      ? { id: row.requestedBy, name: ctx.requesterName ?? "Former member" }
      : null,
    requestedAt: new Date(row.requestedAt).toISOString(),
    expiresAt: row.expiresAt ? new Date(row.expiresAt).toISOString() : null,
    decidedBy: row.decidedBy
      ? { id: row.decidedBy, name: ctx.deciderName ?? "Former member" }
      : null,
    decidedAt: row.decidedAt ? new Date(row.decidedAt).toISOString() : null,
    decisionNote: row.decisionNote ?? null,
  };
}

/** Active tenant members whose roles bundle `approval.decide`. */
export async function findApprovalApprovers(
  tenantId: string,
): Promise<string[]> {
  const rows = await db
    .select({ userId: roleAssignments.userId })
    .from(roleAssignments)
    .innerJoin(
      rolePermissions,
      eq(rolePermissions.roleId, roleAssignments.roleId),
    )
    .where(
      and(
        eq(roleAssignments.tenantId, tenantId),
        eq(roleAssignments.isActive, true),
        eq(rolePermissions.permissionCode, "approval.decide"),
      ),
    );
  const ids = [...new Set(rows.map((r) => r.userId))];
  if (!ids.length) return [];
  const active = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        eq(users.isActive, true),
        inArray(users.id, ids),
      ),
    );
  return active.map((a) => a.id);
}

async function notifyApprovers(
  tenantId: string,
  title: string,
  ticketId: string | null,
  ticketNumber: number | null,
) {
  const approvers = await findApprovalApprovers(tenantId);
  if (!approvers.length) return;
  await notifyUsers(tenantId, approvers, {
    title: `Approval requested${ticketNumber ? `: ticket #${ticketNumber}` : ""}`,
    body: title,
    type: "approval",
    link: ticketId ? `/dashboard/tickets/${ticketId}` : "/dashboard/approvals",
  });
}

// ---------------------------------------------------------------------------
// Internal record path (also used by the workflow engine)
// ---------------------------------------------------------------------------

export async function recordApprovalRequest(params: {
  tenantId: string;
  ticketId: string;
  title: string;
  reason: string | null;
  amount: number | null;
  requestedBy: string | null;
  actorName?: string | null;
  source: string;
  expiresAt?: Date | null;
}): Promise<ApprovalView> {
  const [row] = await db
    .insert(approvalRequests)
    .values({
      tenantId: params.tenantId,
      ticketId: params.ticketId,
      title: params.title,
      reason: params.reason,
      amount:
        params.amount !== null && params.amount !== undefined
          ? String(params.amount)
          : null,
      status: "pending",
      requestedBy: params.requestedBy,
      expiresAt: params.expiresAt ?? null,
    })
    .returning();

  const [ticket] = await db
    .select({ number: tickets.number, subject: tickets.subject })
    .from(tickets)
    .where(eq(tickets.id, params.ticketId))
    .limit(1);

  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.requestedBy,
    actorName: params.actorName ?? null,
    action: "approval.requested",
    entityType: "approval_request",
    entityId: row.id,
    details: {
      title: params.title,
      amount: params.amount,
      ticketId: params.ticketId,
      source: params.source,
    },
  });

  await addTicketEvent({
    tenantId: params.tenantId,
    ticketId: params.ticketId,
    type: "approval",
    actorId: params.requestedBy,
    actorName: params.actorName ?? "Workflow",
    message: `Requested approval "${params.title}" (${params.source})`,
    meta: { approvalId: row.id },
  });

  await notifyApprovers(
    params.tenantId,
    params.title,
    params.ticketId,
    ticket?.number ?? null,
  );

  return serializeApproval(row, {
    ticketNumber: ticket?.number ?? null,
    ticketSubject: ticket?.subject ?? null,
  });
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function createApprovalRequest(
  actor: Actor,
  body: unknown,
): Promise<ApprovalView> {
  if (!hasPermission(actor, "approval.request")) {
    throw new ServiceError(403, "Missing permission: approval.request");
  }
  await requireWorkflowEnabled(actor.tenantId);
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new ServiceError(400, "Invalid approval request");
  const input = body as Record<string, unknown>;

  const ticketId = typeof input.ticketId === "string" ? input.ticketId : "";
  await authorizeTicket(actor, ticketId, "ticket.view");

  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (title.length < 2 || title.length > 200)
    throw new ServiceError(400, "Title must be 2-200 characters");

  let reason: string | null = null;
  if (
    input.reason !== undefined &&
    input.reason !== null &&
    input.reason !== ""
  ) {
    if (typeof input.reason !== "string")
      throw new ServiceError(400, "Reason must be a string");
    reason = input.reason.trim();
    if (reason.length > 2000)
      throw new ServiceError(400, "Reason must be at most 2000 characters");
  }

  let amount: number | null = null;
  if (
    input.amount !== undefined &&
    input.amount !== null &&
    input.amount !== ""
  ) {
    amount = Number(input.amount);
    if (!Number.isFinite(amount) || amount < 0)
      throw new ServiceError(400, "Amount must be a positive number");
    if (amount > 9999999999.99)
      throw new ServiceError(400, "Amount is too large");
    amount = Math.round(amount * 100) / 100;
  }

  let expiresAt: Date | null = null;
  if (
    input.expiresAt !== undefined &&
    input.expiresAt !== null &&
    input.expiresAt !== ""
  ) {
    if (typeof input.expiresAt !== "string")
      throw new ServiceError(400, "expiresAt must be an ISO 8601 timestamp");
    const date = new Date(input.expiresAt);
    if (Number.isNaN(date.getTime()))
      throw new ServiceError(400, "expiresAt must be an ISO 8601 timestamp");
    if (date.getTime() <= Date.now())
      throw new ServiceError(400, "expiresAt must be in the future");
    if (date.getTime() > Date.now() + 90 * 24 * 60 * 60 * 1000) {
      throw new ServiceError(400, "expiresAt must be at most 90 days ahead");
    }
    expiresAt = date;
  }

  // One pending request per ticket+title keeps double-submits from piling up.
  const [dup] = await db
    .select({ id: approvalRequests.id })
    .from(approvalRequests)
    .where(
      and(
        eq(approvalRequests.tenantId, actor.tenantId),
        eq(approvalRequests.ticketId, ticketId),
        eq(approvalRequests.status, "pending"),
        eq(approvalRequests.title, title),
      ),
    )
    .limit(1);
  if (dup)
    throw new ServiceError(
      409,
      "A pending approval with this title already exists on the ticket",
    );

  return recordApprovalRequest({
    tenantId: actor.tenantId,
    ticketId,
    title,
    reason,
    amount,
    requestedBy: actor.userId,
    actorName: actor.name,
    source: "dashboard request",
    expiresAt,
  });
}

export async function listApprovalRequests(
  actor: Actor,
  opts: {
    status?: string | null;
    ticketId?: string | null;
    limit?: number;
  } = {},
): Promise<ApprovalView[]> {
  if (!hasPermission(actor, "approval.view")) {
    throw new ServiceError(403, "Missing permission: approval.view");
  }
  await requireWorkflowEnabled(actor.tenantId);

  const limit = Math.min(
    Math.max(Math.trunc(Number(opts.limit) || 100), 1),
    200,
  );
  const conditions = [eq(approvalRequests.tenantId, actor.tenantId)];
  if (opts.status) {
    if (
      !APPROVAL_STATUSES.includes(
        opts.status as (typeof APPROVAL_STATUSES)[number],
      )
    ) {
      throw new ServiceError(400, "Unknown status filter");
    }
    conditions.push(eq(approvalRequests.status, opts.status));
  }
  if (opts.ticketId) {
    conditions.push(eq(approvalRequests.ticketId, opts.ticketId));
  }

  let rows = await db
    .select()
    .from(approvalRequests)
    .where(and(...conditions))
    .orderBy(desc(approvalRequests.requestedAt))
    .limit(limit);

  // Lazy expiry: pending requests past their deadline flip to expired on read.
  const now = new Date();
  const expiring = rows.filter((r) => isApprovalExpired(r, now));
  if (expiring.length) {
    await db
      .update(approvalRequests)
      .set({ status: "expired" })
      .where(
        inArray(
          approvalRequests.id,
          expiring.map((r) => r.id),
        ),
      );
    rows = rows.map((r) =>
      isApprovalExpired(r, now) ? { ...r, status: "expired" } : r,
    );
  }

  const ticketIds = [
    ...new Set(
      rows.map((r) => r.ticketId).filter((v): v is string => Boolean(v)),
    ),
  ];
  const userIds = [
    ...new Set(
      rows
        .flatMap((r) => [r.requestedBy, r.decidedBy])
        .filter((v): v is string => Boolean(v)),
    ),
  ];
  const ticketRows = ticketIds.length
    ? await db
        .select({
          id: tickets.id,
          number: tickets.number,
          subject: tickets.subject,
        })
        .from(tickets)
        .where(inArray(tickets.id, ticketIds))
    : [];
  const userRows = userIds.length
    ? await db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, userIds))
    : [];
  const ticketMap = new Map(ticketRows.map((t) => [t.id, t]));
  const userMap = new Map(userRows.map((u) => [u.id, u.name]));

  return rows.map((r) =>
    serializeApproval(r, {
      ticketNumber: r.ticketId
        ? (ticketMap.get(r.ticketId)?.number ?? null)
        : null,
      ticketSubject: r.ticketId
        ? (ticketMap.get(r.ticketId)?.subject ?? null)
        : null,
      requesterName: r.requestedBy
        ? (userMap.get(r.requestedBy) ?? null)
        : null,
      deciderName: r.decidedBy ? (userMap.get(r.decidedBy) ?? null) : null,
    }),
  );
}

export async function getApprovalRequest(
  actor: Actor,
  id: string,
): Promise<ApprovalView> {
  if (!hasPermission(actor, "approval.view")) {
    throw new ServiceError(403, "Missing permission: approval.view");
  }
  await requireWorkflowEnabled(actor.tenantId);
  const [row] = await db
    .select()
    .from(approvalRequests)
    .where(
      and(
        eq(approvalRequests.id, id),
        eq(approvalRequests.tenantId, actor.tenantId),
      ),
    )
    .limit(1);
  if (!row) throw new ServiceError(404, "Approval request not found");
  const list = await listApprovalRequests(actor, {
    ticketId: row.ticketId,
    limit: 200,
  });
  return list.find((a) => a.id === row.id) ?? serializeApproval(row, {});
}

export async function decideApprovalRequest(
  actor: Actor,
  id: string,
  body: unknown,
): Promise<ApprovalView> {
  if (!hasPermission(actor, "approval.decide")) {
    throw new ServiceError(403, "Missing permission: approval.decide");
  }
  await requireWorkflowEnabled(actor.tenantId);
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new ServiceError(400, "Invalid decision");
  const input = body as Record<string, unknown>;

  const decision = typeof input.decision === "string" ? input.decision : "";
  if (
    !APPROVAL_DECISIONS.includes(
      decision as (typeof APPROVAL_DECISIONS)[number],
    )
  ) {
    throw new ServiceError(400, "Decision must be approved or rejected");
  }
  let note: string | null = null;
  if (input.note !== undefined && input.note !== null && input.note !== "") {
    if (typeof input.note !== "string")
      throw new ServiceError(400, "Note must be a string");
    note = input.note.trim();
    if (note.length > 1000)
      throw new ServiceError(400, "Note must be at most 1000 characters");
  }

  const [existing] = await db
    .select()
    .from(approvalRequests)
    .where(
      and(
        eq(approvalRequests.id, id),
        eq(approvalRequests.tenantId, actor.tenantId),
      ),
    )
    .limit(1);
  if (!existing) throw new ServiceError(404, "Approval request not found");

  const now = new Date();
  if (isApprovalExpired(existing, now)) {
    await db
      .update(approvalRequests)
      .set({ status: "expired" })
      .where(eq(approvalRequests.id, id));
    throw new ServiceError(409, "Approval request has expired");
  }
  if (existing.status !== "pending") {
    throw new ServiceError(
      409,
      `Approval request is already ${existing.status}`,
    );
  }

  const [row] = await db
    .update(approvalRequests)
    .set({
      status: decision,
      decidedBy: actor.userId,
      decidedAt: now,
      decisionNote: note,
    })
    .where(
      and(
        eq(approvalRequests.id, id),
        eq(approvalRequests.tenantId, actor.tenantId),
      ),
    )
    .returning();

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: decision === "approved" ? "approval.approved" : "approval.rejected",
    entityType: "approval_request",
    entityId: id,
    details: { title: row.title, note },
  });

  if (row.ticketId) {
    await addTicketEvent({
      tenantId: actor.tenantId,
      ticketId: row.ticketId,
      type: "approval",
      actorId: actor.userId,
      actorName: actor.name,
      message:
        decision === "approved"
          ? `Approved approval "${row.title}"${note ? `: ${note}` : ""}`
          : `Rejected approval "${row.title}"${note ? `: ${note}` : ""}`,
      meta: { approvalId: id },
    });
  }

  if (row.requestedBy && row.requestedBy !== actor.userId) {
    await notifyUsers(actor.tenantId, [row.requestedBy], {
      title: `Approval ${decision}: "${row.title}"`,
      body: note ?? undefined,
      type: "approval",
      link: row.ticketId
        ? `/dashboard/tickets/${row.ticketId}`
        : "/dashboard/approvals",
    });
  }

  const view = await getApprovalRequest(actor, id);
  return view;
}

export async function cancelApprovalRequest(
  actor: Actor,
  id: string,
): Promise<ApprovalView> {
  if (!hasPermission(actor, "approval.view")) {
    throw new ServiceError(403, "Missing permission: approval.view");
  }
  await requireWorkflowEnabled(actor.tenantId);
  const [existing] = await db
    .select()
    .from(approvalRequests)
    .where(
      and(
        eq(approvalRequests.id, id),
        eq(approvalRequests.tenantId, actor.tenantId),
      ),
    )
    .limit(1);
  if (!existing) throw new ServiceError(404, "Approval request not found");
  const mayCancel =
    existing.requestedBy === actor.userId ||
    hasPermission(actor, "approval.decide");
  if (!mayCancel)
    throw new ServiceError(
      403,
      "Only the requester or an approver can cancel this request",
    );
  if (existing.status !== "pending") {
    throw new ServiceError(
      409,
      `Approval request is already ${existing.status}`,
    );
  }

  await db
    .update(approvalRequests)
    .set({ status: "cancelled" })
    .where(
      and(
        eq(approvalRequests.id, id),
        eq(approvalRequests.tenantId, actor.tenantId),
      ),
    );

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "approval.cancelled",
    entityType: "approval_request",
    entityId: id,
    details: { title: existing.title },
  });

  return getApprovalRequest(actor, id);
}
