/**
 * Append-only audit trail helper. `audit_logs` is protected by a database
 * trigger against UPDATE/DELETE, so this is the only write path.
 */
import { db } from "@/lib/db";
import { auditLogs } from "@/lib/db/schema";

export async function writeAudit(params: {
  tenantId: string;
  actorId?: string | null;
  actorName?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
  ipAddress?: string | null;
}): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      tenantId: params.tenantId,
      actorId: params.actorId ?? null,
      actorName: params.actorName ?? null,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId ?? null,
      details: params.details ?? {},
      ipAddress: params.ipAddress ?? null,
    });
  } catch (err) {
    // Never let audit failure mask the primary action error, but surface it loudly.
    console.error("audit write failed", params.action, err);
  }
}
