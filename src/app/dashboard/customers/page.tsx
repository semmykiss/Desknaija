import { requirePermission } from "@/lib/authz/actor";
import { hasTenantScope, hasPermission } from "@/lib/authz/policy";
import { visibleTicketSql } from "@/lib/authz/scope";
import { db } from "@/lib/db";
import { customers } from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { ticketCountsByCustomer } from "@/lib/services/customers";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";
import { CustomersManager, type CustomerRow } from "@/components/customers-manager";
import { Users, MessageSquare } from "lucide-react";

export const dynamic = "force-dynamic";

export default async function CustomersPage() {
  const actor = await requirePermission("customer.view");
  const canEdit = hasPermission(actor, "customer.edit");
  const tenantWide = hasTenantScope(actor, "customer.view");
  const rows = await db
    .select({ customer: customers })
    .from(customers)
    .where(
      tenantWide
        ? eq(customers.tenantId, actor.tenantId)
        : and(
            eq(customers.tenantId, actor.tenantId),
            // Literal qualified correlation: drizzle renders interpolated columns
            // unqualified, which would resolve to tickets.id inside this subquery.
            sql`exists (select 1 from tickets where tickets.customer_id = customers.id and ${visibleTicketSql(actor)})`
          )
    )
    .orderBy(customers.createdAt);

  const counts = await ticketCountsByCustomer(actor.tenantId, rows.map((r) => r.customer.id));
  const chatContacts = rows.filter((r) => (r.customer.metadata as Record<string, unknown>)?.chat);
  const regularContacts = rows.length - chatContacts.length;

  const serialized: CustomerRow[] = rows.map(({ customer }) => ({
    id: customer.id,
    name: customer.name,
    email: customer.email,
    phone: customer.phone,
    company: customer.company,
    avatarUrl: customer.avatarUrl,
    metadata: (customer.metadata ?? {}) as Record<string, unknown>,
    createdAt: customer.createdAt.toISOString(),
    ticketCount: counts.get(customer.id)?.total ?? 0,
    openCount: counts.get(customer.id)?.open ?? 0,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Customers"
        subtitle={`${rows.length} contact${rows.length === 1 ? "" : "s"} · ${chatContacts.length} from live chat · ${regularContacts} from tickets and portal`}
        icon={<Users className="h-5 w-5" />}
      />

      {rows.length === 0 ? (
        <EmptyState
          title="No customers yet"
          description="Customers appear here when they submit tickets or start a live chat."
          icon={<Users className="h-6 w-6" />}
        />
      ) : (
        <>
          <CustomersManager rows={serialized} canEdit={canEdit} />
          <p className="flex items-center justify-center gap-1.5 text-center text-[11px] text-muted-foreground/70">
            <MessageSquare className="h-3 w-3" />
            Customers are created automatically from tickets, the portal and live chat — editing contact details is audited.
          </p>
        </>
      )}
    </div>
  );
}
