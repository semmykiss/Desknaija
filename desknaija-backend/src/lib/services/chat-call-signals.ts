/**
 * Short-lived buffer of voice-call signaling messages.
 *
 * Signaling is delivered live over the in-memory SSE bus, but a browser that is
 * still navigating to the conversation (or whose EventSource just reconnected)
 * can miss the offer/answer/ICE messages that were sent in the meantime. Every
 * call signal is therefore also given a monotonic sequence number and kept for
 * a couple of minutes so clients can catch up with `after=<lastSeq>`.
 */
import {
  publish,
  publishChannel,
  tenantCallChannelKey,
} from "@/lib/chat-events";

export type BufferedCallSignal = {
  seq: number;
  at: number;
  payload: Record<string, unknown> & { seq: number };
};

type CallSignalEntry = {
  seq: number;
  signals: BufferedCallSignal[];
  updatedAt: number;
};

type CallSignalState = {
  calls: Map<string, CallSignalEntry>;
};

const GLOBAL_KEY = "__desknaija_chat_call_signals__";
const TTL_MS = 3 * 60 * 1000;
const MAX_SIGNALS_PER_CALL = 400;

function state(): CallSignalState {
  const g = globalThis as unknown as Record<
    string,
    CallSignalState | undefined
  >;
  if (!g[GLOBAL_KEY]) {
    g[GLOBAL_KEY] = { calls: new Map() };
  }
  return g[GLOBAL_KEY]!;
}

function prune(calls: Map<string, CallSignalEntry>) {
  const cutoff = Date.now() - TTL_MS;
  for (const [callId, entry] of calls) {
    if (entry.updatedAt < cutoff) calls.delete(callId);
  }
}

/** Append a signal to the call's replay buffer and return the numbered payload. */
export function recordCallSignal(
  callId: string,
  payload: Record<string, unknown>,
): BufferedCallSignal {
  const calls = state().calls;
  prune(calls);
  let entry = calls.get(callId);
  if (!entry) {
    entry = { seq: 0, signals: [], updatedAt: Date.now() };
    calls.set(callId, entry);
  }
  entry.seq += 1;
  const numbered = { ...payload, seq: entry.seq } as Record<string, unknown> & {
    seq: number;
  };
  const buffered: BufferedCallSignal = {
    seq: entry.seq,
    at: Date.now(),
    payload: numbered,
  };
  entry.signals.push(buffered);
  if (entry.signals.length > MAX_SIGNALS_PER_CALL) {
    entry.signals.splice(0, entry.signals.length - MAX_SIGNALS_PER_CALL);
  }
  entry.updatedAt = Date.now();
  return buffered;
}

/** Signals for a call with a sequence number greater than `afterSeq`. */
export function getCallSignals(
  callId: string,
  afterSeq = 0,
): { signals: Record<string, unknown>[]; latestSeq: number } {
  const entry = state().calls.get(callId);
  if (!entry) return { signals: [], latestSeq: Math.max(0, afterSeq) };
  return {
    signals: entry.signals
      .filter((s) => s.seq > afterSeq)
      .map((s) => s.payload),
    latestSeq: entry.seq,
  };
}

/** Record and broadcast a call signal to the conversation (and optionally tenant) bus. */
export function broadcastCallSignal(params: {
  tenantId: string;
  conversationId: string;
  callId: string;
  payload: Record<string, unknown>;
  /**
   * Also publish on the tenant-wide call channel (ringers, lifecycle events).
   * Buffered + replayable: a dashboard that reconnects after a blip catches up
   * on missed invites instead of never ringing.
   */
  tenant?: boolean;
}): BufferedCallSignal {
  const buffered = recordCallSignal(params.callId, params.payload);
  publish(params.conversationId, "call", buffered.payload);
  if (params.tenant) {
    publishChannel(
      tenantCallChannelKey(params.tenantId),
      "call",
      buffered.payload,
    );
  }
  return buffered;
}
