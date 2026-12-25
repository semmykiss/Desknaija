/**
 * Ticket time tracking.
 *
 * Agents can run a live timer or log manual time entries against a ticket.
 * Reading uses `ticket.view`; writing uses `ticket.update` within the ticket's
 * scope. Agents may stop/edit/delete their own entries; tenant-scoped
 * `ticket.update` holders (managers/admins) may correct anyone's entries.
 */
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  ticketTimeEntries,
  users,
  type TicketTimeEntry,
} from "@/lib/db/schema";
import { authorizeTicket } from "@/lib/authz/tickets";
import { hasTenantScope, type Actor } from "@/lib/authz/policy";
import { ServiceError } from "./errors";
import { addTicketEvent } from "./events";
import { writeAudit } from "@/lib/audit";

export const MAX_TIME_ENTRY_MINUTES = 24 * 60;

export type TicketTimeEntryView = TicketTimeEntry & { userName: string | null };

export type TicketTimeSummary = {
  totalMinutes: number;
  billableMinutes: number;
  running: boolean;
  entryCount: number;
};

export type TicketTimeView = {
  entries: TicketTimeEntryView[];
  summary: TicketTimeSummary;
};

export type StartTimerInput = { note?: string | null; billable?: boolean };
export type ManualTimeInput = {
  minutes: number;
  note?: string | null;
  billable?: boolean;
  startedAt?: string | null;
};
export type UpdateTimeEntryInput = {
  minutes?: number;
  note?: string | null;
  billable?: boolean;
};

function cleanNote(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string") throw new ServiceError(400, "Note must be text");
  const note = raw.trim();
  if (note.length > 500)
    throw new ServiceError(400, "Note is too long (max 500 characters)");
  return note || null;
}

function cleanBillable(raw: unknown, fallback = true): boolean {
  if (raw === undefined) return fallback;
  if (typeof raw !== "boolean")
    throw new ServiceError(400, "Billable must be true or false");
  return raw;
}

function cleanMinutes(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n))
    throw new ServiceError(400, "Minutes must be a number");
  const minutes = Math.round(n);
  if (minutes < 1) throw new ServiceError(400, "Log at least 1 minute");
  if (minutes > MAX_TIME_ENTRY_MINUTES)
    throw new ServiceError(
      400,
      `A single entry can be at most ${MAX_TIME_ENTRY_MINUTES} minutes`,
    );
  return minutes;
}

function cleanStartedAt(raw: unknown): Date {
  if (raw === null || raw === undefined || raw === "") return new Date();
  if (typeof raw !== "string")
    throw new ServiceError(400, "Start time is invalid");
  const d = new Date(raw);
  if (Number.isNaN(d.getTime()))
    throw new ServiceError(400, "Start time is invalid");
  return d;
}

function minutesBetween(start: Date, end: Date): number {
  const raw = Math.round((end.getTime() - start.getTime()) / 60000);
  return Math.min(MAX_TIME_ENTRY_MINUTES, Math.max(1, raw));
}

async function hydrate(
  tenantId: string,
  rows: TicketTimeEntry[],
): Promise<TicketTimeEntryView[]> {
  const ids = [
    ...new Set(
      rows.map((r) => r.userId).filter((v): v is string => Boolean(v)),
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
    userName: r.userId ? (nameById.get(r.userId) ?? null) : null,
  }));
}

async function loadEntry(
  tenantId: string,
  ticketId: string,
  entryId: string,
): Promise<TicketTimeEntry> {
  const [entry] = await db
    .select()
    .from(ticketTimeEntries)
    .where(
      and(
        eq(ticketTimeEntries.id, entryId),
        eq(ticketTimeEntries.ticketId, ticketId),
        eq(ticketTimeEntries.tenantId, tenantId),
      ),
    )
    .limit(1);
  if (!entry) throw new ServiceError(404, "Time entry not found");
  return entry;
}

function canModifyEntry(actor: Actor, entry: TicketTimeEntry): boolean {
  return (
    entry.userId === actor.userId || hasTenantScope(actor, "ticket.update")
  );
}

/** List time entries + summary for a ticket the actor can view. */
export async function listTicketTime(
  actor: Actor,
  ticketId: string,
): Promise<TicketTimeView> {
  const ticket = await authorizeTicket(actor, ticketId, "ticket.view");
  const rows = await db
    .select()
    .from(ticketTimeEntries)
    .where(
      and(
        eq(ticketTimeEntries.tenantId, actor.tenantId),
        eq(ticketTimeEntries.ticketId, ticket.id),
      ),
    )
    .orderBy(desc(ticketTimeEntries.startedAt));
  const entries = await hydrate(actor.tenantId, rows);
  let totalMinutes = 0;
  let billableMinutes = 0;
  for (const e of rows) {
    if (e.endedAt) {
      totalMinutes += e.minutes;
      if (e.billable) billableMinutes += e.minutes;
    }
  }
  return {
    entries,
    summary: {
      totalMinutes,
      billableMinutes,
      running: rows.some((e) => !e.endedAt),
      entryCount: rows.length,
    },
  };
}

/** Start a live timer for the current actor on this ticket. */
export async function startTicketTimer(
  actor: Actor,
  ticketId: string,
  input: StartTimerInput = {},
): Promise<TicketTimeView> {
  const ticket = await authorizeTicket(actor, ticketId, "ticket.update");
  const note = cleanNote(input.note ?? null);
  const billable = cleanBillable(input.billable, true);

  const [running] = await db
    .select({ id: ticketTimeEntries.id })
    .from(ticketTimeEntries)
    .where(
      and(
        eq(ticketTimeEntries.tenantId, actor.tenantId),
        eq(ticketTimeEntries.ticketId, ticket.id),
        eq(ticketTimeEntries.userId, actor.userId),
        isNull(ticketTimeEntries.endedAt),
      ),
    )
    .limit(1);
  if (running)
    throw new ServiceError(
      400,
      "You already have a running timer on this ticket",
    );

  const [row] = await db
    .insert(ticketTimeEntries)
    .values({
      tenantId: actor.tenantId,
      ticketId: ticket.id,
      userId: actor.userId,
      startedAt: new Date(),
      endedAt: null,
      minutes: 0,
      billable,
      note,
    })
    .returning();
  if (!row) throw new ServiceError(500, "Could not start timer");

  await addTicketEvent({
    tenantId: actor.tenantId,
    ticketId: ticket.id,
    type: "time",
    actorId: actor.userId,
    actorName: actor.name,
    message: "started a time timer",
  });
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "ticket.time.started",
    entityType: "ticket",
    entityId: ticket.id,
    details: { entryId: row.id },
  });
  return listTicketTime(actor, ticket.id);
}

/** Stop the actor's (or, for tenant-scoped managers, any) running timer. */
export async function stopTicketTimer(
  actor: Actor,
  ticketId: string,
  entryId: string,
): Promise<TicketTimeView> {
  const ticket = await authorizeTicket(actor, ticketId, "ticket.update");
  const entry = await loadEntry(actor.tenantId, ticket.id, entryId);
  if (!canModifyEntry(actor, entry))
    throw new ServiceError(403, "You cannot stop this timer");
  if (entry.endedAt)
    throw new ServiceError(400, "This timer is already stopped");

  const now = new Date();
  const minutes = minutesBetween(entry.startedAt, now);
  await db
    .update(ticketTimeEntries)
    .set({ endedAt: now, minutes, updatedAt: now })
    .where(eq(ticketTimeEntries.id, entry.id));

  await addTicketEvent({
    tenantId: actor.tenantId,
    ticketId: ticket.id,
    type: "time",
    actorId: actor.userId,
    actorName: actor.name,
    message: `stopped a timer (${minutes}m logged)`,
  });
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "ticket.time.stopped",
    entityType: "ticket",
    entityId: ticket.id,
    details: { entryId: entry.id, minutes },
  });
  return listTicketTime(actor, ticket.id);
}

/** Log a completed manual time entry. */
export async function createManualTimeEntry(
  actor: Actor,
  ticketId: string,
  input: ManualTimeInput,
): Promise<TicketTimeView> {
  const ticket = await authorizeTicket(actor, ticketId, "ticket.update");
  const minutes = cleanMinutes(input.minutes);
  const note = cleanNote(input.note ?? null);
  const billable = cleanBillable(input.billable, true);
  const startedAt = cleanStartedAt(input.startedAt ?? null);
  const endedAt = new Date(startedAt.getTime() + minutes * 60000);

  const [row] = await db
    .insert(ticketTimeEntries)
    .values({
      tenantId: actor.tenantId,
      ticketId: ticket.id,
      userId: actor.userId,
      startedAt,
      endedAt,
      minutes,
      billable,
      note,
    })
    .returning();
  if (!row) throw new ServiceError(500, "Could not log time");

  await addTicketEvent({
    tenantId: actor.tenantId,
    ticketId: ticket.id,
    type: "time",
    actorId: actor.userId,
    actorName: actor.name,
    message: `logged ${minutes}m${billable ? " billable" : ""} time`,
  });
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "ticket.time.logged",
    entityType: "ticket",
    entityId: ticket.id,
    details: { entryId: row.id, minutes, billable },
  });
  return listTicketTime(actor, ticket.id);
}

/** Correct a completed entry's minutes/note/billable flag. */
export async function updateTimeEntry(
  actor: Actor,
  ticketId: string,
  entryId: string,
  input: UpdateTimeEntryInput,
): Promise<TicketTimeView> {
  const ticket = await authorizeTicket(actor, ticketId, "ticket.update");
  const entry = await loadEntry(actor.tenantId, ticket.id, entryId);
  if (!canModifyEntry(actor, entry))
    throw new ServiceError(403, "You cannot edit this time entry");
  if (!entry.endedAt)
    throw new ServiceError(400, "Stop the running timer before editing it");

  const patch: Partial<typeof ticketTimeEntries.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (input.minutes !== undefined) {
    const minutes = cleanMinutes(input.minutes);
    patch.minutes = minutes;
    patch.endedAt = new Date(entry.startedAt.getTime() + minutes * 60000);
  }
  if (input.note !== undefined) patch.note = cleanNote(input.note);
  if (input.billable !== undefined)
    patch.billable = cleanBillable(input.billable, entry.billable);

  await db
    .update(ticketTimeEntries)
    .set(patch)
    .where(eq(ticketTimeEntries.id, entry.id));
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "ticket.time.updated",
    entityType: "ticket",
    entityId: ticket.id,
    details: { entryId: entry.id },
  });
  return listTicketTime(actor, ticket.id);
}

/** Delete a completed or running entry. */
export async function deleteTimeEntry(
  actor: Actor,
  ticketId: string,
  entryId: string,
): Promise<TicketTimeView> {
  const ticket = await authorizeTicket(actor, ticketId, "ticket.update");
  const entry = await loadEntry(actor.tenantId, ticket.id, entryId);
  if (!canModifyEntry(actor, entry))
    throw new ServiceError(403, "You cannot delete this time entry");

  await db.delete(ticketTimeEntries).where(eq(ticketTimeEntries.id, entry.id));
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "ticket.time.deleted",
    entityType: "ticket",
    entityId: ticket.id,
    details: { entryId: entry.id },
  });
  return listTicketTime(actor, ticket.id);
}
