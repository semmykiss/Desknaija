/**
 * Lightweight in-memory presence for ticket detail pages.
 *
 * Staff viewing the same ticket register a heartbeat every ~15s; entries
 * expire after 45s so a closed tab or crashed browser never sticks around.
 * This lives per server process (sufficient for collision warnings in the
 * single-node deployment) and is keyed by tenant + ticket.
 */

export type PresencePeer = {
  userId: string;
  name: string;
  replying: boolean;
  lastSeenAt: number;
};

type Entry = { name: string; replying: boolean; lastSeenAt: number };

const TTL_MS = 45_000;
const MAX_PER_TICKET = 25;

const registry = new Map<string, Map<string, Entry>>();

function key(tenantId: string, ticketId: string): string {
  return `${tenantId}:${ticketId}`;
}

function prune(ticketKey: string, now = Date.now()): Map<string, Entry> {
  const map = registry.get(ticketKey);
  if (!map) return new Map();
  for (const [userId, entry] of map) {
    if (now - entry.lastSeenAt > TTL_MS) map.delete(userId);
  }
  if (map.size === 0) registry.delete(ticketKey);
  return map;
}

export function heartbeatPresence(
  tenantId: string,
  ticketId: string,
  user: { userId: string; name: string },
  replying = false,
): PresencePeer[] {
  const now = Date.now();
  const k = key(tenantId, ticketId);
  let map = registry.get(k);
  if (!map) {
    map = new Map();
    registry.set(k, map);
  }
  map.set(user.userId, {
    name: user.name,
    replying: Boolean(replying),
    lastSeenAt: now,
  });
  // Bound memory per ticket: drop the stalest non-self entry if over cap.
  if (map.size > MAX_PER_TICKET) {
    const sorted = [...map.entries()].sort(
      (a, b) => a[1].lastSeenAt - b[1].lastSeenAt,
    );
    for (const [id] of sorted) {
      if (id === user.userId) continue;
      map.delete(id);
      if (map.size <= MAX_PER_TICKET) break;
    }
  }
  return listPresence(tenantId, ticketId, user.userId);
}

export function listPresence(
  tenantId: string,
  ticketId: string,
  excludeUserId?: string,
): PresencePeer[] {
  const now = Date.now();
  const map = prune(key(tenantId, ticketId), now);
  const peers: PresencePeer[] = [];
  for (const [userId, entry] of map) {
    if (userId === excludeUserId) continue;
    peers.push({
      userId,
      name: entry.name,
      replying: entry.replying,
      lastSeenAt: entry.lastSeenAt,
    });
  }
  return peers.sort((a, b) => a.name.localeCompare(b.name));
}

/** Remove a user's presence immediately (e.g. when navigating away). */
export function leavePresence(
  tenantId: string,
  ticketId: string,
  userId: string,
): void {
  const k = key(tenantId, ticketId);
  const map = registry.get(k);
  if (!map) return;
  map.delete(userId);
  if (map.size === 0) registry.delete(k);
}

/** Test helper: clear the whole registry. */
export function clearPresenceRegistry(): void {
  registry.clear();
}
