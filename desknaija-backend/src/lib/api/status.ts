/**
 * Status-key validation for the public REST API. Tickets now carry keys from
 * each tenant's editable status catalogue, so public callers get the same
 * structured `validation_error` they always did for unknown values.
 */
import { ServiceError } from "@/lib/services/errors";
import { getTicketStatus } from "@/lib/services/ticket-statuses";

export async function assertApiStatusKey(
  tenantId: string,
  key: string | undefined,
): Promise<string | undefined> {
  if (key === undefined) return undefined;
  const def = await getTicketStatus(tenantId, key);
  if (!def || !def.isActive) {
    throw new ServiceError(
      400,
      `Unknown or inactive ticket status "${key}"`,
      "validation_error",
    );
  }
  return key;
}
