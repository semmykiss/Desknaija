import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { tickets, messages, ticketEvents, customers, tenants } from "@/lib/db/schema";
import { and, eq, asc, inArray } from "drizzle-orm";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn, formatDateTime, formatRelative, ticketNumber, STATUS_LABELS, PRIORITY_LABELS, CHANNEL_LABELS, TICKET_TYPE_LABELS } from "@/lib/utils";
import { PortalReplyForm } from "@/components/portal-reply-form";
import { ArrowLeft, CheckCircle2, Clock, MessageSquare, Star, Lock } from "lucide-react";

export const dynamic = "force-dynamic";

const VISIBLE_EVENTS = new Set(["created", "customer_reply", "reopened", "csat", "reply"]);

const STATUS_STYLE: Record<string, string> = {
  open: "bg-blue-100 text-blue-700",
  pending: "bg-amber-100 text-amber-700",
  resolved: "bg-emerald-100 text-emerald-700",
  closed: "bg-slate-200 text-slate-600",
};

export default async function PortalTicketPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ token?: string }>;
}) {
  const { id } = await params;
  const { token } = await searchParams;
  if (!token) notFound();

  const [row] = await db
    .select({ ticket: tickets, customerName: customers.name, tenantName: tenants.name })
    .from(tickets)
    .leftJoin(customers, eq(tickets.customerId, customers.id))
    .leftJoin(tenants, eq(tickets.tenantId, tenants.id))
    .where(and(eq(tickets.id, id), eq(tickets.portalToken, token)))
    .limit(1);
  if (!row) notFound();

  const ticket = row.ticket;
  const [thread, events] = await Promise.all([
    db.select().from(messages).where(and(eq(messages.ticketId, id), eq(messages.isInternal, false))).orderBy(asc(messages.createdAt)),
    db.select().from(ticketEvents).where(and(eq(ticketEvents.ticketId, id), inArray(ticketEvents.type, [...VISIBLE_EVENTS]))).orderBy(asc(ticketEvents.createdAt)),
  ]);

  type Item = { at: Date; kind: "message" | "event"; body: string; author?: string; authorType?: string; title?: string };
  const items: Item[] = [
    ...thread.map((m) => ({ at: new Date(m.createdAt), kind: "message" as const, body: m.body, author: m.authorName, authorType: m.authorType })),
    ...events.map((e) => ({ at: new Date(e.createdAt), kind: "event" as const, body: e.message, title: e.type })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());

  const closed = ticket.status === "resolved" || ticket.status === "closed";
  const canRate = closed && ticket.satisfactionScore == null && !!ticket.csatToken;

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="border-b bg-white">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-6">
          <Link href="/portal" className="flex items-center gap-2">
            <div className="gradient-brand flex h-8 w-8 items-center justify-center rounded-lg font-bold text-white">D</div>
            <span className="font-bold">{row.tenantName ?? "Support"} Help Centre</span>
          </Link>
          <Button variant="ghost" size="sm" asChild><Link href="/portal"><ArrowLeft className="h-4 w-4" /> Portal home</Link></Button>
        </div>
      </header>

      <section className="mx-auto max-w-3xl space-y-5 px-6 py-8">
        <Card>
          <CardContent className="p-6">
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium", STATUS_STYLE[ticket.status])}>{STATUS_LABELS[ticket.status]}</span>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs capitalize text-slate-600">{PRIORITY_LABELS[ticket.priority]} priority</span>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs text-slate-600">{TICKET_TYPE_LABELS[ticket.type] ?? ticket.type}</span>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs text-slate-600">{CHANNEL_LABELS[ticket.channel]}</span>
            </div>
            <h1 className="mt-3 text-2xl font-bold tracking-tight">{ticket.subject}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {ticketNumber(ticket.number)} · opened {formatDateTime(ticket.createdAt)}
              {ticket.resolvedAt ? ` · resolved ${formatDateTime(ticket.resolvedAt)}` : ""}
            </p>
            {closed && (
              <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                <CheckCircle2 className="h-4 w-4" /> This request has been marked as resolved. If it isn't sorted, reply below and we'll reopen it.
              </div>
            )}
          </CardContent>
        </Card>

        {canRate && (
          <Card className="border-amber-200 bg-amber-50/60">
            <CardContent className="flex flex-wrap items-center justify-between gap-3 p-5">
              <div>
                <p className="flex items-center gap-2 font-semibold text-amber-900"><Star className="h-4 w-4 text-amber-500" /> How did we do?</p>
                <p className="text-sm text-amber-800/80">Rate the support you received — it takes 10 seconds.</p>
              </div>
              <Button asChild className="bg-amber-500 hover:bg-amber-600"><Link href={`/portal/survey/${ticket.csatToken}`}>Rate support</Link></Button>
            </CardContent>
          </Card>
        )}

        {ticket.satisfactionScore != null && (
          <Card>
            <CardContent className="flex items-center gap-3 p-5">
              <div className="flex text-xl">
                {[1, 2, 3, 4, 5].map((n) => <span key={n} className={n <= (ticket.satisfactionScore ?? 0) ? "text-amber-500" : "text-slate-200"}>★</span>)}
              </div>
              <p className="text-sm text-muted-foreground">You rated this support {ticket.satisfactionScore}/5. Thank you!</p>
            </CardContent>
          </Card>
        )}

        <div className="space-y-3">
          {items.map((item, i) => {
            if (item.kind === "event") {
              return (
                <div key={i} className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
                  {item.title === "csat" ? <Star className="h-3.5 w-3.5 text-amber-500" /> : item.title === "reopened" ? <Clock className="h-3.5 w-3.5 text-blue-500" /> : <MessageSquare className="h-3.5 w-3.5" />}
                  <span className="flex-1">{item.title === "created" ? "Request created" : item.body}</span>
                  <span>{formatRelative(item.at)}</span>
                </div>
              );
            }
            const mine = item.authorType === "customer";
            return (
              <div key={i} className={cn("rounded-xl border p-4", mine ? "bg-white" : "bg-indigo-50/50 border-indigo-100")}>
                <div className="mb-2 flex items-center gap-2">
                  <span className={cn("flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold", mine ? "bg-slate-200 text-slate-600" : "bg-primary/10 text-primary")}>
                    {(item.author ?? "?").slice(0, 1).toUpperCase()}
                  </span>
                  <span className="text-sm font-medium">{item.author}{mine ? " (you)" : " · Support team"}</span>
                  <span className="ml-auto text-xs text-muted-foreground" title={formatDateTime(item.at)}>{formatRelative(item.at)}</span>
                </div>
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{item.body}</p>
              </div>
            );
          })}
        </div>

        <Card>
          <CardContent className="p-5">
            <p className="mb-3 flex items-center gap-2 text-sm font-semibold"><Lock className="h-3.5 w-3.5 text-muted-foreground" /> Add a reply</p>
            <PortalReplyForm ticketId={ticket.id} token={token} disabled={closed} />
          </CardContent>
        </Card>

        <p className="text-center text-xs text-muted-foreground">Keep this page's link private — it gives direct access to your ticket. Powered by DeskNaija.</p>
      </section>
    </main>
  );
}
