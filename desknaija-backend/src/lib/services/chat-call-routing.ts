/**
 * Round-robin routing for inbound live-chat voice calls.
 *
 * When a visitor starts a call, the next available agent in the tenant's
 * rotation is rung (and only that agent). If the agent rejects the call or
 * doesn't pick up within RING_TIMEOUT_MS, the call advances to the next
 * available agent. State lives on `globalThis` so every route bundle shares the
 * same rotation cursor and active-call registry (same pattern as chat-events).
 */
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { resolveActor } from "@/lib/authz/actor";
import { hasPermission } from "@/lib/authz/policy";
import { isAvailabilityOnline } from "@/lib/chat-engagement";
import { logMissedCall } from "@/lib/services/chat-call-log";
import { broadcastCallSignal } from "@/lib/services/chat-call-signals";

/**
 * How long one agent gets to answer before the call advances to the next
 * agent in the rotation. Kept short so a missed/absent ring does not leave
 * the visitor hanging on hold for a minute.
 */
export const CALL_RING_TIMEOUT_MS = 30_000;

export type RoutedCall = {
  callId: string;
  tenantId: string;
  conversationId: string;
  visitorName: string;
  tried: Set<string>;
  currentAgentId: string | null;
  status: "ringing" | "accepted";
  timer: ReturnType<typeof setTimeout> | null;
  createdAt: number;
  acceptedAt?: number;
};

type RoutingState = {
  /** tenantId -> last agent id that was rung (round-robin cursor). */
  cursor: Map<string, string>;
  calls: Map<string, RoutedCall>;
};

const GLOBAL_KEY = "__desknaija_chat_call_routing__";
const PRESENCE_KEY = "__desknaija_chat_call_presence__";

function state(): RoutingState {
  const g = globalThis as unknown as Record<string, RoutingState | undefined>;
  if (!g[GLOBAL_KEY]) {
    g[GLOBAL_KEY] = { cursor: new Map(), calls: new Map() };
  }
  return g[GLOBAL_KEY]!;
}

type PresenceState = {
  /** tenantId -> userId -> number of open dashboard call streams. */
  connections: Map<string, Map<string, number>>;
  /** tenantId -> userId -> timestamp (ms) the last stream closed. */
  dropped: Map<string, Map<string, number>>;
};

function presenceState(): PresenceState {
  const g = globalThis as unknown as Record<string, PresenceState | undefined>;
  if (!g[PRESENCE_KEY]) {
    g[PRESENCE_KEY] = { connections: new Map(), dropped: new Map() };
  }
  const s = g[PRESENCE_KEY]!;
  if (!s.dropped) s.dropped = new Map();
  return s;
}

/**
 * Reconnect grace window: an agent whose dashboard stream just blipped (dev
 * reload, laptop wake, network switch) stays ringable for this long, so an
 * invite arriving mid-blip is still routed to them and replayed when their
 * EventSource reconnects - instead of dying instantly as "no agents".
 */
const PRESENCE_GRACE_MS = 20_000;

/**
 * Mark an agent's dashboard call stream as connected. Returns an idempotent
 * cleanup that removes the connection when the stream closes.
 */
export function markCallAgentConnected(
  tenantId: string,
  userId: string,
): () => void {
  const presence = presenceState();
  const connections = presence.connections;
  let users = connections.get(tenantId);
  if (!users) {
    users = new Map();
    connections.set(tenantId, users);
  }
  users.set(userId, (users.get(userId) ?? 0) + 1);
  // A fresh connection cancels any pending grace window.
  presence.dropped.get(tenantId)?.delete(userId);
  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    const map = connections.get(tenantId);
    if (!map) return;
    const next = (map.get(userId) ?? 1) - 1;
    if (next <= 0) {
      map.delete(userId);
      // Remember the drop time so brief disconnects stay ringable (grace).
      let dropped = presence.dropped.get(tenantId);
      if (!dropped) {
        dropped = new Map();
        presence.dropped.set(tenantId, dropped);
      }
      dropped.set(userId, Date.now());
      // If the agent's last dashboard stream closed, release any call they had
      // accepted so they are not treated as busy forever.
      for (const [callId, call] of state().calls) {
        if (
          call.tenantId === tenantId &&
          call.status === "accepted" &&
          call.currentAgentId === userId
        ) {
          clearTimer(call);
          state().calls.delete(callId);
        }
      }
    } else map.set(userId, next);
    if (map.size === 0) connections.delete(tenantId);
  };
}

/**
 * True when the agent has a dashboard call stream open, or dropped one within
 * the reconnect grace window (their ringing client is expected to be back).
 */
export function isCallAgentConnected(
  tenantId: string,
  userId: string,
): boolean {
  const presence = presenceState();
  const open = presence.connections.get(tenantId)?.get(userId) ?? 0;
  if (open > 0) return true;
  const droppedAt = presence.dropped.get(tenantId)?.get(userId) ?? 0;
  if (!droppedAt) return false;
  if (Date.now() - droppedAt > PRESENCE_GRACE_MS) {
    // Grace expired: forget the drop so the map cannot grow unbounded.
    presence.dropped.get(tenantId)?.delete(userId);
    return false;
  }
  return true;
}

function clearTimer(call: RoutedCall) {
  if (call.timer) {
    clearTimeout(call.timer);
    call.timer = null;
  }
}

function unrefTimer(timer: ReturnType<typeof setTimeout>) {
  if (typeof timer === "object" && timer !== null && "unref" in timer) {
    (timer as { unref?: () => void }).unref?.();
  }
}

/**
 * Active agents in the tenant who are online and allowed to answer chats.
 * Ordered by creation time so the rotation is stable.
 */
export async function listEligibleCallAgents(
  tenantId: string,
): Promise<string[]> {
  const rows = await db
    .select({
      id: users.id,
      role: users.role,
      availability: users.availability,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.isActive, true)));

  // Only agents whose dashboard call stream is actually open can ring for a
  // call. Without this, DB-online agents who are not logged in would absorb
  // the 15s ring timeout before the call reached a reachable agent.
  const online = rows
    .filter(
      (r) =>
        r.role !== "customer" &&
        isAvailabilityOnline(r.availability) &&
        isCallAgentConnected(tenantId, r.id),
    )
    .sort(
      (a, b) =>
        a.createdAt.getTime() - b.createdAt.getTime() ||
        a.id.localeCompare(b.id),
    );

  const resolved = await Promise.all(
    online.map(async (r) => {
      const actor = await resolveActor(r.id);
      return actor && hasPermission(actor, "chat.reply") ? r.id : null;
    }),
  );
  return resolved.filter((id): id is string => id !== null);
}

function busyAgentIds(tenantId: string, excludeCallId?: string): Set<string> {
  const busy = new Set<string>();
  const staleBefore = Date.now() - 60 * 60 * 1000;
  for (const [callId, call] of state().calls) {
    if (call.tenantId !== tenantId) continue;
    if (call.callId === excludeCallId) continue;
    if (call.status === "accepted" && call.currentAgentId) {
      if ((call.acceptedAt ?? call.createdAt) < staleBefore) {
        clearTimer(call);
        state().calls.delete(callId);
        continue;
      }
      busy.add(call.currentAgentId);
    }
  }
  return busy;
}

/** Pick the next agent in rotation, skipping already-tried or busy agents. */
async function pickNextAgent(call: RoutedCall): Promise<string | null> {
  const s = state();
  const eligible = await listEligibleCallAgents(call.tenantId);
  const busy = busyAgentIds(call.tenantId, call.callId);
  const candidates = eligible.filter(
    (id) => !call.tried.has(id) && !busy.has(id),
  );
  if (candidates.length === 0) return null;

  const cursor = s.cursor.get(call.tenantId);
  const cursorIndex = cursor ? eligible.indexOf(cursor) : -1;
  const start = cursorIndex >= 0 ? (cursorIndex + 1) % eligible.length : 0;
  for (let offset = 0; offset < eligible.length; offset++) {
    const id = eligible[(start + offset) % eligible.length];
    if (candidates.includes(id)) {
      s.cursor.set(call.tenantId, id);
      call.tried.add(id);
      return id;
    }
  }
  return null;
}

function ringAgent(call: RoutedCall, agentId: string) {
  clearTimer(call);
  call.currentAgentId = agentId;
  const event = {
    action: "invite",
    callId: call.callId,
    conversationId: call.conversationId,
    visitorName: call.visitorName,
    from: "visitor",
    targetUserId: agentId,
  };
  // Conversation stream reaches an agent who already has this chat open;
  // tenant stream reaches every agent dashboard; only the target rings.
  broadcastCallSignal({
    tenantId: call.tenantId,
    conversationId: call.conversationId,
    callId: call.callId,
    payload: event,
    tenant: true,
  });

  const timer = setTimeout(() => {
    void expireAgent(call.tenantId, call.callId, agentId);
  }, CALL_RING_TIMEOUT_MS);
  unrefTimer(timer);
  call.timer = timer;
}

function dismissRinger(
  tenantId: string,
  callId: string,
  conversationId: string,
  targetUserId?: string,
) {
  const event = {
    action: "claimed",
    callId,
    conversationId,
    from: "system" as const,
    ...(targetUserId ? { targetUserId } : {}),
  };
  // Dismiss the targeted agent's ringer and any in-conversation incoming dialog.
  broadcastCallSignal({
    tenantId,
    conversationId,
    callId,
    payload: event,
    tenant: true,
  });
}

function notifyVisitorDeclined(
  tenantId: string,
  callId: string,
  conversationId: string,
  reason: string,
) {
  const event = {
    action: "decline",
    callId,
    conversationId,
    reason,
    from: "system" as const,
  };
  broadcastCallSignal({
    tenantId,
    conversationId,
    callId,
    payload: event,
    tenant: true,
  });
}

async function advanceCall(call: RoutedCall) {
  const previous = call.currentAgentId;
  clearTimer(call);
  if (previous)
    dismissRinger(call.tenantId, call.callId, call.conversationId, previous);

  const next = await pickNextAgent(call);
  if (next) {
    ringAgent(call, next);
    return;
  }

  // No agents left to try: log the missed call for the conversation history.
  state().calls.delete(call.callId);
  await logMissedCall({
    tenantId: call.tenantId,
    conversationId: call.conversationId,
    callId: call.callId,
    direction: "visitor",
    visitorName: call.visitorName,
    reason: "no_answer",
  });
  notifyVisitorDeclined(
    call.tenantId,
    call.callId,
    call.conversationId,
    "no_answer",
  );
}

async function expireAgent(tenantId: string, callId: string, agentId: string) {
  const call = state().calls.get(callId);
  if (!call || call.tenantId !== tenantId || call.status !== "ringing") return;
  if (call.currentAgentId !== agentId) return;
  await advanceCall(call);
}

/**
 * Route a new inbound visitor call to the next agent in the round-robin.
 * Returns the targeted agent id, or null when nobody is available (the
 * visitor is notified via a decline signal).
 */
export async function routeIncomingCall(params: {
  tenantId: string;
  conversationId: string;
  callId: string;
  visitorName: string;
}): Promise<string | null> {
  const s = state();
  const existing = s.calls.get(params.callId);
  if (existing) return existing.currentAgentId;

  const call: RoutedCall = {
    callId: params.callId,
    tenantId: params.tenantId,
    conversationId: params.conversationId,
    visitorName: params.visitorName,
    tried: new Set(),
    currentAgentId: null,
    status: "ringing",
    timer: null,
    createdAt: Date.now(),
  };
  s.calls.set(call.callId, call);

  const agentId = await pickNextAgent(call);
  if (!agentId) {
    s.calls.delete(call.callId);
    await logMissedCall({
      tenantId: params.tenantId,
      conversationId: params.conversationId,
      callId: params.callId,
      direction: "visitor",
      visitorName: params.visitorName,
      reason: "no_agents",
    });
    notifyVisitorDeclined(
      params.tenantId,
      params.callId,
      params.conversationId,
      "no_agents",
    );
    return null;
  }
  ringAgent(call, agentId);
  return agentId;
}

export type RoutedCallActionResult =
  "accepted" | "handled" | "not_routed" | "rejected";

/**
 * An agent declined a routed call: move on to the next agent.
 */
export async function declineRoutedCall(
  tenantId: string,
  callId: string,
  agentId: string,
): Promise<RoutedCallActionResult> {
  const call = state().calls.get(callId);
  if (!call || call.tenantId !== tenantId) return "not_routed";
  if (call.status !== "ringing" || call.currentAgentId !== agentId)
    return "rejected";
  await advanceCall(call);
  return "handled";
}

/** An agent accepted a routed call: stop ringing and mark them busy. */
export function acceptRoutedCall(
  tenantId: string,
  callId: string,
  agentId: string,
): RoutedCallActionResult {
  const call = state().calls.get(callId);
  if (!call || call.tenantId !== tenantId) return "not_routed";
  if (call.status !== "ringing" || call.currentAgentId !== agentId)
    return "rejected";
  clearTimer(call);
  call.status = "accepted";
  call.acceptedAt = Date.now();
  return "accepted";
}

/** Clear routing state when a call is ended/cancelled from either side. */
export function clearRoutedCall(tenantId: string, callId: string): void {
  const s = state();
  const call = s.calls.get(callId);
  if (!call || call.tenantId !== tenantId) return;
  clearTimer(call);
  s.calls.delete(callId);
}
