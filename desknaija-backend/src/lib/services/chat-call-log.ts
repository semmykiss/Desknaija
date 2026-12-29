/**
 * Call log bookkeeping for live-chat voice calls.
 *
 * Tracks whether a call was ever answered and records a "missed call" system
 * message in the conversation when a call ends without being answered (no
 * agents available, everyone declined/timed out, caller cancelled, or the
 * visitor didn't pick up an agent-initiated call).
 *
 * State lives on `globalThis` so every route bundle shares the same registry
 * (same pattern as chat-events and chat-call-routing).
 */
import { createMessage } from "@/lib/services/chat";

export type CallDirection = "visitor" | "agent";

export type MissedCallReason =
  "no_agents" | "no_answer" | "cancelled" | "declined" | "timeout";

type CallLogMeta = {
  tenantId: string;
  conversationId: string;
  callId: string;
  direction: CallDirection;
  visitorId: string | null;
  visitorName: string;
  accepted: boolean;
  missedLogged: boolean;
  createdAt: number;
};

type CallLogState = {
  calls: Map<string, CallLogMeta>;
};

const GLOBAL_KEY = "__desknaija_chat_call_log__";
const STALE_MS = 6 * 60 * 60 * 1000;

function state(): CallLogState {
  const g = globalThis as unknown as Record<string, CallLogState | undefined>;
  if (!g[GLOBAL_KEY]) {
    g[GLOBAL_KEY] = { calls: new Map() };
  }
  return g[GLOBAL_KEY]!;
}

function pruneOld(calls: Map<string, CallLogMeta>) {
  const cutoff = Date.now() - STALE_MS;
  for (const [callId, meta] of calls) {
    if (meta.createdAt < cutoff) calls.delete(callId);
  }
}

/** Register a call when its initial invite is sent. */
export function registerCall(params: {
  tenantId: string;
  conversationId: string;
  callId: string;
  direction: CallDirection;
  visitorId?: string | null;
  visitorName?: string | null;
}): void {
  const calls = state().calls;
  pruneOld(calls);
  if (calls.has(params.callId)) return;
  calls.set(params.callId, {
    tenantId: params.tenantId,
    conversationId: params.conversationId,
    callId: params.callId,
    direction: params.direction,
    visitorId: params.visitorId ?? null,
    visitorName: params.visitorName ?? "Visitor",
    accepted: false,
    missedLogged: false,
    createdAt: Date.now(),
  });
}

/** Mark a call as answered so it won't be recorded as missed later. */
export function markCallAccepted(tenantId: string, callId: string): void {
  const meta = state().calls.get(callId);
  if (!meta || meta.tenantId !== tenantId) return;
  meta.accepted = true;
}

/** True when this call was registered and answered by either side. */
export function isCallAccepted(tenantId: string, callId: string): boolean {
  const meta = state().calls.get(callId);
  return !!meta && meta.tenantId === tenantId && meta.accepted;
}

/**
 * Most recent call registered for a tenant, preferring an answered call over
 * a still-ringing one. Used by the automation engine's `transfer_call` action;
 * returns null when the tenant has no recent call.
 */
export function latestCallForTenant(
  tenantId: string,
): { callId: string; conversationId: string; accepted: boolean } | null {
  const calls = state().calls;
  pruneOld(calls);
  let latest: CallLogMeta | null = null;
  let latestAnswered: CallLogMeta | null = null;
  for (const meta of calls.values()) {
    if (meta.tenantId !== tenantId) continue;
    if (!latest || meta.createdAt > latest.createdAt) latest = meta;
    if (
      meta.accepted &&
      (!latestAnswered || meta.createdAt > latestAnswered.createdAt)
    )
      latestAnswered = meta;
  }
  const best = latestAnswered ?? latest;
  return best
    ? {
        callId: best.callId,
        conversationId: best.conversationId,
        accepted: best.accepted,
      }
    : null;
}

function missedCallBody(
  direction: CallDirection,
  reason: MissedCallReason,
): string {
  if (direction === "agent") {
    return "Missed voice call · Visitor did not answer.";
  }
  switch (reason) {
    case "no_agents":
      return "Missed voice call · No agent was available.";
    case "no_answer":
      return "Missed voice call · No agent answered.";
    case "cancelled":
      return "Missed voice call · Visitor cancelled before an agent answered.";
    case "timeout":
      return "Missed voice call · No answer.";
    case "declined":
    default:
      return "Missed voice call · Call was not answered.";
  }
}

/**
 * Record a missed-call system message once per call. Safe to call from both
 * sides of the signaling flow; duplicates are ignored.
 */
export async function logMissedCall(params: {
  tenantId: string;
  conversationId: string;
  callId: string;
  reason: MissedCallReason;
  direction?: CallDirection;
  visitorId?: string | null;
  visitorName?: string | null;
}): Promise<void> {
  const meta = state().calls.get(params.callId);
  if (meta) {
    if (meta.tenantId !== params.tenantId) return;
    if (meta.accepted || meta.missedLogged) return;
    meta.missedLogged = true;
  }

  const direction = meta?.direction ?? params.direction ?? "visitor";
  const conversationId = meta?.conversationId ?? params.conversationId;
  try {
    await createMessage({
      tenantId: params.tenantId,
      conversationId,
      authorType: "system",
      authorId: meta?.visitorId ?? params.visitorId ?? null,
      authorName: meta?.visitorName ?? params.visitorName ?? "Visitor",
      body: missedCallBody(direction, params.reason),
      isInternal: true,
    });
  } catch {
    /* call log is best-effort; never break signaling */
  }
}
