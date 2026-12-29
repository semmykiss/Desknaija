import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { ticketPresence } from "@/lib/db/schema";
import { ServiceError } from "@/lib/services/errors";

/**
 * Durable per-ticket presence (Phase 3).
 *
 * Backed by the `ticket_presence` table so collision warnings survive server
 * restarts and work across multiple app instances. Entries expire after the
 * TTL and are pruned lazily on read.
 */
export type PresencePeer = {
  userId: string;
  name: string;
  replying: boolean;
  lastSeenAt: number;
};

export const PRESENCE_TTL_MS = 45_000;

export function activeReplyingPeer(
  rows: PresencePeer[],
  excludeUserId: string,
  now: number = Date.now(),
  ttlMs: number = PRESENCE_TTL_MS,
): PresencePeer | null {
  return (
    rows.find(
      (row) =>
        row.userId !== excludeUserId &&
        row.replying &&
        now - row.lastSeenAt <= ttlMs,
    ) ?? null
  );
}

export function filterActivePeers(
  rows: PresencePeer[],
  excludeUserId: string,
  now: number = Date.now(),
  ttlMs: number = PRESENCE_TTL_MS,
): PresencePeer[] {
  return rows
    .filter(
      (row) => row.userId !== excludeUserId && now - row.lastSeenAt <= ttlMs,
    )
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function readPresence(
  tenantId: string,
  ticketId: string,
): Promise<PresencePeer[]> {
  const cutoff = new Date(Date.now() - PRESENCE_TTL_MS);
  const rows = await db
    .select({
      userId: ticketPresence.userId,
      name: ticketPresence.userName,
      replying: ticketPresence.replying,
      lastSeenAt: ticketPresence.lastSeenAt,
    })
    .from(ticketPresence)
    .where(
      and(
        eq(ticketPresence.tenantId, tenantId),
        eq(ticketPresence.ticketId, ticketId),
      ),
    );
  const expired = rows.filter((r) => r.lastSeenAt < cutoff);
  if (expired.length) {
    await db
      .delete(ticketPresence)
      .where(
        and(
          eq(ticketPresence.tenantId, tenantId),
          eq(ticketPresence.ticketId, ticketId),
          inArray(
            ticketPresence.userId,
            expired.map((r) => r.userId),
          ),
        ),
      )
      .catch(() => {});
  }
  return rows.map((r) => ({
    userId: r.userId,
    name: r.name,
    replying: r.replying,
    lastSeenAt: r.lastSeenAt.getTime(),
  }));
}

export async function heartbeatPresence(
  tenantId: string,
  ticketId: string,
  user: { userId: string; name: string },
  replying = false,
): Promise<PresencePeer[]> {
  const now = new Date();
  await db
    .insert(ticketPresence)
    .values({
      ticketId,
      userId: user.userId,
      tenantId,
      userName: user.name.slice(0, 200),
      replying: Boolean(replying),
      lastSeenAt: now,
    })
    .onConflictDoUpdate({
      target: [ticketPresence.ticketId, ticketPresence.userId],
      set: {
        userName: user.name.slice(0, 200),
        replying: Boolean(replying),
        lastSeenAt: now,
      },
    });
  return listPresence(tenantId, ticketId, user.userId);
}

export async function listPresence(
  tenantId: string,
  ticketId: string,
  excludeUserId?: string,
): Promise<PresencePeer[]> {
  const rows = await readPresence(tenantId, ticketId);
  return filterActivePeers(rows, excludeUserId ?? "");
}

export async function leavePresence(
  tenantId: string,
  ticketId: string,
  userId: string,
): Promise<void> {
  await db
    .delete(ticketPresence)
    .where(
      and(
        eq(ticketPresence.tenantId, tenantId),
        eq(ticketPresence.ticketId, ticketId),
        eq(ticketPresence.userId, userId),
      ),
    );
}

/**
 * Durable collision guard: throw 409 when another agent currently has an
 * active "replying" presence on this ticket. The ticket's own assignee may
 * still reply (they own it), while a second agent must wait for the typing
 * claim to expire or be released.
 */
export async function assertNoReplyingPeer(
  tenantId: string,
  ticketId: string,
  userId: string,
  now: number = Date.now(),
): Promise<void> {
  const rows = await readPresence(tenantId, ticketId);
  const peer = activeReplyingPeer(rows, userId, now);
  if (!peer) return;
  throw new ServiceError(
    409,
    `${peer.name} is currently replying to this ticket. Wait for them to send or stop typing.`,
  );
}

/** Clean up all presence rows for a deleted ticket (defensive helper). */
export async function clearTicketPresence(
  tenantId: string,
  ticketId: string,
): Promise<void> {
  await db
    .delete(ticketPresence)
    .where(
      and(
        eq(ticketPresence.tenantId, tenantId),
        eq(ticketPresence.ticketId, ticketId),
      ),
    );
}



