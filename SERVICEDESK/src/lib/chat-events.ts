/**
 * In-memory server-sent-event (SSE) pub/sub for live chat.
 *
 * Stashed on `globalThis` so every Next.js route handler (each bundled
 * separately) shares the SAME event bus. For multi-instance production you'd
 * swap this for Redis pub/sub — but for the embedded PGlite single-process
 * dev/demo setup this gives genuinely instant message delivery.
 *
 * Events:
 *   "message" — a new chat message was created (payload: message row)
 *   "typing"  — a participant started typing (payload: { who })
 *   "conversation" — conversation status/assignee changed
 */

type SSEEvent = { type: string; payload: unknown };
type Listener = (event: SSEEvent) => void;

type BusState = {
  listeners: Map<string, Set<Listener>>;
};

const GLOBAL_KEY = "__desknaija_chat_bus__";

function bus(): BusState {
  const g = globalThis as unknown as Record<string, BusState | undefined>;
  if (!g[GLOBAL_KEY]) {
    g[GLOBAL_KEY] = { listeners: new Map() };
  }
  return g[GLOBAL_KEY]!;
}

/** Subscribe to events for a conversation. Returns an unsubscribe function. */
export function subscribe(conversationId: string, listener: Listener): () => void {
  const set = bus().listeners.get(conversationId) ?? new Set<Listener>();
  set.add(listener);
  bus().listeners.set(conversationId, set);
  return () => {
    set.delete(listener);
    if (set.size === 0) bus().listeners.delete(conversationId);
  };
}

/** Publish an event to every subscriber of a conversation. */
export function publish(conversationId: string, type: string, payload: unknown): void {
  const set = bus().listeners.get(conversationId);
  if (!set) return;
  const event: SSEEvent = { type, payload };
  for (const listener of set) {
    try {
      listener(event);
    } catch {
      // A broken listener must not stop delivery to the others.
    }
  }
}
