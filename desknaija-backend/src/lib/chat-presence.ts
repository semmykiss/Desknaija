/**
 * In-memory chat presence & typing registry.
 *
 * Scope: a single Next.js server instance (fine for the embedded PGlite dev/demo
 * setup). For multi-instance production deployments, back this with Redis or a
 * pub/sub channel instead.
 *
 * IMPORTANT: state is stashed on `globalThis` so it is a true singleton across
 * the whole server process. Next.js bundles each route handler separately, so a
 * plain module-level `Map` would NOT be shared between routes (e.g. the widget
 * typing route and the agent typing route would each get their own copy).
 *
 * Typing indicators are ephemeral (TTL-based) so we never touch the database.
 */

type TypingState = { visitorAt: number; agentAt: number };

type PresenceStore = {
  typing: Map<string, TypingState>;
  active: Map<string, number>;
};

const GLOBAL_KEY = "__desknaija_chat_presence__";

function store(): PresenceStore {
  const g = globalThis as unknown as Record<string, PresenceStore | undefined>;
  if (!g[GLOBAL_KEY]) {
    g[GLOBAL_KEY] = { typing: new Map(), active: new Map() };
  }
  return g[GLOBAL_KEY]!;
}

const TYPING_TTL_MS = 6000; // an indicator stays "live" for 6s after the last keystroke burst
const ONLINE_TTL_MS = 90_000; // visitor considered "online" if seen within 90s

export function markTyping(conversationId: string, who: "visitor" | "agent") {
  const now = Date.now();
  const reg = store().typing;
  const cur = reg.get(conversationId) ?? { visitorAt: 0, agentAt: 0 };
  if (who === "visitor") cur.visitorAt = now;
  else cur.agentAt = now;
  reg.set(conversationId, cur);
}

export function getTyping(conversationId: string): {
  visitorTyping: boolean;
  agentTyping: boolean;
} {
  const now = Date.now();
  const cur = store().typing.get(conversationId);
  if (!cur) return { visitorTyping: false, agentTyping: false };
  return {
    visitorTyping: now - cur.visitorAt < TYPING_TTL_MS,
    agentTyping: now - cur.agentAt < TYPING_TTL_MS,
  };
}

/** Track last activity so the agent sidebar can show an online/offline dot. */
export function markActive(key: string) {
  store().active.set(key, Date.now());
}

export function isActive(
  key: string,
  windowMs: number = ONLINE_TTL_MS,
): boolean {
  const at = store().active.get(key);
  return !!at && Date.now() - at < windowMs;
}

/**
 * Active keys with a prefix (e.g. visitor sessions of one tenant). Expired
 * entries are pruned so the map does not grow forever.
 */
export function activeKeysWithPrefix(
  prefix: string,
  windowMs: number = ONLINE_TTL_MS,
): string[] {
  const now = Date.now();
  const active = store().active;
  const out: string[] = [];
  for (const [key, at] of active) {
    if (now - at >= windowMs || now - at < 0) {
      active.delete(key);
      continue;
    }
    if (key.startsWith(prefix)) out.push(key);
  }
  return out;
}
