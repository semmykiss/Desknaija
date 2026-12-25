/**
 * Ticket tasks / checklists.
 *
 * Tasks are ticket-scoped to-dos with an optional assignee and due date.
 * They use the existing ticket permissions: `ticket.view` to read and
 * `ticket.update` (within the ticket's scope) to create, edit or delete.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { ticketTasks, users, type TicketTask } from "@/lib/db/schema";
import { authorizeTicket, activeTenantUser } from "@/lib/authz/tickets";
import { hasPermission, type Actor } from "@/lib/authz/policy";
import { ServiceError } from "./errors";
import { addTicketEvent } from "./events";
import { writeAudit } from "@/lib/audit";

export type TicketTaskView = TicketTask & {
  assigneeName: string | null;
  createdByName: string | null;
  doneByName: string | null;
};

export type CreateTicketTaskInput = {
  title: string;
  notes?: string | null;
  assigneeId?: string | null;
  dueAt?: string | null;
  position?: number;
};

export type UpdateTicketTaskInput = {
  title?: string;
  notes?: string | null;
  assigneeId?: string | null;
  dueAt?: string | null;
  done?: boolean;
  position?: number;
};

function cleanTitle(raw: unknown): string {
  const title = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (!title) throw new ServiceError(400, "Task title is required");
  if (title.length > 300)
    throw new ServiceError(400, "Task title is too long (max 300 characters)");
  return title;
}

function cleanNotes(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string")
    throw new ServiceError(400, "Task notes must be text");
  const notes = raw.trim();
  if (notes.length > 4000)
    throw new ServiceError(
      400,
      "Task notes are too long (max 4,000 characters)",
    );
  return notes || null;
}

function cleanDueAt(raw: unknown): Date | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string" && !(raw instanceof Date))
    throw new ServiceError(400, "Due date is invalid");
  const d = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(d.getTime()))
    throw new ServiceError(400, "Due date is invalid");
  return d;
}

async function cleanAssignee(
  tenantId: string,
  raw: unknown,
): Promise<string | null> {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string")
    throw new ServiceError(400, "Assignee is invalid");
  const user = await activeTenantUser(tenantId, raw);
  if (!user) throw new ServiceError(400, "Assignee not found");
  return user.id;
}

async function hydrate(
  tenantId: string,
  rows: TicketTask[],
): Promise<TicketTaskView[]> {
  const ids = [
    ...new Set(
      rows
        .flatMap((r) => [r.assigneeId, r.createdBy, r.doneBy])
        .filter((v): v is string => Boolean(v)),
    ),
  ];
  const nameById = new Map<string, string>();
  if (ids.length) {
    const userRows = await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), inArray(users.id, ids)));
    for (const u of userRows) nameById.set(u.id, u.name);
  }
  return rows.map((r) => ({
    ...r,
    assigneeName: r.assigneeId ? (nameById.get(r.assigneeId) ?? null) : null,
    createdByName: r.createdBy ? (nameById.get(r.createdBy) ?? null) : null,
    doneByName: r.doneBy ? (nameById.get(r.doneBy) ?? null) : null,
  }));
}

/** List tasks for a ticket the actor can view. */
export async function listTicketTasks(
  actor: Actor,
  ticketId: string,
): Promise<TicketTaskView[]> {
  const ticket = await authorizeTicket(actor, ticketId, "ticket.view");
  const rows = await db
    .select()
    .from(ticketTasks)
    .where(
      and(
        eq(ticketTasks.tenantId, actor.tenantId),
        eq(ticketTasks.ticketId, ticket.id),
      ),
    )
    .orderBy(asc(ticketTasks.position), asc(ticketTasks.createdAt));
  return hydrate(actor.tenantId, rows);
}

/** Create a task on a ticket (requires ticket.update within scope). */
export async function createTicketTask(
  actor: Actor,
  ticketId: string,
  input: CreateTicketTaskInput,
): Promise<TicketTaskView> {
  const ticket = await authorizeTicket(actor, ticketId, "ticket.update");
  const title = cleanTitle(input.title);
  const notes = cleanNotes(input.notes ?? null);
  const assigneeId = await cleanAssignee(
    actor.tenantId,
    input.assigneeId ?? null,
  );
  const dueAt = cleanDueAt(input.dueAt ?? null);
  const position = Number.isFinite(input.position)
    ? Math.trunc(Number(input.position))
    : 0;

  const [row] = await db
    .insert(ticketTasks)
    .values({
      tenantId: actor.tenantId,
      ticketId: ticket.id,
      title,
      notes,
      assigneeId,
      dueAt,
      position,
      createdBy: actor.userId,
    })
    .returning();
  if (!row) throw new ServiceError(500, "Could not create task");

  await addTicketEvent({
    tenantId: actor.tenantId,
    ticketId: ticket.id,
    type: "task",
    actorId: actor.userId,
    actorName: actor.name,
    message: `added task "${title}"`,
  });
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "ticket.task.created",
    entityType: "ticket",
    entityId: ticket.id,
    details: { taskId: row.id, title },
  });

  const [view] = await hydrate(actor.tenantId, [row]);
  return view!;
}

/** Update a task (title, notes, assignee, due date, done state, position). */
export async function updateTicketTask(
  actor: Actor,
  ticketId: string,
  taskId: string,
  input: UpdateTicketTaskInput,
): Promise<TicketTaskView> {
  const ticket = await authorizeTicket(actor, ticketId, "ticket.update");
  const [existing] = await db
    .select()
    .from(ticketTasks)
    .where(
      and(
        eq(ticketTasks.id, taskId),
        eq(ticketTasks.ticketId, ticket.id),
        eq(ticketTasks.tenantId, actor.tenantId),
      ),
    )
    .limit(1);
  if (!existing) throw new ServiceError(404, "Task not found");

  const patch: Partial<typeof ticketTasks.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (input.title !== undefined) patch.title = cleanTitle(input.title);
  if (input.notes !== undefined) patch.notes = cleanNotes(input.notes);
  if (input.assigneeId !== undefined)
    patch.assigneeId = await cleanAssignee(actor.tenantId, input.assigneeId);
  if (input.dueAt !== undefined) patch.dueAt = cleanDueAt(input.dueAt);
  if (input.position !== undefined && Number.isFinite(input.position))
    patch.position = Math.trunc(Number(input.position));
  if (input.done !== undefined) {
    if (typeof input.done !== "boolean")
      throw new ServiceError(400, "Done must be true or false");
    patch.done = input.done;
    patch.doneAt = input.done ? new Date() : null;
    patch.doneBy = input.done ? actor.userId : null;
  }

  const [row] = await db
    .update(ticketTasks)
    .set(patch)
    .where(eq(ticketTasks.id, existing.id))
    .returning();
  if (!row) throw new ServiceError(404, "Task not found");

  if (input.done !== undefined && input.done !== existing.done) {
    await addTicketEvent({
      tenantId: actor.tenantId,
      ticketId: ticket.id,
      type: "task",
      actorId: actor.userId,
      actorName: actor.name,
      message: input.done
        ? `completed task "${row.title}"`
        : `reopened task "${row.title}"`,
    });
  }
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "ticket.task.updated",
    entityType: "ticket",
    entityId: ticket.id,
    details: { taskId: row.id, done: row.done },
  });

  const [view] = await hydrate(actor.tenantId, [row]);
  return view!;
}

/** Delete a task from a ticket. */
export async function deleteTicketTask(
  actor: Actor,
  ticketId: string,
  taskId: string,
): Promise<void> {
  const ticket = await authorizeTicket(actor, ticketId, "ticket.update");
  const [existing] = await db
    .select()
    .from(ticketTasks)
    .where(
      and(
        eq(ticketTasks.id, taskId),
        eq(ticketTasks.ticketId, ticket.id),
        eq(ticketTasks.tenantId, actor.tenantId),
      ),
    )
    .limit(1);
  if (!existing) throw new ServiceError(404, "Task not found");

  await db.delete(ticketTasks).where(eq(ticketTasks.id, existing.id));
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "ticket.task.deleted",
    entityType: "ticket",
    entityId: ticket.id,
    details: { taskId: existing.id, title: existing.title },
  });
}

/** Count open tasks per ticket - used by lists and dashboards. */
export async function openTaskCounts(
  actor: Actor,
  ticketIds: string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!ticketIds.length || !hasPermission(actor, "ticket.view")) return out;
  const rows = await db
    .select({ ticketId: ticketTasks.ticketId })
    .from(ticketTasks)
    .where(
      and(
        eq(ticketTasks.tenantId, actor.tenantId),
        inArray(ticketTasks.ticketId, ticketIds),
        eq(ticketTasks.done, false),
      ),
    );
  for (const r of rows) out.set(r.ticketId, (out.get(r.ticketId) ?? 0) + 1);
  return out;
}
