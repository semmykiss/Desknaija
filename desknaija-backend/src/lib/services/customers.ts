import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { tickets } from "@/lib/db/schema";

export type TicketCounts = { total: number; open: number };

/**
 * Ticket counts per customer id.
 *
 * Uses a single grouped query instead of correlated subqueries in the SELECT
 * list: drizzle renders interpolated columns unqualified there, which makes
 * `tickets.customer_id = "id"` resolve to `tickets.id` inside the subquery and
 * silently return 0 for every row.
 */
export async function ticketCountsByCustomer(
  tenantId: string,
  customerIds?: string[] | null,
): Promise<Map<string, TicketCounts>> {
  const map = new Map<string, TicketCounts>();
  if (customerIds && customerIds.length === 0) return map;
  const rows = await db
    .select({
      customerId: tickets.customerId,
      total: sql<number>`count(*)::int`,
      open: sql<number>`count(*) filter (where status in ('open', 'pending'))::int`,
    })
    .from(tickets)
    .where(
      customerIds
        ? and(
            eq(tickets.tenantId, tenantId),
            inArray(tickets.customerId, customerIds),
          )
        : eq(tickets.tenantId, tenantId),
    )
    .groupBy(tickets.customerId);
  for (const r of rows) {
    if (r.customerId)
      map.set(r.customerId, { total: Number(r.total), open: Number(r.open) });
  }
  return map;
}
