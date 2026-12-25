/**
 * Editable ticket status catalogue (tenant-scoped).
 *
 * Reading uses `ticket.view`; writes are authorized in the API route with
 * `customize.manage`. Built-in statuses are seeded lazily so older tenants and
 * newly signed-up workspaces always have an editable catalogue.
 */
import { and, asc, eq, sql } from "drizzle-orm";
import { cache } from "react";
import { db } from "@/lib/db";
import {
  ticketStatuses,
  tickets,
  type TicketStatusDef,
  type TicketStatusStage,
} from "@/lib/db/schema";
import {
  DEFAULT_TICKET_STATUSES,
  fallbackStage,
  isTicketStatusStage,
  isValidStatusColor,
  normalizeStatusKey,
} from "@/lib/ticket-statuses";
import { ServiceError } from "./errors";
import { writeAudit } from "@/lib/audit";

export type { TicketStatusDef, TicketStatusStage };

function defaultStatusRows(tenantId: string) {
  return DEFAULT_TICKET_STATUSES.map((d) => ({
    tenantId,
    key: d.key,
    label: d.label,
    stage: d.stage,
    color: d.color,
    position: d.position,
    isDefault: d.key === "open",
  }));
}

function readTicketStatuses(tenantId: string) {
  return db
    .select()
    .from(ticketStatuses)
    .where(eq(ticketStatuses.tenantId, tenantId))
    .orderBy(asc(ticketStatuses.position), asc(ticketStatuses.createdAt));
}

/** Insert the four built-in statuses for a tenant if the catalogue is empty. */
export async function ensureDefaultTicketStatuses(
  tenantId: string,
): Promise<void> {
  const existing = await db
    .select({ id: ticketStatuses.id })
    .from(ticketStatuses)
    .where(eq(ticketStatuses.tenantId, tenantId))
    .limit(1);
  if (existing.length) return;
  await db
    .insert(ticketStatuses)
    .values(defaultStatusRows(tenantId))
    .onConflictDoNothing();
}

/**
 * Read the tenant's status catalogue. Memoised per request so the dashboard
 * layout, page and services share one lookup instead of re-reading the table
 * (and re-checking for defaults) on every call. The seeded path only runs when
 * the table is genuinely empty.
 */
export const listTicketStatuses = cache(
  async (tenantId: string): Promise<TicketStatusDef[]> => {
    const rows = await readTicketStatuses(tenantId);
    if (rows.length) return rows;
    await db
      .insert(ticketStatuses)
      .values(defaultStatusRows(tenantId))
      .onConflictDoNothing();
    return readTicketStatuses(tenantId);
  },
);

export async function listActiveTicketStatuses(
  tenantId: string,
): Promise<TicketStatusDef[]> {
  const all = await listTicketStatuses(tenantId);
  return all.filter((s) => s.isActive);
}

export async function getTicketStatus(
  tenantId: string,
  key: string,
): Promise<TicketStatusDef | null> {
  if (!key) return null;
  const all = await listTicketStatuses(tenantId);
  return all.find((s) => s.key === key) ?? null;
}

/** Resolve a status key to its workflow stage; unknown keys behave like open. */
export async function resolveStatusStage(
  tenantId: string,
  key: string,
): Promise<TicketStatusStage> {
  const def = await getTicketStatus(tenantId, key);
  return def?.stage ?? fallbackStage(key);
}

/** Resolve stage maps for a batch of status keys (used by list UIs). */
export async function getStatusStageMap(
  tenantId: string,
): Promise<Record<string, TicketStatusStage>> {
  const all = await listTicketStatuses(tenantId);
  const map: Record<string, TicketStatusStage> = {};
  for (const s of all) map[s.key] = s.stage;
  return map;
}

export async function getDefaultTicketStatusKey(
  tenantId: string,
): Promise<string> {
  const active = await listActiveTicketStatuses(tenantId);
  return (
    active.find((s) => s.isDefault)?.key ??
    active.find((s) => s.key === "open")?.key ??
    active[0]?.key ??
    "open"
  );
}

/** Key to store for a workflow stage transition (prefers a status named after the stage). */
export async function getTicketStatusKeyForStage(
  tenantId: string,
  stage: TicketStatusStage,
): Promise<string> {
  const active = await listActiveTicketStatuses(tenantId);
  return (
    active.find((s) => s.key === stage)?.key ??
    active.find((s) => s.stage === stage)?.key ??
    stage
  );
}

export type TicketStatusInput = {
  key?: string;
  label?: string;
  description?: string | null;
  stage?: string;
  color?: string;
  position?: number;
  isActive?: boolean;
  isDefault?: boolean;
};

function validateLabel(value: unknown): string {
  if (typeof value !== "string")
    throw new ServiceError(400, "Status label is required");
  const label = value.trim().replace(/\s+/g, " ");
  if (label.length < 1 || label.length > 80)
    throw new ServiceError(400, "Status label must be 1-80 characters");
  return label;
}

export async function createTicketStatus(
  tenantId: string,
  actor: { userId: string; name: string },
  input: TicketStatusInput,
): Promise<TicketStatusDef> {
  await ensureDefaultTicketStatuses(tenantId);
  const rawKey =
    typeof input.key === "string" && input.key.trim()
      ? input.key
      : (input.label ?? "");
  const key = normalizeStatusKey(rawKey);
  if (!key || key.length < 2)
    throw new ServiceError(
      400,
      "Status key must contain at least two letters or digits",
    );
  const label = validateLabel(input.label);
  const stage = input.stage ?? "open";
  if (!isTicketStatusStage(stage))
    throw new ServiceError(
      400,
      "Stage must be open, pending, resolved or closed",
    );
  const color = input.color ?? "#4C1D95";
  if (!isValidStatusColor(color))
    throw new ServiceError(400, "Color must be a hex value like #4C1D95");
  const description =
    typeof input.description === "string"
      ? input.description.trim().slice(0, 300) || null
      : null;

  const [clash] = await db
    .select({ id: ticketStatuses.id })
    .from(ticketStatuses)
    .where(
      and(eq(ticketStatuses.tenantId, tenantId), eq(ticketStatuses.key, key)),
    )
    .limit(1);
  if (clash)
    throw new ServiceError(409, "A status with that key already exists");

  const [{ maxPos = 0 } = {}] = await db
    .select({
      maxPos: sql<number>`coalesce(max(${ticketStatuses.position}), -1)::int`,
    })
    .from(ticketStatuses)
    .where(eq(ticketStatuses.tenantId, tenantId));
  const position =
    typeof input.position === "number" && Number.isFinite(input.position)
      ? Math.max(0, Math.trunc(input.position))
      : Number(maxPos) + 1;

  const [created] = await db
    .insert(ticketStatuses)
    .values({
      tenantId,
      key,
      label,
      description,
      stage,
      color,
      position,
      isActive: input.isActive ?? true,
      isDefault: false,
    })
    .returning();

  await writeAudit({
    tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "ticket_status.created",
    entityType: "ticket_status",
    entityId: created.id,
    details: { key, label, stage },
  });
  return created;
}

export async function updateTicketStatus(
  tenantId: string,
  actor: { userId: string; name: string },
  id: string,
  input: TicketStatusInput,
): Promise<TicketStatusDef> {
  const [existing] = await db
    .select()
    .from(ticketStatuses)
    .where(
      and(eq(ticketStatuses.id, id), eq(ticketStatuses.tenantId, tenantId)),
    )
    .limit(1);
  if (!existing) throw new ServiceError(404, "Status not found");

  const patch: Partial<typeof ticketStatuses.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (input.label !== undefined) patch.label = validateLabel(input.label);
  if (input.description !== undefined) {
    patch.description =
      typeof input.description === "string"
        ? input.description.trim().slice(0, 300) || null
        : null;
  }
  if (input.stage !== undefined) {
    if (!isTicketStatusStage(input.stage))
      throw new ServiceError(
        400,
        "Stage must be open, pending, resolved or closed",
      );
    patch.stage = input.stage;
  }
  if (input.color !== undefined) {
    if (!isValidStatusColor(input.color))
      throw new ServiceError(400, "Color must be a hex value like #4C1D95");
    patch.color = input.color;
  }
  if (input.position !== undefined) {
    if (!Number.isFinite(input.position))
      throw new ServiceError(400, "Position must be a number");
    patch.position = Math.max(0, Math.trunc(input.position));
  }
  if (input.isActive !== undefined) {
    if (existing.isDefault && input.isActive === false) {
      throw new ServiceError(
        400,
        "The default status cannot be deactivated; choose another default first",
      );
    }
    patch.isActive = Boolean(input.isActive);
  }

  if (input.isDefault === true) {
    // Only one default status per tenant.
    await db
      .update(ticketStatuses)
      .set({ isDefault: false, updatedAt: new Date() })
      .where(
        and(
          eq(ticketStatuses.tenantId, tenantId),
          eq(ticketStatuses.isDefault, true),
        ),
      );
    patch.isDefault = true;
    patch.isActive = true;
  } else if (input.isDefault === false && existing.isDefault) {
    throw new ServiceError(
      400,
      "Choose another default status instead of clearing this one",
    );
  }

  const [updated] = await db
    .update(ticketStatuses)
    .set(patch)
    .where(
      and(eq(ticketStatuses.id, id), eq(ticketStatuses.tenantId, tenantId)),
    )
    .returning();

  await writeAudit({
    tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "ticket_status.updated",
    entityType: "ticket_status",
    entityId: id,
    details: { key: existing.key, changes: input },
  });
  return updated;
}

export async function deleteTicketStatus(
  tenantId: string,
  actor: { userId: string; name: string },
  id: string,
): Promise<{ deleted: true }> {
  const [existing] = await db
    .select()
    .from(ticketStatuses)
    .where(
      and(eq(ticketStatuses.id, id), eq(ticketStatuses.tenantId, tenantId)),
    )
    .limit(1);
  if (!existing) throw new ServiceError(404, "Status not found");
  if (existing.isDefault)
    throw new ServiceError(400, "The default status cannot be deleted");
  const [used] = await db
    .select({ id: tickets.id })
    .from(tickets)
    .where(
      and(eq(tickets.tenantId, tenantId), eq(tickets.status, existing.key)),
    )
    .limit(1);
  if (used)
    throw new ServiceError(
      409,
      "That status is in use by tickets; deactivate it instead",
    );
  if (DEFAULT_TICKET_STATUSES.some((d) => d.key === existing.key)) {
    throw new ServiceError(
      400,
      "Built-in statuses can be renamed or deactivated but not deleted",
    );
  }
  await db
    .delete(ticketStatuses)
    .where(
      and(eq(ticketStatuses.id, id), eq(ticketStatuses.tenantId, tenantId)),
    );
  await writeAudit({
    tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "ticket_status.deleted",
    entityType: "ticket_status",
    entityId: id,
    details: { key: existing.key },
  });
  return { deleted: true };
}
