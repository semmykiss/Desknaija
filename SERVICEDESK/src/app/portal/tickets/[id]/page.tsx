import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, inArray } from "drizzle-orm";
import {
  ArrowLeft,
  CheckCircle,
  Clock,
  FileText,
  Lifebuoy,
  Lock,
  Chat,
  ShieldCheck,
  Star,
} from "@phosphor-icons/react/ssr";
import { db } from "@/lib/db";
import {
  customFields,
  messages,
  services,
  ticketEvents,
  ticketTypes,
} from "@/lib/db/schema";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PortalHero, PortalShell } from "@/components/portal-shell";
import { PortalReplyForm } from "@/components/portal-reply-form";
import {
  PortalAttachmentList,
  type PortalVisibleAttachment,
} from "@/components/portal-attachment-list";
import { RememberRecentTicket } from "@/components/remember-recent-ticket";
import { findPortalTicketByToken } from "@/lib/portal-access";
import { getPortalContext, resolvePortalTenant } from "@/lib/portal";
import { isAttachmentVisibleToCustomer, portalHref } from "@/lib/portal-shared";
import {
  listTicketAttachments,
  maxAttachmentBytes,
} from "@/lib/services/attachments";
import { listTicketStatuses } from "@/lib/services/ticket-statuses";
import {
  cn,
  formatDateTime,
  formatRelative,
  ticketNumber,
  STATUS_LABELS,
  PRIORITY_LABELS,
  CHANNEL_LABELS,
  TICKET_TYPE_LABELS,
} from "@/lib/utils";

export const dynamic = "force-dynamic";

const VISIBLE_EVENTS = [
  "created",
  "customer_reply",
  "reopened",
  "csat",
  "reply",
] as const;

const STATUS_STYLE: Record<string, string> = {
  open: "bg-info/10 text-info ring-info/25",
  pending: "bg-warning/10 text-warning ring-warning/25",
  resolved: "bg-success/10 text-success ring-success/25",
  closed: "bg-muted text-muted-foreground ring-border/70",
};

const STATUS_DOT: Record<string, string> = {
  open: "bg-info",
  pending: "bg-warning",
  resolved: "bg-success",
  closed: "bg-muted-foreground/60",
};

function humanizeSlug(slug: string): string {
  return slug.replace(/[_-]+/g, "").replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatCustomValue(
  value: unknown,
  def: typeof customFields.$inferSelect | undefined,
): string {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) {
    const opts = def?.options ?? [];
    return value
      .map((item) => {
        const match = opts.find(
          (o) => (typeof o === "string" ? o : o.value) === item,
        );
        return typeof match === "string"
          ? match
          : (match?.label ?? String(item));
      })
      .join(",");
  }
  const opts = def?.options ?? [];
  const match = opts.find(
    (o) => (typeof o === "string" ? o : o.value) === value,
  );
  if (match)
    return typeof match === "string" ? match : (match.label ?? match.value);
  return String(value);
}

export default async function PortalTicketPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ token?: string; tenant?: string }>;
}) {
  const { id } = await params;
  const { token, tenant: tenantRef } = await searchParams;
  if (!token) notFound();

  const access = await findPortalTicketByToken(id, token);
  if (!access) notFound();

  if (tenantRef?.trim()) {
    const requested = await resolvePortalTenant(tenantRef);
    if (!requested || requested.id !== access.tenant.id) notFound();
  }

  const { ticket, tenant, attachmentsEnabled } = access;
  const { settings, branding, terminology } = getPortalContext(tenant);
  const tenantSlug = tenant.slug;

  const customFieldKeys = Object.keys(ticket.customFields ?? {});

  const [
    thread,
    events,
    attachmentRows,
    serviceRow,
    typeRows,
    customFieldDefs,
    ticketStatuses,
  ] = await Promise.all([
    db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.tenantId, tenant.id),
          eq(messages.ticketId, ticket.id),
          eq(messages.isInternal, false),
        ),
      )
      .orderBy(asc(messages.createdAt)),
    db
      .select()
      .from(ticketEvents)
      .where(
        and(
          eq(ticketEvents.tenantId, tenant.id),
          eq(ticketEvents.ticketId, ticket.id),
          inArray(ticketEvents.type, [...VISIBLE_EVENTS]),
        ),
      )
      .orderBy(asc(ticketEvents.createdAt)),
    attachmentsEnabled
      ? listTicketAttachments(tenant.id, ticket.id)
      : Promise.resolve([]),
    ticket.serviceId
      ? db
          .select({
            id: services.id,
            name: services.name,
            description: services.description,
          })
          .from(services)
          .where(
            and(
              eq(services.id, ticket.serviceId),
              eq(services.tenantId, tenant.id),
            ),
          )
          .limit(1)
      : Promise.resolve([]),
    db
      .select({ slug: ticketTypes.slug, name: ticketTypes.name })
      .from(ticketTypes)
      .where(
        and(
          eq(ticketTypes.tenantId, tenant.id),
          eq(ticketTypes.slug, ticket.type),
        ),
      )
      .limit(1),
    customFieldKeys.length > 0
      ? db
          .select()
          .from(customFields)
          .where(
            and(
              eq(customFields.tenantId, tenant.id),
              inArray(customFields.slug, customFieldKeys),
            ),
          )
      : Promise.resolve([]),
    listTicketStatuses(tenant.id),
  ]);

  const service = serviceRow[0];
  const typeName =
    typeRows[0]?.name ??
    TICKET_TYPE_LABELS[ticket.type] ??
    humanizeSlug(ticket.type);
  const fieldBySlug = new Map(customFieldDefs.map((f) => [f.slug, f]));
  const customFieldRows = customFieldKeys
    .map((slug) => {
      const def = fieldBySlug.get(slug);
      const value = formatCustomValue(ticket.customFields[slug], def);
      return value
        ? { slug, label: def?.name ?? humanizeSlug(slug), value }
        : null;
    })
    .filter(
      (row): row is { slug: string; label: string; value: string } =>
        row !== null,
    );

  const visibleMessageIds = new Set(thread.map((m) => m.id));
  const visibleAttachments = attachmentRows.filter((row) =>
    isAttachmentVisibleToCustomer(row, visibleMessageIds),
  );

  const toPublicAttachment = (
    row: (typeof attachmentRows)[number],
  ): PortalVisibleAttachment => ({
    id: row.id,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    createdAt: new Date(row.createdAt).toISOString(),
    deletable: row.uploaderId === null,
  });

  const attachmentsByMessage = new Map<string, PortalVisibleAttachment[]>();
  const ticketUploads: PortalVisibleAttachment[] = [];
  for (const row of visibleAttachments) {
    const item = toPublicAttachment(row);
    if (row.messageId && visibleMessageIds.has(row.messageId)) {
      const list = attachmentsByMessage.get(row.messageId) ?? [];
      list.push(item);
      attachmentsByMessage.set(row.messageId, list);
    } else if (!row.messageId) {
      ticketUploads.push(item);
    }
  }

  type TimelineItem =
    | {
        at: Date;
        kind: "message";
        id: string;
        body: string;
        author: string;
        authorType: string;
        attachments: PortalVisibleAttachment[];
      }
    | {
        at: Date;
        kind: "event";
        id: string;
        title: string;
        body: string;
        actorName: string | null;
      };

  const items: TimelineItem[] = [
    ...thread.map((m) => ({
      at: new Date(m.createdAt),
      kind: "message" as const,
      id: m.id,
      body: m.body,
      author: m.authorName,
      authorType: m.authorType,
      attachments: attachmentsByMessage.get(m.id) ?? [],
    })),
    ...events.map((e) => ({
      at: new Date(e.createdAt),
      kind: "event" as const,
      id: e.id,
      title: e.type,
      body: e.message,
      actorName: e.actorName,
    })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());

  const statusDef = ticketStatuses.find((s) => s.key === ticket.status);
  const statusLabel =
    statusDef?.label ?? STATUS_LABELS[ticket.status] ?? ticket.status;
  const closed = statusDef
    ? statusDef.stage === "resolved" || statusDef.stage === "closed"
    : ticket.status === "resolved" || ticket.status === "closed";
  const canRate =
    closed && ticket.satisfactionScore == null && !!ticket.csatToken;
  const maxAttachmentMb = Math.round(maxAttachmentBytes() / (1024 * 1024));

  return (
    <PortalShell
      tenantSlug={tenantSlug}
      branding={branding}
      narrow
      terminology={terminology}
      hero={
        <PortalHero
          compact
          narrow
          eyebrow={
            <>
              {ticketNumber(ticket.number)} · {statusLabel}
            </>
          }
          title={ticket.subject}
          meta={
            <>
              <span className="inline-flex items-center gap-1.5">
                <Lock
                  className="h-3.5 w-3.5"
                  style={{ color: "#A9C3D6" }}
                />{" "}
                Private request link
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Clock
                  className="h-3.5 w-3.5"
                  style={{ color: "#A9C3D6" }}
                />{" "}
                Opened {formatDateTime(ticket.createdAt)}
              </span>
              <span>Updated {formatRelative(ticket.updatedAt)}</span>
              {ticket.resolvedAt && (
                <span>Resolved {formatDateTime(ticket.resolvedAt)}</span>
              )}
            </>
          }
          actions={
            <>
              {!closed && (
                <Button
                  asChild
                  className="h-11 rounded-full px-6 text-sm font-semibold shadow-lg shadow-black/25 hover:brightness-105"
                  style={{ backgroundColor: "#315D79", color: "#FFFFFF" }}
                >
                  <a href="#reply">
                    <Chat className="h-4 w-4" /> Add a reply
                  </a>
                </Button>
              )}
              <Link
                href={portalHref("/portal", tenantSlug)}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-white/15 px-6 text-sm font-medium text-[#E9EDF1] transition-colors hover:border-white/30 hover:bg-white/[0.05]"
              >
                <ArrowLeft className="h-4 w-4" />{" "}
                {terminology.ticketSingular === "Ticket"
                  ? "Help centre"
                  : `${terminology.ticketSingular} help`}
              </Link>
            </>
          }
        />
      }
    >
      <RememberRecentTicket
        tenantSlug={tenantSlug}
        ticket={{
          id: ticket.id,
          number: ticket.number,
          subject: ticket.subject,
          token,
        }}
      />

      {/* Ticket summary */}
      <Card className="relative overflow-hidden rounded-2xl border-border/70 shadow-sm">
        <div
          className="pointer-events-none absolute inset-x-12 top-0 h-px bg-gradient-to-r from-transparent via-primary/45 to-transparent"
          aria-hidden="true"
        />
        <CardContent className="p-6 sm:p-7">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ring-inset",
                STATUS_STYLE[ticket.status] ??
                  "bg-muted text-muted-foreground ring-border/70",
              )}
            >
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  STATUS_DOT[ticket.status] ?? "bg-muted-foreground/60",
                )}
                aria-hidden
              />
              {statusLabel}
            </span>
            <span className="rounded border border-border/70 bg-muted/50 px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
              {PRIORITY_LABELS[ticket.priority] ?? ticket.priority} priority
            </span>
            <span className="rounded border border-border/70 bg-muted/50 px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
              {typeName}
            </span>
            <span className="rounded border border-border/70 bg-muted/50 px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
              {CHANNEL_LABELS[ticket.channel] ?? ticket.channel}
            </span>
            <span className="ml-auto rounded-md border border-border/70 bg-muted px-2 py-1 font-mono text-[11px] font-medium text-muted-foreground">
              {ticketNumber(ticket.number)}
            </span>
          </div>

          {(service || customFieldRows.length > 0) && (
            <div className="mt-5 grid gap-4 rounded-xl border border-border/70 bg-muted/25 p-4 sm:grid-cols-2">
              {service && (
                <div className="sm:col-span-2">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                    Service
                  </p>
                  <p className="mt-1.5 flex items-start gap-2 text-sm font-medium">
                    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">
                      <Lifebuoy className="h-3 w-3" />
                    </span>
                    <span>
                      {service.name}
                      {service.description && (
                        <span className="block text-xs font-normal text-muted-foreground">
                          {service.description}
                        </span>
                      )}
                    </span>
                  </p>
                </div>
              )}
              {customFieldRows.map((row) => (
                <div key={row.slug}>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                    {row.label}
                  </p>
                  <p className="mt-1.5 whitespace-pre-wrap text-sm font-medium text-foreground/90">
                    {row.value}
                  </p>
                </div>
              ))}
            </div>
          )}

          {closed && (
            <div className="mt-5 flex flex-wrap items-center gap-2.5 rounded-xl border border-success/25 bg-success/10 px-3.5 py-2.5 text-sm text-success">
              <CheckCircle className="h-4 w-4 shrink-0" />
              <span>
                This request has been marked as resolved. If it isn&apos;t
                sorted, reply below and we&apos;ll reopen it.
              </span>
            </div>
          )}
          {ticket.reopenedCount > 0 && (
            <p className="mt-3 text-xs text-muted-foreground">
              Reopened {ticket.reopenedCount} time
              {ticket.reopenedCount === 1 ? "" : "s"} after a customer reply.
            </p>
          )}
        </CardContent>
      </Card>

      {/* CSAT prompt */}
      {canRate && (
        <Card className="mt-5 rounded-2xl border-warning/30 bg-warning/[0.06]">
          <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-warning/15 text-warning ring-1 ring-inset ring-warning/25">
                <Star className="h-4 w-4" />
              </span>
              <div>
                <p className="font-semibold tracking-tight">How did we do?</p>
                <p className="text-sm text-muted-foreground">
                  Rate the support you received - it takes about 10 seconds.
                </p>
              </div>
            </div>
            <Button asChild size="sm">
              <Link
                href={portalHref(
                  `/portal/survey/${ticket.csatToken}`,
                  tenantSlug,
                )}
              >
                Rate support
              </Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {ticket.satisfactionScore != null && (
        <Card className="mt-5 rounded-2xl border-border/70">
          <CardContent className="flex flex-wrap items-center gap-3 p-5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-warning/10 text-warning ring-1 ring-inset ring-warning/25">
              <Star className="h-4 w-4 fill-warning" />
            </span>
            <div className="min-w-0 flex-1">
              <div
                className="flex items-center gap-0.5"
                aria-label={`Rated ${ticket.satisfactionScore} out of 5`}
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <Star
                    key={n}
                    className={cn(
                      "h-4 w-4",
                      n <= (ticket.satisfactionScore ?? 0)
                        ? "fill-warning text-warning"
                        : "text-muted-foreground/30",
                    )}
                  />
                ))}
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                You rated this support{" "}
                <span className="font-semibold text-foreground">
                  {ticket.satisfactionScore}/5
                </span>
                . Thank you for your feedback!
              </p>
            </div>
            {ticket.csatComment && (
              <p className="w-full rounded-xl border border-border/60 bg-muted/30 px-3.5 py-2.5 text-sm italic text-muted-foreground">
                “{ticket.csatComment}”
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Shared files uploaded directly to the ticket */}
      {ticketUploads.length > 0 && (
        <Card className="mt-5 rounded-2xl border-border/70">
          <CardContent className="p-5">
            <p className="mb-3 flex items-center gap-2 text-sm font-semibold tracking-tight">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">
                <FileText className="h-3.5 w-3.5" />
              </span>
              Shared files
            </p>
            <PortalAttachmentList
              ticketId={ticket.id}
              token={token}
              attachments={ticketUploads}
            />
          </CardContent>
        </Card>
      )}

      {/* Conversation */}
      <section aria-label="Conversation" className="mt-8">
        <div className="mb-4 flex items-center gap-3">
          <h2 className="text-[10.5px] font-semibold uppercase tracking-[0.22em] text-muted-foreground">
            Conversation
          </h2>
          {items.length > 0 && (
            <span className="rounded border border-border/70 bg-muted/50 px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
              {items.length}
            </span>
          )}
          <span className="h-px flex-1 bg-border/70" aria-hidden />
        </div>
        {items.length === 0 ? (
          <Card className="rounded-2xl border-border/70">
            <CardContent className="flex flex-col items-center p-8 text-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">
                <Chat className="h-4.5 w-4.5" />
              </span>
              <p className="mt-3 text-sm text-muted-foreground">
                No messages yet. Add a reply below and our team will follow up.
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-3">
            {items.map((item) => {
              if (item.kind === "event") {
                const Icon =
                  item.title === "csat"
                    ? Star
                    : item.title === "created"
                      ? FileText
                      : item.title === "reopened"
                        ? Clock
                        : Chat;
                return (
                  <div
                    key={`event-${item.id}`}
                    className="flex items-center gap-2.5 px-1 py-0.5 text-xs text-muted-foreground"
                  >
                    <span
                      className={cn(
                        "flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border/70 bg-card",
                        item.title === "csat"
                          ? "text-warning"
                          : item.title === "reopened"
                            ? "text-info"
                            : "text-primary/70",
                      )}
                    >
                      <Icon className="h-3 w-3" />
                    </span>
                    <span className="min-w-0 flex-1">
                      {item.actorName && (
                        <span className="font-medium text-foreground/80">
                          {item.actorName}{" "}
                        </span>
                      )}
                      {item.body}
                    </span>
                    <span className="shrink-0" title={formatDateTime(item.at)}>
                      {formatRelative(item.at)}
                    </span>
                  </div>
                );
              }

              const mine = item.authorType === "customer";
              return (
                <div
                  key={`message-${item.id}`}
                  className={cn(
                    "rounded-xl border p-4 sm:p-5",
                    mine
                      ? "border-border/70 bg-card"
                      : "border-primary/25 bg-primary/[0.04]",
                  )}
                >
                  <div className="mb-3 flex items-center gap-2.5">
                    <span
                      className={cn(
                        "flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-bold",
                        mine
                          ? "bg-muted text-muted-foreground ring-1 ring-inset ring-border/70"
                          : "bg-primary text-primary-foreground",
                      )}
                    >
                      {(item.author || "?").slice(0, 1).toUpperCase()}
                    </span>
                    <span className="min-w-0 truncate text-sm font-semibold tracking-tight">
                      {item.author}
                      {mine ? (
                        <span className="ml-2 rounded border border-border/70 bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                          you
                        </span>
                      ) : (
                        <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary ring-1 ring-inset ring-primary/15">
                          Support team
                        </span>
                      )}
                    </span>
                    <span
                      className="ml-auto shrink-0 text-[11px] text-muted-foreground"
                      title={formatDateTime(item.at)}
                    >
                      {formatRelative(item.at)}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground/85">
                    {item.body}
                  </p>
                  {item.attachments.length > 0 && (
                    <PortalAttachmentList
                      ticketId={ticket.id}
                      token={token}
                      attachments={item.attachments}
                      className="mt-3 border-t border-border/60 pt-3"
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Reply */}
      <Card id="reply" className="mt-6 scroll-mt-24 rounded-2xl border-border/70 shadow-sm">
        <CardContent className="p-5 sm:p-6">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-2 text-sm font-semibold tracking-tight">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Chat className="h-3.5 w-3.5" />
              </span>
              Add a reply
            </p>
            {attachmentsEnabled && (
              <span className="inline-flex items-center gap-1 rounded border border-border/70 bg-muted/40 px-2.5 py-1 text-[11px] text-muted-foreground">
                <ShieldCheck className="h-3 w-3 text-primary" /> Files are
                scanned before sharing
              </span>
            )}
          </div>
          <p className="mb-3 text-xs text-muted-foreground">
            Our support team gets notified by email when you reply.
          </p>
          <PortalReplyForm
            ticketId={ticket.id}
            token={token}
            tenantSlug={tenantSlug}
            attachmentsEnabled={attachmentsEnabled}
            maxAttachmentMb={maxAttachmentMb}
            disabled={closed}
          />
        </CardContent>
      </Card>

      <p className="mt-6 text-center text-[11px] leading-relaxed text-muted-foreground">
        Keep this page&apos;s link private - anyone with it can view your ticket
        and files.
        <br />
        Need to start a new request?{""}
        <Link
          href={portalHref("/portal", tenantSlug)}
          className="font-medium text-primary hover:underline"
        >
          Visit the help centre
        </Link>
        .
      </p>
    </PortalShell>
  );
}
