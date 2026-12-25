/**
 * Token-gated access helpers for public portal ticket endpoints/pages.
 * The portal token in the URL is the customer's bearer credential; every
 * lookup is additionally scoped to the ticket's own tenant.
 */
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { customers, messages, tenants, tickets } from "@/lib/db/schema";
import { isFeatureEnabled } from "@/lib/features";
import { isUuid } from "@/lib/portal-shared";
import { getSettings, type TenantSettings } from "@/lib/settings";

export type PortalTicketAccess = {
  ticket: typeof tickets.$inferSelect;
  tenant: typeof tenants.$inferSelect;
  settings: ReturnType<typeof getSettings>;
  customerName: string | null;
  attachmentsEnabled: boolean;
};

export async function findPortalTicketByToken(
  ticketId: string,
  token: string | null | undefined,
): Promise<PortalTicketAccess | null> {
  if (
    !isUuid(ticketId) ||
    typeof token !== "string" ||
    token.trim().length < 10
  )
    return null;
  const [row] = await db
    .select({
      ticket: tickets,
      tenant: tenants,
      customerName: customers.name,
    })
    .from(tickets)
    .innerJoin(tenants, eq(tickets.tenantId, tenants.id))
    .leftJoin(customers, eq(tickets.customerId, customers.id))
    .where(and(eq(tickets.id, ticketId), eq(tickets.portalToken, token.trim())))
    .limit(1);
  if (!row) return null;
  const settings = getSettings(row.tenant.settings);
  return {
    ticket: row.ticket,
    tenant: row.tenant,
    settings,
    customerName: row.customerName ?? null,
    attachmentsEnabled: isFeatureEnabled(
      "attachments",
      row.tenant.settings as TenantSettings,
    ),
  };
}

/** IDs of the non-internal messages that make up the customer-visible thread. */
export async function visibleMessageIds(
  tenantId: string,
  ticketId: string,
): Promise<Set<string>> {
  const rows = await db
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        eq(messages.tenantId, tenantId),
        eq(messages.ticketId, ticketId),
        eq(messages.isInternal, false),
      ),
    );
  return new Set(rows.map((r) => r.id));
}

/** Ids of non-internal messages belonging to a ticket (for messageId validation). */
export async function isVisibleTicketMessage(
  tenantId: string,
  ticketId: string,
  messageId: string,
): Promise<boolean> {
  if (!isUuid(messageId)) return false;
  const [row] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        eq(messages.id, messageId),
        eq(messages.tenantId, tenantId),
        eq(messages.ticketId, ticketId),
        eq(messages.isInternal, false),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export function portalTokenFromRequest(
  req: Request,
  fallback?: string | null,
): string | null {
  const header = req.headers.get("x-portal-token");
  if (header) return header;
  try {
    const query = new URL(req.url).searchParams.get("token");
    if (query) return query;
  } catch {
    // ignore malformed URL
  }
  return fallback ?? null;
}
