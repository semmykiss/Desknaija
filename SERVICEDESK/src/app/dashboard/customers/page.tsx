import { requirePermission } from "@/lib/authz/actor";
import { hasTenantScope, hasPermission } from "@/lib/authz/policy";
import { visibleTicketSql } from "@/lib/authz/scope";
import { db } from "@/lib/db";
import { companies as companiesTable, customers } from "@/lib/db/schema";
import { and, asc, eq, sql } from "drizzle-orm";
import { ticketCountsByCustomer } from "@/lib/services/customers";
import { PageHeader } from "@/components/page-header";
import {
  CustomersManager,
  type CustomerRow,
} from "@/components/customers-manager";
import {
  Users,
  Chat,
} from "@phosphor-icons/react/ssr";

export const dynamic = "force-dynamic";

export default async function CustomersPage() {
  const actor = await requirePermission("customer.view");
  const canEdit = hasPermission(actor, "customer.edit");
  const tenantWide = hasTenantScope(actor, "customer.view");
  const [rows, companyRows, counts] = await Promise.all([
    db
      .select({ customer: customers })
      .from(customers)
      .where(
        tenantWide
          ? eq(customers.tenantId, actor.tenantId)
          : and(
              eq(customers.tenantId, actor.tenantId),
              // Literal qualified correlation: drizzle renders interpolated columns
              // unqualified, which would resolve to tickets.id inside this subquery.
              sql`exists (select 1 from tickets where tickets.customer_id = customers.id and ${visibleTicketSql(actor)})`,
            ),
      )
      .orderBy(customers.createdAt),
    db
      .select({ id: companiesTable.id, name: companiesTable.name })
      .from(companiesTable)
      .where(
        and(
          eq(companiesTable.tenantId, actor.tenantId),
          eq(companiesTable.isActive, true),
        ),
      )
      .orderBy(asc(companiesTable.name)),
    // Counts cover every customer in the workspace in one grouped query; the
    // rows below only map the ids they contain, so this no longer waits for
    // the customer list before starting.
    ticketCountsByCustomer(actor.tenantId),
  ]);
  const chatContacts = rows.filter(
    (r) => (r.customer.metadata as Record<string, unknown>)?.chat,
  );
  const regularContacts = rows.length - chatContacts.length;

  const serialized: CustomerRow[] = rows.map(({ customer }) => {
    const meta = (customer.metadata ?? {}) as Record<string, unknown>;
    return {
      id: customer.id,
      name: customer.name,
      email: customer.email,
      phone: customer.phone,
      company: customer.company,
      companyId: customer.companyId,
      avatarUrl: customer.avatarUrl,
      metadata: meta,
      profile: (meta.profile as CustomerRow["profile"]) ?? {},
      createdAt: customer.createdAt.toISOString(),
      ticketCount: counts.get(customer.id)?.total ?? 0,
      openCount: counts.get(customer.id)?.open ?? 0,
    };
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Customers"
        subtitle={`${rows.length} contact${rows.length === 1 ? "" : "s"} · ${chatContacts.length} from live chat · ${regularContacts} from tickets and portal`}
        icon={<Users className="h-5 w-5" />}
      />

      <CustomersManager
        rows={serialized}
        canEdit={canEdit}
        companies={companyRows}
      />
      <p className="flex items-center justify-center gap-1.5 text-center text-[11px] text-muted-foreground/70">
        <Chat className="h-3 w-3" />
        Add contacts manually or import from CSV - customers are also created
        automatically from tickets, the portal and live chat.
      </p>
    </div>
  );
}
