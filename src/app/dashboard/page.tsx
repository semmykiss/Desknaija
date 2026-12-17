import Link from "next/link";
import { requireActor } from "@/lib/authz/actor";
import { hasPermission } from "@/lib/authz/policy";
import { getStats, listTickets } from "@/lib/services/tickets";
import { StatCard } from "@/components/stat-card";
import { TicketRow } from "@/components/ticket-row";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Plus,
  Ticket as TicketIcon,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Mail,
  Users,
  ChevronRight,
  BookOpen,
  MessageSquare,
  Phone,
} from "lucide-react";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const actor = await requireActor();
  const canViewTickets = hasPermission(actor, "ticket.view");
  const canCreateTicket = hasPermission(actor, "ticket.create");
  const stats = canViewTickets
    ? await getStats(actor.tenantId, actor)
    : { total: 0, open: 0, pending: 0, resolved: 0, closed: 0, unassigned: 0, breached: 0, atRisk: 0, avgFirstResponseMin: 0, avgResolutionMin: 0, csatAvg: 0, csatCount: 0, reopened: 0 };
  const recent = canViewTickets ? await listTickets(actor.tenantId, {}, actor) : [];

  const slaCompliance = stats.total ? Math.round(((stats.total - stats.breached) / stats.total) * 100) : 100;
  const resolutionRate = stats.total > 0 ? Math.round((stats.resolved / stats.total) * 100) : 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Good day, ${actor.name.split(" ")[0]} 👋`}
        subtitle="Here's what's happening in your support workspace."
        action={
          canCreateTicket ? (
            <Button asChild className="gradient-brand shadow-md">
              <Link href="/dashboard/tickets/new">
                <Plus className="h-4 w-4" /> New ticket
              </Link>
            </Button>
          ) : undefined
        }
      />

      {/* Stat cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          title="Total Tickets"
          value={stats.total}
          icon={<TicketIcon className="h-5 w-5" />}
          delta={stats.total > 0 ? { value: "All time", positive: true } : undefined}
        />
        <StatCard
          title="Open"
          value={stats.open}
          icon={<Clock className="h-5 w-5" />}
          variant="warning"
        />
        <StatCard
          title="Pending"
          value={stats.pending}
          icon={<AlertTriangle className="h-5 w-5" />}
          variant="info"
        />
        <StatCard
          title="Resolved"
          value={stats.resolved}
          icon={<CheckCircle2 className="h-5 w-5" />}
          variant="success"
          delta={stats.total > 0 ? { value: `${resolutionRate}% resolution rate`, positive: true } : undefined}
        />
      </div>

      {/* Main grid: recent tickets + side stack */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Recent tickets */}
        <Card className="lg:col-span-2 h-fit shadow-sm">
          <CardHeader className="flex flex-row items-center justify-between px-5 py-4">
            <h3 className="text-base font-semibold">Recent tickets</h3>
            <Link
              href="/dashboard/tickets"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary transition-colors hover:text-primary/80"
            >
              View all <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            {recent.length === 0 ? (
              <EmptyState
                title="No tickets yet"
                description="Create your first ticket or submit one from the customer portal."
                icon={<TicketIcon className="h-10 w-10 text-muted-foreground/50" />}
                action={
                  <Button asChild className="gradient-brand mt-2">
                    <Link href="/dashboard/tickets/new">Create ticket</Link>
                  </Button>
                }
              />
            ) : (
              <div>
                {recent.slice(0, 6).map(({ ticket, customerName, assigneeName }) => (
                  <TicketRow key={ticket.id} ticket={ticket} customerName={customerName} assigneeName={assigneeName} />
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Side stack */}
        <div className="space-y-6">
          {/* Quick actions */}
          <Card className="shadow-sm">
            <CardHeader className="px-5 py-4">
              <h3 className="text-base font-semibold">Quick actions</h3>
            </CardHeader>
            <CardContent className="px-5 pb-5 pt-0">
              <div className="grid gap-2">
                <Button asChild variant="outline" className="justify-start gap-2.5">
                  <Link href="/dashboard/tickets/new">
                    <Plus className="h-4 w-4 text-primary" /> New ticket
                  </Link>
                </Button>
                <Button asChild variant="outline" className="justify-start gap-2.5">
                  <Link href="/dashboard/chat">
                    <MessageSquare className="h-4 w-4 text-primary" /> Live chat inbox
                  </Link>
                </Button>
                <Button asChild variant="outline" className="justify-start gap-2.5">
                  <Link href="/dashboard/customers">
                    <Users className="h-4 w-4 text-primary" /> Customers
                  </Link>
                </Button>
                <Button asChild variant="outline" className="justify-start gap-2.5">
                  <Link href="/dashboard/knowledge">
                    <BookOpen className="h-4 w-4 text-primary" /> Knowledge base
                  </Link>
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* SLA health */}
          <Card className="shadow-sm">
            <CardHeader className="flex flex-row items-center gap-2 px-5 py-4">
              <Sparkles className="h-4 w-4 text-primary" />
              <h3 className="text-base font-semibold">SLA health</h3>
            </CardHeader>
            <CardContent className="px-5 pb-5 pt-0">
              <div className="flex items-end justify-between">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Compliance</p>
                  <p className="mt-1 text-3xl font-bold tracking-tight">{slaCompliance}%</p>
                </div>
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/10">
                  <CheckCircle2 className="h-6 w-6 text-emerald-600" />
                </div>
              </div>
              {/* Progress bar */}
              <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-secondary">
                <div
                  className={`h-full rounded-full transition-all duration-700 ${
                    slaCompliance >= 80 ? "bg-emerald-500" : slaCompliance >= 50 ? "bg-amber-500" : "bg-rose-500"
                  }`}
                  style={{ width: `${Math.min(slaCompliance, 100)}%` }}
                />
              </div>
              <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                <span>{stats.breached} breached</span>
                <span>Avg first response {Math.round(stats.avgFirstResponseMin)}m</span>
              </div>
            </CardContent>
          </Card>

          {/* Call center promo */}
          <Card className="gradient-brand border-0 text-white shadow-md">
            <CardContent className="p-5">
              <Badge className="mb-2.5 bg-white/20 text-white border-white/20 hover:bg-white/20">Coming soon</Badge>
              <h3 className="text-base font-semibold">Call center</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-white/80">
                Twilio-powered calling, IVR menus and call recording are on the roadmap.
              </p>
              <Button
                size="sm"
                className="mt-4 gap-2 bg-white text-primary hover:bg-white/90"
                disabled
              >
                <Phone className="h-3.5 w-3.5" /> Notify me
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}