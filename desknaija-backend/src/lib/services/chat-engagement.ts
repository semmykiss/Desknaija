/**
 * Engagement triggers and agent availability service.
 * Tenant-scoped, soft-disable only, every mutation is audited.
 */
import { db } from "@/lib/db";
import {
  chatEngagementTriggers,
  chatEngagementFires,
  chatVisitors,
  users,
} from "@/lib/db/schema";
import { and, eq, desc } from "drizzle-orm";
import { writeAudit } from "@/lib/audit";
import {
  selectEngagementTrigger,
  validateTriggerConfig,
  isAvailabilityOnline,
  type EngagementTrigger,
  type VisitorSignal,
} from "@/lib/chat-engagement";

export type TriggerView = {
  id: string;
  name: string;
  kind: string;
  status: string;
  config: Record<string, unknown>;
  message: string;
  priority: number;
  createdAt: string;
  updatedAt: string;
};

function serialize(
  row: typeof chatEngagementTriggers.$inferSelect,
): TriggerView {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    status: row.status,
    config: row.config ?? {},
    message: row.message,
    priority: row.priority,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listEngagementTriggers(
  tenantId: string,
): Promise<TriggerView[]> {
  const rows = await db
    .select()
    .from(chatEngagementTriggers)
    .where(eq(chatEngagementTriggers.tenantId, tenantId))
    .orderBy(
      chatEngagementTriggers.priority,
      desc(chatEngagementTriggers.createdAt),
    );
  return rows.map(serialize);
}

export async function createEngagementTrigger(params: {
  tenantId: string;
  actorId: string;
  actorName: string;
  name: string;
  kind: string;
  config: Record<string, unknown>;
  message: string;
  priority?: number;
}): Promise<TriggerView> {
  const error = validateTriggerConfig(params.kind, params.config);
  if (error) throw new Error(error);
  const [row] = await db
    .insert(chatEngagementTriggers)
    .values({
      tenantId: params.tenantId,
      name: params.name.trim(),
      kind: params.kind,
      config: params.config,
      message: params.message.trim(),
      priority: params.priority ?? 100,
      createdBy: params.actorId,
    })
    .returning();
  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.actorId,
    actorName: params.actorName,
    action: "chat.trigger.created",
    entityType: "chat_engagement_trigger",
    entityId: row.id,
    details: { kind: row.kind, name: row.name },
  });
  return serialize(row);
}

export async function updateEngagementTrigger(params: {
  tenantId: string;
  actorId: string;
  actorName: string;
  id: string;
  patch: Partial<
    Pick<
      TriggerView,
      "name" | "kind" | "config" | "message" | "priority" | "status"
    >
  >;
}): Promise<TriggerView> {
  const [existing] = await db
    .select()
    .from(chatEngagementTriggers)
    .where(
      and(
        eq(chatEngagementTriggers.id, params.id),
        eq(chatEngagementTriggers.tenantId, params.tenantId),
      ),
    )
    .limit(1);
  if (!existing) throw new Error("Trigger not found");
  const nextKind = params.patch.kind ?? existing.kind;
  const nextConfig =
    params.patch.config ?? (existing.config as Record<string, unknown>);
  const error = validateTriggerConfig(nextKind, nextConfig);
  if (error) throw new Error(error);

  const [row] = await db
    .update(chatEngagementTriggers)
    .set({
      name: params.patch.name?.trim() ?? existing.name,
      kind: nextKind,
      config: nextConfig,
      message: params.patch.message?.trim() ?? existing.message,
      priority: params.patch.priority ?? existing.priority,
      status: params.patch.status ?? existing.status,
      updatedAt: new Date(),
    })
    .where(eq(chatEngagementTriggers.id, params.id))
    .returning();
  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.actorId,
    actorName: params.actorName,
    action: "chat.trigger.updated",
    entityType: "chat_engagement_trigger",
    entityId: row.id,
    details: { kind: row.kind, status: row.status },
  });
  return serialize(row);
}

/** Soft-disable - never hard-delete. */
export async function disableEngagementTrigger(params: {
  tenantId: string;
  actorId: string;
  actorName: string;
  id: string;
}): Promise<TriggerView> {
  const [row] = await db
    .update(chatEngagementTriggers)
    .set({ status: "disabled", updatedAt: new Date() })
    .where(
      and(
        eq(chatEngagementTriggers.id, params.id),
        eq(chatEngagementTriggers.tenantId, params.tenantId),
      ),
    )
    .returning();
  if (!row) throw new Error("Trigger not found");
  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.actorId,
    actorName: params.actorName,
    action: "chat.trigger.disabled",
    entityType: "chat_engagement_trigger",
    entityId: row.id,
    details: { kind: row.kind },
  });
  return serialize(row);
}

/** Evaluate active triggers for a visitor and record the fire (dedupe). */
export async function evaluateEngagementForVisitor(params: {
  tenantId: string;
  sessionId: string;
  signal: VisitorSignal;
}): Promise<{ triggered: TriggerView | null; message: string | null }> {
  const [visitor] = await db
    .select()
    .from(chatVisitors)
    .where(
      and(
        eq(chatVisitors.tenantId, params.tenantId),
        eq(chatVisitors.sessionId, params.sessionId),
      ),
    )
    .limit(1);
  if (!visitor) return { triggered: null, message: null };

  const triggers = await db
    .select()
    .from(chatEngagementTriggers)
    .where(
      and(
        eq(chatEngagementTriggers.tenantId, params.tenantId),
        eq(chatEngagementTriggers.status, "active"),
      ),
    );

  const firedRows = await db
    .select({ triggerId: chatEngagementFires.triggerId })
    .from(chatEngagementFires)
    .where(
      and(
        eq(chatEngagementFires.tenantId, params.tenantId),
        eq(chatEngagementFires.visitorId, visitor.id),
      ),
    );
  const alreadyFired = new Set(firedRows.map((r) => r.triggerId));

  const match = selectEngagementTrigger(
    triggers as EngagementTrigger[],
    params.signal,
    alreadyFired,
  );
  if (!match) return { triggered: null, message: null };

  await db
    .insert(chatEngagementFires)
    .values({
      tenantId: params.tenantId,
      triggerId: match.id,
      visitorId: visitor.id,
      pageUrl: params.signal.pageUrl ?? null,
    })
    .onConflictDoNothing();

  return {
    triggered: serialize(match as typeof chatEngagementTriggers.$inferSelect),
    message: match.message,
  };
}

/** Update an agent's availability state (soft, no delete). */
export async function setAgentAvailability(params: {
  tenantId: string;
  actorId: string;
  actorName: string;
  userId: string;
  availability: string;
}): Promise<{ userId: string; availability: string; online: boolean }> {
  const [row] = await db
    .update(users)
    .set({ availability: params.availability, updatedAt: new Date() })
    .where(
      and(eq(users.id, params.userId), eq(users.tenantId, params.tenantId)),
    )
    .returning();
  if (!row) throw new Error("Agent not found");
  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.actorId,
    actorName: params.actorName,
    action: "chat.availability.updated",
    entityType: "user",
    entityId: row.id,
    details: { availability: row.availability },
  });
  return {
    userId: row.id,
    availability: row.availability,
    online: isAvailabilityOnline(row.availability),
  };
}
