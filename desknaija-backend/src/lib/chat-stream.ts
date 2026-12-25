/**
 * Pure helpers for the live-chat SSE streams (inbox + widget visitor stream).
 *
 * Kept free of DB/network imports so the framing, cursor parsing, access
 * filtering and presence-key conventions are unit-testable.
 */

export type SseEventInput = {
  id?: number | string | null;
  event: string;
  data: unknown;
};

/**
 * Standard SSE response headers. `X-Accel-Buffering: no` stops nginx from
 * buffering the stream.
 */
export const SSE_HEADERS: Record<string, string> = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
};

/** Comment frame used as a keep-alive so proxies don't close idle streams. */
export const SSE_HEARTBEAT = ": ping\n\n";

/** Serialize one SSE frame (`id:`, `event:`, `data:` lines). */
export function encodeSseEvent(input: SseEventInput): string {
  const lines: string[] = [];
  const id =
    input.id === undefined || input.id === null
      ? ""
      : String(input.id)
          .replace(/[\r\n]/g, "")
          .trim();
  if (id.length > 0) lines.push(`id: ${id}`);
  lines.push(`event: ${String(input.event).replace(/[\r\n]/g, "")}`);
  lines.push(`data: ${JSON.stringify(input.data ?? null)}`);
  return `${lines.join("\n")}\n\n`;
}

/**
 * Read a reconnect cursor from the `Last-Event-ID` header (EventSource sets it
 * automatically on reconnect) or an explicit `?after=` query param.
 * Non-numeric / negative values are ignored.
 */
export function parseLastEventId(
  headerValue: string | null | undefined,
  queryValue?: string | null,
): number | null {
  const raw = (headerValue ?? "").trim() || (queryValue ?? "").trim();
  if (!raw || !/^\d{1,12}$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * Inbox events carry `assigneeId` (null = unassigned) so restricted agents
 * (without tenant-scoped `chat.view`) only receive events for conversations
 * they are allowed to see: unassigned or assigned to themselves.
 */
export function inboxEventVisibleTo(
  restrictToUserId: string | null | undefined,
  payload: unknown,
): boolean {
  if (!restrictToUserId) return true;
  if (typeof payload !== "object" || payload === null) return true;
  const p = payload as Record<string, unknown>;
  const assignee = p.assigneeId;
  if (assignee === undefined) return true;
  if (assignee === null) return true;
  return assignee === restrictToUserId;
}

/** Comma-separated visitor session presence stays separated from tenant ids. */
export function visitorPresencePrefix(tenantId: string): string {
  return `visitor:${tenantId}:`;
}

/** Session ids are encoded because they are client-generated strings. */
export function visitorPresenceKey(
  tenantId: string,
  sessionId: string,
): string {
  return `${visitorPresencePrefix(tenantId)}${encodeURIComponent(sessionId)}`;
}

/** Extract the visitor session id from a presence-registry key, or null. */
export function sessionFromVisitorPresenceKey(
  tenantId: string,
  key: string,
): string | null {
  const prefix = visitorPresencePrefix(tenantId);
  if (!key.startsWith(prefix)) return null;
  const encoded = key.slice(prefix.length);
  if (!encoded) return null;
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

/** Convert active presence keys into the session list sent to the inbox. */
export function activeVisitorSessions(
  tenantId: string,
  keys: string[],
): string[] {
  const out: string[] = [];
  for (const key of keys) {
    const session = sessionFromVisitorPresenceKey(tenantId, key);
    if (session) out.push(session);
  }
  return out;
}

/** Typing indicators stay visible for 6s after the last keystroke burst. */
export const TYPING_INDICATOR_MS = 6000;
