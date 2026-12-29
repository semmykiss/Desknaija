/**
 * WhatsApp data retention (Phase 5).
 *
 * Default policy: 24 months after a ticket is resolved, configurable per
 * tenant (`tenants.settings.whatsapp.retention.months`, 1-120). The sweep is
 * idempotent and tenant-isolated:
 *
 *  - deletes private WhatsApp media (attachment rows + stored objects via the
 *    storage abstraction, best-effort for S3),
 *  - redacts message bodies on `messages` and `whatsapp_messages` for the
 *    affected tickets so customer content does not outlive the policy,
 *  - keeps the ticket shell, routing/audit metadata and delivery-status
 *    ledger (full ticket deletion awaits DPO/legal sign-off).
 *
 * Runs from the worker on `WHATSAPP_RETENTION_INTERVAL_MS` (default 24h) via
 * the bearer-protected internal endpoint, or manually with `dryRun: true`.
 */
import { and, eq, isNotNull, lte, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  attachments,
  messages,
  tenants,
  tickets,
  whatsappMessages,
} from "@/lib/db/schema";
import { isFeatureEnabled } from "@/lib/features";
import { normalizeWhatsAppSettings } from "@/lib/channels/whatsapp-settings";
import { removeFile } from "@/lib/services/attachments";
import { writeAudit } from "@/lib/audit";

export const WHATSAPP_RETENTION_REDACTION =
  "[Deleted after the WhatsApp retention period]";

/** Cutoff instant for a retention window. Pure. */
export function whatsappRetentionCutoff(
  months: number,
  now: Date = new Date(),
): Date {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - months);
  return cutoff;
}

export type WhatsAppRetentionTenantResult = {
  tenantId: string;
  months: number;
  cutoff: string;
  tickets: number;
  attachments: number;
  bytes: number;
  redactedMessages: number;
};

export type WhatsAppRetentionResult = {
  dryRun: boolean;
  ranAt: string;
  tenants: WhatsAppRetentionTenantResult[];
  totals: {
    tickets: number;
    attachments: number;
    bytes: number;
    redactedMessages: number;
  };
};

/**
 * Sweep WhatsApp tickets resolved past their retention window. Bounded per
 * tenant per run so a huge backlog drains gradually; repeat runs are no-ops
 * once media/bodies are gone.
 */
export async function runWhatsAppRetentionSweep(opts: {
  now?: Date;
  dryRun?: boolean;
  limitPerTenant?: number;
  env?: Record<string, string | undefined>;
} = {}): Promise<WhatsAppRetentionResult> {
  const now = opts.now ?? new Date();
  const dryRun = opts.dryRun ?? false;
  const limitPerTenant = Math.min(opts.limitPerTenant ?? 100, 500);
  const env = opts.env ?? process.env;

  const tenantRows = await db
    .select({ id: tenants.id, settings: tenants.settings })
    .from(tenants);
  const results: WhatsAppRetentionTenantResult[] = [];

  for (const tenant of tenantRows) {
    if (!isFeatureEnabled("whatsapp", tenant.settings, env)) continue;
    const settings = normalizeWhatsAppSettings(tenant.settings);
    const months = settings.retention.months;
    const cutoff = whatsappRetentionCutoff(months, now);

    const eligible = await db
      .select({ id: tickets.id })
      .from(tickets)
      .where(
        and(
          eq(tickets.tenantId, tenant.id),
          eq(tickets.channel, "whatsapp"),
          isNotNull(tickets.resolvedAt),
          lte(tickets.resolvedAt, cutoff),
        ),
      )
      .limit(limitPerTenant);
    if (!eligible.length) continue;

    const ticketIds = eligible.map((row) => row.id);
    let attachmentCount = 0;
    let bytes = 0;
    let redacted = 0;

    const attachmentRows = await db
      .select({
        id: attachments.id,
        storageKey: attachments.storageKey,
        sizeBytes: attachments.sizeBytes,
      })
      .from(attachments)
      .where(
        and(
          eq(attachments.tenantId, tenant.id),
          sql`${attachments.ticketId} in (${sql.join(
            ticketIds.map((id) => sql`${id}`),
            sql`, `,
          )})`,
        ),
      );

    if (!dryRun) {
      for (const attachment of attachmentRows) {
        try {
          // removeFile deletes from local disk or S3 (best effort); the row is
          // removed regardless so the object is unreachable through the app.
          await removeFile(attachment.storageKey);
        } catch (error) {
          console.error(
            "WhatsApp retention storage delete failed",
            attachment.storageKey,
            error,
          );
        }
        attachmentCount += 1;
        bytes += attachment.sizeBytes;
      }
      if (attachmentRows.length) {
        await db
          .delete(attachments)
          .where(
            and(
              eq(attachments.tenantId, tenant.id),
              sql`${attachments.id} in (${sql.join(
                attachmentRows.map((row) => sql`${row.id}`),
                sql`, `,
              )})`,
            ),
          );
      }

      const redactedMessages = await db
        .update(messages)
        .set({ body: WHATSAPP_RETENTION_REDACTION })
        .where(
          and(
            eq(messages.tenantId, tenant.id),
            sql`${messages.ticketId} in (${sql.join(
              ticketIds.map((id) => sql`${id}`),
              sql`, `,
            )})`,
            sql`${messages.body} <> ${WHATSAPP_RETENTION_REDACTION}`,
          ),
        )
        .returning({ id: messages.id });
      redacted += redactedMessages.length;

      await db
        .update(whatsappMessages)
        .set({ body: WHATSAPP_RETENTION_REDACTION, updatedAt: now })
        .where(
          and(
            eq(whatsappMessages.tenantId, tenant.id),
            sql`${whatsappMessages.ticketId} in (${sql.join(
              ticketIds.map((id) => sql`${id}`),
              sql`, `,
            )})`,
            sql`${whatsappMessages.body} is not null`,
            sql`${whatsappMessages.body} <> ${WHATSAPP_RETENTION_REDACTION}`,
          ),
        );
    } else {
      attachmentCount = attachmentRows.length;
      bytes = attachmentRows.reduce((sum, row) => sum + row.sizeBytes, 0);
    }

    if (!dryRun) {
      await writeAudit({
        tenantId: tenant.id,
        actorName: "WhatsApp retention",
        action: "whatsapp.retention_sweep",
        entityType: "tenant",
        entityId: tenant.id,
        details: {
          months,
          cutoff: cutoff.toISOString(),
          tickets: ticketIds.length,
          attachments: attachmentCount,
          bytes,
          redactedMessages: redacted,
        },
      });
    }

    results.push({
      tenantId: tenant.id,
      months,
      cutoff: cutoff.toISOString(),
      tickets: ticketIds.length,
      attachments: attachmentCount,
      bytes,
      redactedMessages: redacted,
    });
  }

  return {
    dryRun,
    ranAt: now.toISOString(),
    tenants: results,
    totals: {
      tickets: results.reduce((sum, row) => sum + row.tickets, 0),
      attachments: results.reduce((sum, row) => sum + row.attachments, 0),
      bytes: results.reduce((sum, row) => sum + row.bytes, 0),
      redactedMessages: results.reduce(
        (sum, row) => sum + row.redactedMessages,
        0,
      ),
    },
  };
}
