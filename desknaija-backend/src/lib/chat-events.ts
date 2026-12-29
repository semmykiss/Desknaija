/**
 * In-memory server-sent-event (SSE) pub/sub for live chat.
 *
 * Stashed on `globalThis` so every Next.js route handler (each bundled
 * separately) shares the SAME event bus. For multi-instance production you'd
 * swap this for Redis pub/sub - but for the embedded PGlite single-process
 * dev/demo setup this gives genuinely instant message delivery.
 *
 * Two layers share this module:
 *
 * 1. Conversation / tenant fan-out (`publish`, `subscribe`, `publishTenant`,
 *    `subscribeTenant`) - ephemeral events for call signaling and ringing.
 *
 * 2. Replayable channels (`subscribeChannel` / `publishChannel` with the
 *    inbox/visitor helpers) - used by the live inbox and the widget visitor
 *    stream. Every event gets a monotonic id per channel and is kept in a
 *    small bounded ring buffer so an EventSource that reconnects with
 *    `Last-Event-ID` can catch up on what it missed.
 *
 * Events:
 *   "message" - a new chat message was created (payload: message row)
 *   "typing"  - a participant started typing (payload: { who })
 *   "conversation" - conversation status/assignee changed
 *   inbox: "conversation.created" | "conversation.updated" | "message" |
 *          "typing" | "agent.updated"
 *   visitor: "engagement" | "status"
 */

type SSEEvent = { type: string; payload: unknown };
type Listener = (event: SSEEvent) => void;
type BufferedListener = (event: BufferedChatEvent) => void;

export type BufferedChatEvent = {
  id: number;
  type: string;
  payload: unknown;
  at: number;
};

type Channel = {
  listeners: Set<BufferedListener>;
  seq: number;
  buffer: BufferedChatEvent[];
};

type BusState = {
  listeners: Map<string, Set<Listener>>;
  channels: Map<string, Channel>;
};

const GLOBAL_KEY = "__desknaija_chat_bus__";

/** Replay window for reconnect catch-up on buffered channels. */
export const CHAT_EVENT_REPLAY_MS = 2 * 60 * 1000;
/** Maximum number of events retained per buffered channel. */
export const CHAT_EVENT_REPLAY_MAX = 200;

const INBOX_PREFIX = "inbox:";
const VISITOR_PREFIX = "visitor:";
const NOTIFICATION_PREFIX = "notification:";
const TENANT_CALL_PREFIX = "tenantcall:";

function bus(): BusState {
  const g = globalThis as unknown as Record<string, BusState | undefined>;
  if (!g[GLOBAL_KEY]) {
    g[GLOBAL_KEY] = { listeners: new Map(), channels: new Map() };
  }
  // Tolerate a bus created by an older bundle that lacked channels.
  if (!g[GLOBAL_KEY]!.channels) g[GLOBAL_KEY]!.channels = new Map();
  return g[GLOBAL_KEY]!;
}

/** Subscribe to events for a conversation. Returns an unsubscribe function. */
export function subscribe(
  conversationId: string,
  listener: Listener,
): () => void {
  const set = bus().listeners.get(conversationId) ?? new Set<Listener>();
  set.add(listener);
  bus().listeners.set(conversationId, set);
  return () => {
    set.delete(listener);
    if (set.size === 0) bus().listeners.delete(conversationId);
  };
}

/** Publish an event to every subscriber of a conversation. */
export function publish(
  conversationId: string,
  type: string,
  payload: unknown,
): void {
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

/** Tenant-wide channel key (used for dashboard-level live call ringing). */
function tenantKey(tenantId: string): string {
  return `tenant:${tenantId}`;
}

/** Subscribe an agent dashboard to tenant-wide chat events (e.g. incoming calls). */
export function subscribeTenant(
  tenantId: string,
  listener: Listener,
): () => void {
  const key = tenantKey(tenantId);
  const set = bus().listeners.get(key) ?? new Set<Listener>();
  set.add(listener);
  bus().listeners.set(key, set);
  return () => {
    set.delete(listener);
    if (set.size === 0) bus().listeners.delete(key);
  };
}

/** Publish an event to every agent dashboard connected to the tenant. */
export function publishTenant(
  tenantId: string,
  type: string,
  payload: unknown,
): void {
  const set = bus().listeners.get(tenantKey(tenantId));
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

/* ---------- replayable channels ---------- */

export function inboxChannelKey(tenantId: string): string {
  return `${INBOX_PREFIX}${tenantId}`;
}

export function visitorChannelKey(tenantId: string, sessionId: string): string {
  return `${VISITOR_PREFIX}${tenantId}:${sessionId}`;
}

export function conversationChannelKey(conversationId: string): string {
  return `conversation:${conversationId}`;
}

export function notificationChannelKey(tenantId: string): string {
  return `${NOTIFICATION_PREFIX}${tenantId}`;
}

/**
 * Buffered tenant-wide channel for live-chat call signaling. Unlike the
 * ephemeral tenant bus, events here are replayable: an agent dashboard whose
 * EventSource blipped can reconnect with its last event id and catch up on
 * invites (and call lifecycle events) it missed instead of never ringing.
 */
export function tenantCallChannelKey(tenantId: string): string {
  return `${TENANT_CALL_PREFIX}${tenantId}`;
}

function pruneChannel(channel: Channel, now: number) {
  const cutoff = now - CHAT_EVENT_REPLAY_MS;
  while (channel.buffer.length && channel.buffer[0].at < cutoff) {
    channel.buffer.shift();
  }
  if (channel.buffer.length > CHAT_EVENT_REPLAY_MAX) {
    channel.buffer.splice(0, channel.buffer.length - CHAT_EVENT_REPLAY_MAX);
  }
}

function getChannel(key: string, create: boolean): Channel | null {
  const channels = bus().channels;
  let channel = channels.get(key) ?? null;
  if (!channel && create) {
    channel = { listeners: new Set(), seq: 0, buffer: [] };
    channels.set(key, channel);
  }
  return channel;
}

/**
 * Publish an event on a replayable channel. Returns the event's sequence id so
 * SSE routes can send it as the `id:` field for `Last-Event-ID` catch-up.
 */
export function publishChannel(
  key: string,
  type: string,
  payload: unknown,
): number {
  const now = Date.now();
  const channel = getChannel(key, true)!;
  channel.seq += 1;
  const event: BufferedChatEvent = { id: channel.seq, type, payload, at: now };
  channel.buffer.push(event);
  pruneChannel(channel, now);

  for (const listener of [...channel.listeners]) {
    try {
      listener(event);
    } catch {
      // A broken listener must not stop delivery to the others.
    }
  }
  return event.id;
}

/**
 * Subscribe to a replayable channel. Returns the buffered events newer than
 * `afterId` captured atomically before the live listener starts, so callers
 * can replay without a gap between history and live delivery.
 */
export function subscribeChannel(
  key: string,
  listener: BufferedListener,
  afterId?: number | null,
): { unsubscribe: () => void; missed: BufferedChatEvent[]; latestId: number } {
  const channel = getChannel(key, true)!;
  pruneChannel(channel, Date.now());
  // No cursor = fresh connection (live events only); numeric cursor = replay
  // everything newer (0 replays the buffered window).
  const missed =
    typeof afterId === "number" && Number.isFinite(afterId)
      ? replayChannel(key, afterId).events
      : [];
  // Deliver catch-up events before attaching the live listener so ordering is
  // guaranteed and no event can slip between history and live delivery.
  for (const evt of missed) {
    try {
      listener(evt);
    } catch {
      // A broken listener must not stop the replay or subscribe.
    }
  }
  channel.listeners.add(listener);
  return {
    unsubscribe: () => {
      const ch = getChannel(key, false);
      if (!ch) return;
      ch.listeners.delete(listener);
      if (ch.listeners.size === 0 && ch.buffer.length === 0) {
        bus().channels.delete(key);
      }
    },
    missed,
    latestId: channel.seq,
  };
}

/** Buffered events newer than `afterId` for a raw channel key. */
export function replayChannel(
  key: string,
  afterId?: number | null,
): { events: BufferedChatEvent[]; latestId: number } {
  const channel = getChannel(key, false);
  if (!channel) return { events: [], latestId: 0 };
  pruneChannel(channel, Date.now());
  const after =
    typeof afterId === "number" && Number.isFinite(afterId) && afterId > 0
      ? afterId
      : 0;
  return {
    events: channel.buffer.filter((e) => e.id > after),
    latestId: channel.seq,
  };
}

/* ---------- inbox / visitor helpers ---------- */

export function publishInbox(
  tenantId: string,
  type: string,
  payload: unknown,
): number {
  return publishChannel(inboxChannelKey(tenantId), type, payload);
}

export function subscribeInbox(
  tenantId: string,
  listener: BufferedListener,
  afterId?: number | null,
) {
  return subscribeChannel(inboxChannelKey(tenantId), listener, afterId);
}

export type NotificationEventPayload = {
  userIds: string[];
  title: string;
  body: string | null;
  type: string;
  link: string | null;
};

export function publishNotification(
  tenantId: string,
  payload: NotificationEventPayload,
): number {
  return publishChannel(
    notificationChannelKey(tenantId),
    "notification",
    payload,
  );
}

export function subscribeNotifications(
  tenantId: string,
  listener: BufferedListener,
  afterId?: number | null,
) {
  return subscribeChannel(notificationChannelKey(tenantId), listener, afterId);
}

export function publishVisitor(
  tenantId: string,
  sessionId: string,
  type: string,
  payload: unknown,
): number {
  return publishChannel(visitorChannelKey(tenantId, sessionId), type, payload);
}

export function subscribeVisitor(
  tenantId: string,
  sessionId: string,
  listener: BufferedListener,
  afterId?: number | null,
) {
  return subscribeChannel(
    visitorChannelKey(tenantId, sessionId),
    listener,
    afterId,
  );
}

/* ---------- conversation stream helpers ---------- */

export function publishConversation(
  conversationId: string,
  type: string,
  payload: unknown,
): number {
  return publishChannel(conversationChannelKey(conversationId), type, payload);
}

export function subscribeConversation(
  conversationId: string,
  listener: BufferedListener,
  afterId?: number | null,
) {
  return subscribeChannel(
    conversationChannelKey(conversationId),
    listener,
    afterId,
  );
}

/** Test/diagnostic helper: number of active listeners on a raw bus key. */
export function listenerCount(key: string): number {
  if (bus().listeners.has(key)) return bus().listeners.get(key)!.size;
  return getChannel(key, false)?.listeners.size ?? 0;
}

/** Test/diagnostic helper: reset all in-memory chat channels and listeners. */
export function resetChatEventBus(): void {
  bus().listeners.clear();
  bus().channels.clear();
}
