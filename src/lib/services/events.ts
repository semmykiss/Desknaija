import { db } from "@/lib/db";
import { ticketEvents, notifications, users } from "@/lib/db/schema";
import { and, eq, inArray } from "drizzle-orm";

export async function addTicketEvent(params: {
  tenantId: string;
  ticketId: string;
  type: string;
  message: string;
  actorId?: string | null;
  actorName?: string | null;
  meta?: Record<string, unknown>;
  createdAt?: Date;
}) {
  await db.insert(ticketEvents).values({
    tenantId: params.tenantId,
    ticketId: params.ticketId,
    type: params.type,
    actorId: params.actorId ?? null,
    actorName: params.actorName ?? null,
    message: params.message,
    meta: params.meta ?? {},
    createdAt: params.createdAt ?? new Date(),
  });
}

export async function notifyUsers(
  tenantId: string,
  userIds: string[],
  payload: { title: string; body?: string; type?: string; link?: string }
) {
  const unique = [...new Set(userIds.filter(Boolean))];
  if (!unique.length) return;
  await db.insert(notifications).values(
    unique.map((userId) => ({
      tenantId,
      userId,
      title: payload.title,
      body: payload.body ?? null,
      type: payload.type ?? "ticket",
      link: payload.link ?? null,
    }))
  );
}

export async function getAgentIds(tenantId: string): Promise<string[]> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), inArray(users.role, ["owner", "admin", "agent"])));
  return rows.map((r) => r.id);
}

export async function notifyAgents(
  tenantId: string,
  payload: { title: string; body?: string; type?: string; link?: string },
  exceptIds: string[] = []
) {
  const ids = (await getAgentIds(tenantId)).filter((id) => !exceptIds.includes(id));
  await notifyUsers(tenantId, ids, payload);
}
