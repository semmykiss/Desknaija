import { getConversation } from "@/lib/services/chat";
import type { Actor } from "./policy";
import { isUuid } from "./actor";

/**
 * Load a conversation inside the actor's tenant. Returns null for malformed or
 * foreign ids so routes answer 404 without leaking existence across tenants.
 */
export async function loadConversationForActor(actor: Actor, id: string) {
  if (!isUuid(id)) return null;
  return getConversation({ tenantId: actor.tenantId, id });
}
