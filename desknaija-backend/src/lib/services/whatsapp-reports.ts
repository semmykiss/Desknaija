/**
 * WhatsApp activity reports (Phase 5).
 *
 * Tenant-scoped aggregates over the durable WhatsApp ledger for the
 * company-admin/supervisor summary view. Everything is computed from
 * `whatsapp_messages`, `whatsapp_status_updates`, `whatsapp_media_jobs`,
 * `whatsapp_routing_decisions` and `whatsapp_consents` — no message content
 * leaves the tenant, and platform admins never see any of it.
 */
import { and, eq, gte, isNotNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  tickets,
  whatsappConsents,
  whatsappMediaJobs,
  whatsappMessages,
  whatsappRoutingDecisions,
  whatsappStatusUpdates,
} from "@/lib/db/schema";

export type WhatsAppReportSummary = {
  windowDays: number;
  windowStart: string;
  messages: {
    inbound: number;
    outbound: number;
    outboundFailed: number;
  };
  statuses: {
    delivered: number;
    read: number;
    failed: number;
  };
  media: {
    stored: number;
    failed: number;
    pending: number;
  };
  templates: {
    sent: number;
    top: Array<{ name: string; language: string; count: number }>;
  };
  routing: {
    assigned: number;
    unassigned: number;
    afterHours: number;
  };
  consents: {
    optedOut: number;
  };
  tickets: {
    created: number;
  };
};

function daysToStart(days: number, now: Date): Date {
  const start = new Date(now);
  start.setUTCDate(start.getUTCDate() - days);
  return start;
}

export async function getWhatsAppReportSummary(
  tenantId: string,
  opts: { days?: number; now?: Date } = {},
): Promise<WhatsAppReportSummary> {
  const days = Math.min(Math.max(opts.days ?? 30, 1), 365);
  const now = opts.now ?? new Date();
  const since = daysToStart(days, now);

  const [messageTotals] = await db
    .select({
      inbound: sql<number>`count(*) filter (where ${whatsappMessages.direction} = 'inbound')`,
      outbound: sql<number>`count(*) filter (where ${whatsappMessages.direction} = 'outbound')`,
      outboundFailed: sql<number>`count(*) filter (where ${whatsappMessages.direction} = 'outbound' and ${whatsappMessages.status} = 'failed')`,
      templateSent: sql<number>`count(*) filter (where ${whatsappMessages.direction} = 'outbound' and ${whatsappMessages.messageType} = 'template')`,
    })
    .from(whatsappMessages)
    .where(
      and(
        eq(whatsappMessages.tenantId, tenantId),
        gte(whatsappMessages.createdAt, since),
      ),
    );

  const statusRows = await db
    .select({
      status: whatsappStatusUpdates.status,
      count: sql<number>`count(*)`,
    })
    .from(whatsappStatusUpdates)
    .where(
      and(
        eq(whatsappStatusUpdates.tenantId, tenantId),
        gte(whatsappStatusUpdates.createdAt, since),
      ),
    )
    .groupBy(whatsappStatusUpdates.status);
  const statusCount = (name: string): number =>
    Number(
      statusRows.find((row) => row.status === name)?.count ?? 0,
    );

  const mediaRows = await db
    .select({
      status: whatsappMediaJobs.status,
      count: sql<number>`count(*)`,
    })
    .from(whatsappMediaJobs)
    .where(
      and(
        eq(whatsappMediaJobs.tenantId, tenantId),
        gte(whatsappMediaJobs.createdAt, since),
      ),
    )
    .groupBy(whatsappMediaJobs.status);
  const mediaCount = (...names: string[]): number =>
    mediaRows
      .filter((row) => names.includes(row.status))
      .reduce((sum, row) => sum + Number(row.count), 0);

  const templateRows = await db
    .select({
      name: whatsappMessages.templateName,
      language: whatsappMessages.templateLanguage,
      count: sql<number>`count(*)`,
    })
    .from(whatsappMessages)
    .where(
      and(
        eq(whatsappMessages.tenantId, tenantId),
        eq(whatsappMessages.direction, "outbound"),
        eq(whatsappMessages.messageType, "template"),
        gte(whatsappMessages.createdAt, since),
      ),
    )
    .groupBy(whatsappMessages.templateName, whatsappMessages.templateLanguage)
    .orderBy(sql`count(*) desc`)
    .limit(5);

  const routingRows = await db
    .select({
      outcome: whatsappRoutingDecisions.outcome,
      reason: whatsappRoutingDecisions.reason,
      count: sql<number>`count(*)`,
    })
    .from(whatsappRoutingDecisions)
    .where(
      and(
        eq(whatsappRoutingDecisions.tenantId, tenantId),
        gte(whatsappRoutingDecisions.createdAt, since),
      ),
    )
    .groupBy(whatsappRoutingDecisions.outcome, whatsappRoutingDecisions.reason);
  const routingCount = (predicate: (row: { outcome: string; reason: string }) => boolean): number =>
    routingRows
      .filter((row) => predicate(row))
      .reduce((sum, row) => sum + Number(row.count), 0);

  const [optOutCount] = await db
    .select({ count: sql<number>`count(*)` })
    .from(whatsappConsents)
    .where(
      and(
        eq(whatsappConsents.tenantId, tenantId),
        isNotNull(whatsappConsents.optedOutAt),
      ),
    );

  const [ticketCount] = await db
    .select({ count: sql<number>`count(*)` })
    .from(tickets)
    .where(
      and(
        eq(tickets.tenantId, tenantId),
        eq(tickets.channel, "whatsapp"),
        gte(tickets.createdAt, since),
      ),
    );

  return {
    windowDays: days,
    windowStart: since.toISOString(),
    messages: {
      inbound: Number(messageTotals?.inbound ?? 0),
      outbound: Number(messageTotals?.outbound ?? 0),
      outboundFailed: Number(messageTotals?.outboundFailed ?? 0),
    },
    statuses: {
      delivered: statusCount("delivered"),
      read: statusCount("read"),
      failed: statusCount("failed"),
    },
    media: {
      stored: mediaCount("processed"),
      failed: mediaCount("failed"),
      pending: mediaCount("pending", "processing"),
    },
    templates: {
      sent: Number(messageTotals?.templateSent ?? 0),
      top: templateRows.map((row) => ({
        name: row.name ?? "(unknown)",
        language: row.language ?? "",
        count: Number(row.count),
      })),
    },
    routing: {
      assigned: routingCount((row) => row.outcome === "assigned"),
      unassigned: routingCount((row) => row.outcome === "unassigned"),
      afterHours: routingCount((row) => row.reason === "after_hours"),
    },
    consents: {
      optedOut: Number(optOutCount?.count ?? 0),
    },
    tickets: {
      created: Number(ticketCount?.count ?? 0),
    },
  };
}
