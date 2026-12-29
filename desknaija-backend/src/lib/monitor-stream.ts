/**
 * Pure helpers for the silent Supervisor Monitor live-chat stream.
 *
 * Monitoring is read-only and must never expose agent/customer signaling
 * (typing, presence, availability) or trigger any side effect. These helpers
 * decide which existing inbox/conversation channel events a monitor client may
 * observe, based on the monitor's chat scope.
 */

export type MonitorChatScope = {
  /** True for tenant-scoped monitor.view: every conversation in the tenant. */
  all: boolean;
  /** For narrower scopes: assignees (agents) whose conversations are visible. */
  assigneeIds: string[];
};

/**
 * Whether a buffered inbox event is relevant to a monitor with this scope.
 * Typing and agent-availability events are never forwarded to monitors.
 */
const MONITOR_INBOX_TYPES = new Set([
  "message",
  "conversation.created",
  "conversation.updated",
]);

export function monitorInboxEventRelevant(
  scope: MonitorChatScope,
  type: string,
  payload: unknown,
): boolean {
  // Strict allowlist: typing, presence, agent availability and any future
  // signal types are never forwarded to monitor clients.
  if (!MONITOR_INBOX_TYPES.has(type)) return false;
  if (scope.all) return true;
  if (!payload || typeof payload !== "object") return false;
  const assigneeId = (payload as Record<string, unknown>).assigneeId;
  return (
    typeof assigneeId === "string" && scope.assigneeIds.includes(assigneeId)
  );
}

/**
 * Conversation-channel event types a monitor may observe. Typing indicators
 * are deliberately excluded; call signaling is on a separate unbuffered bus
 * and is not subscribed to by the monitor at all.
 */
export function monitorConversationEventAllowed(type: string): boolean {
  return type === "message" || type === "conversation";
}

/** Strip any internal/typing flags from a message event sent to monitors. */
export function sanitizeMonitorMessagePayload(
  payload: unknown,
): Record<string, unknown> | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  return {
    id: p.id,
    conversationId: p.conversationId,
    authorType: p.authorType,
    authorId: p.authorId ?? null,
    authorName: p.authorName,
    body: p.body,
    isInternal: p.isInternal ?? false,
    createdAt: p.createdAt,
  };
}

export function monitorChatScopeAllowsConversation(
  scope: MonitorChatScope,
  conversation: { assigneeId: string | null },
): boolean {
  if (scope.all) return true;
  return (
    conversation.assigneeId !== null &&
    scope.assigneeIds.includes(conversation.assigneeId)
  );
}
