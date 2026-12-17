import { requirePermission } from "@/lib/authz/actor";
import { hasTenantScope } from "@/lib/authz/policy";
import { visibleTicketSql } from "@/lib/authz/scope";
import { db } from "@/lib/db";
import { customers } from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Users, Mail, Building2, Smartphone, Monitor, MapPin, Globe, Clock, MessageSquare } from "lucide-react";
import { initials, formatRelative } from "@/lib/utils";

export const dynamic = "force-dynamic";

type ChatMeta = {
  device?: string;
  os?: string;
  browser?: string;
  city?: string;
  country?: string;
  currentUrl?: string;
  pageViews?: number;
  lastSeenAt?: string;
};

export default async function CustomersPage() {
  const actor = await requirePermission("customer.view");
  const tenantWide = hasTenantScope(actor, "customer.view");
  const rows = await db
    .select({
      customer: customers,
      ticketCount: sql<number>`(select count(*)::int from tickets where tickets.customer_id = ${customers.id})`,
      openCount: sql<number>`(select count(*)::int from tickets where tickets.status = 'open' and tickets.customer_id = ${customers.id})`,
    })
    .from(customers)
    .where(
      tenantWide
        ? eq(customers.tenantId, actor.tenantId)
        : and(
            eq(customers.tenantId, actor.tenantId),
            sql`exists (select 1 from tickets where tickets.customer_id = ${customers.id} and ${visibleTicketSql(actor)})`
          )
    )
    .orderBy(customers.createdAt);

  const chatContacts = rows.filter((r) => (r.customer.metadata as Record<string, unknown>)?.chat);
  const regularContacts = rows.length - chatContacts.length;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">Customers</h2>
        <p className="mt-1 text-muted-foreground">
          {rows.length} contact{rows.length === 1 ? "" : "s"} · {chatContacts.length} from live chat
        </p>
      </div>

      {rows.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 p-16 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-slate-100">
              <Users className="h-6 w-6 text-slate-400" />
            </div>
            <p className="font-medium">No customers yet</p>
            <p className="max-w-sm text-sm text-muted-foreground">
              Customers appear here when they submit tickets or start a live chat.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map(({ customer, ticketCount, openCount }) => {
            const meta = ((customer.metadata as Record<string, unknown>)?.chat ?? {}) as ChatMeta;
            const fromChat = !!meta.device || !!(customer.metadata as Record<string, unknown>)?.chat;
            const DeviceIcon = /mobile|iphone|android/i.test(meta.device || "") ? Smartphone : Monitor;

            return (
              <Card key={customer.id}>
                <CardContent className="p-5">
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary">
                      {initials(customer.name)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="truncate font-medium">{customer.name}</p>
                        {fromChat && (
                          <Badge variant="info" className="h-5 px-1.5 text-[10px]">
                            <MessageSquare className="mr-1 h-3 w-3" /> Chat
                          </Badge>
                        )}
                      </div>
                      {customer.company && (
                        <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                          <Building2 className="h-3 w-3" /> {customer.company}
                        </p>
                      )}
                    </div>
                  </div>

                  {customer.email && !customer.email.includes("@visitors.local") && (
                    <p className="mt-3 flex items-center gap-1.5 truncate text-sm text-muted-foreground">
                      <Mail className="h-3.5 w-3.5" /> {customer.email}
                    </p>
                  )}

                  {/* Live chat contact intelligence */}
                  {fromChat && (
                    <div className="mt-3 space-y-2 rounded-lg border border-border bg-secondary/40 p-3">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Visitor intelligence
                      </p>
                      {(meta.device || meta.os || meta.browser) && (
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                          <DeviceIcon className="h-3.5 w-3.5" />
                          {[meta.device, meta.os, meta.browser].filter(Boolean).join(" · ")}
                        </p>
                      )}
                      {(meta.city || meta.country) && (
                        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <MapPin className="h-3.5 w-3.5" /> {[meta.city, meta.country].filter(Boolean).join(", ")}
                        </p>
                      )}
                      {meta.currentUrl && (
                        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <Globe className="h-3.5 w-3.5" />
                          <span className="truncate" title={meta.currentUrl}>Viewing: {meta.currentUrl.replace(/^https?:\/\//, "")}</span>
                        </p>
                      )}
                      {meta.pageViews != null && (
                        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <Clock className="h-3.5 w-3.5" /> {meta.pageViews} page views
                          {meta.lastSeenAt ? ` · last seen ${formatRelative(new Date(meta.lastSeenAt))}` : ""}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="mt-4 flex items-center gap-2">
                    <Badge variant="secondary">{ticketCount} tickets</Badge>
                    {Number(openCount) > 0 && <Badge variant="info">{openCount} open</Badge>}
                  </div>
                  <p className="mt-3 text-xs text-muted-foreground">Joined {formatRelative(customer.createdAt)}</p>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}