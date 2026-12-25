/**
 * Live-chat authorization helpers.
 *
 * Chat data has no department/group column, so scoping is simpler than for
 * tickets: actors with tenant-scoped `chat.view` see every conversation in
 * their tenant; everyone else only sees conversations they are assigned to or
 * that are still unassigned.
 */
import { hasTenantScope, type Actor } from "./policy";

export const CHAT_STAFF_ROLES = ["owner", "admin", "agent"] as const;

export function chatRestrictToUserId(actor: Actor): string | null {
  return hasTenantScope(actor, "chat.view") ? null : actor.userId;
}

export function canAccessConversation(
  actor: Actor,
  conversation: { assigneeId: string | null },
): boolean {
  if (hasTenantScope(actor, "chat.view")) return true;
  return (
    conversation.assigneeId === null || conversation.assigneeId === actor.userId
  );
}
