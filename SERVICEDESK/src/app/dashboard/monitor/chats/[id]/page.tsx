import Link from "next/link";
import { notFound } from "next/navigation";
import { requireMonitorAccess, isUuid } from "@/lib/authz/actor";
import { hasPermission } from "@/lib/authz/policy";
import { monitorChatScope } from "@/lib/authz/monitor";
import { monitorChatScopeAllowsConversation } from "@/lib/monitor-stream";
import { getConversation, listMessages } from "@/lib/services/chat";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { SilentMonitorNotice } from "@/components/monitor-notice";
import { MonitorLiveRefresh } from "@/components/monitor-live-refresh";
import { MonitorInternalNoteComposer } from "@/components/monitor-internal-note";
import {
  ArrowBendUpLeft,
  ArrowLeft,
  ArrowClockwise,
  ChatCircleDots,
  Clock,
  Eye,
  Lock,
  User,
} from "@phosphor-icons/react/ssr";
import {
  PRIORITY_LABELS,
  formatDateTime,
  formatRelative,
} from "@/lib/utils";

export const dynamic = "force-dynamic";

const STATUS_VARIANT: Record<
  string,
  "open" | "pending" | "resolved" | "secondary"
> = {
  open: "open",
  pending: "pending",
  resolved: "resolved",
  closed: "secondary",
};

export default async function MonitorChatDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await requireMonitorAccess();
  const { id } = await params;
  if (!isUuid(id)) notFound();

  const conversation = await getConversation({
    tenantId: actor.tenantId,
    id,
  });
  if (!conversation) notFound();
  const scope = await monitorChatScope(actor);
  if (
    !monitorChatScopeAllowsConversation(scope, conversation.conversation)
  ) {
    notFound();
  }

  const messages = await listMessages({
    tenantId: actor.tenantId,
    conversationId: id,
    limit: 200,
  });

  const { conversation: conv, visitor, assignee, ticket } = conversation;
  const visitorLabel =
    visitor?.name ?? visitor?.email ?? conv.subject ?? "Visitor conversation";
  const canAddInternalNote = hasPermission(actor, "monitor.note");

  return (
    <div className="space-y-5">
      <PageHeader
        title={visitorLabel}
        subtitle={`Live chat observed read-only for QA and training · ${conv.status}`}
        icon={<ChatCircleDots className="h-5 w-5" />}
        breadcrumb={[
          { label: "Supervisor Monitor", href: "/dashboard/monitor" },
          { label: "Live chats", href: "/dashboard/monitor/chats" },
          { label: conv.subject ?? "Conversation" },
        ]}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <SilentMonitorNotice compact />
            <MonitorLiveRefresh
              streamUrl={`/api/monitor/chats/${conv.id}/stream`}
              events={["message", "conversation"]}
            />
            <Button asChild variant="outline" size="sm">
              <Link href="/dashboard/monitor/chats">
                <ArrowLeft className="h-3.5 w-3.5" /> Back to chats
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={`/dashboard/monitor/chats/${conv.id}`}>
                <ArrowClockwise className="h-3.5 w-3.5" /> Refresh
              </Link>
            </Button>
          </div>
        }
      />

      <SilentMonitorNotice />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
            <div>
              <h2 className="font-display text-lg font-normal text-foreground">
                Live transcript
              </h2>
              <p className="text-xs text-muted-foreground">
                {messages.length} message{messages.length === 1 ? "" : "s"} ·
                updates appear automatically without signaling the participants
              </p>
            </div>
            <Badge variant={STATUS_VARIANT[conv.status] ?? "secondary"}>
              {conv.status}
            </Badge>
          </div>

          {messages.length === 0 ? (
            <p className="px-4 py-12 text-center text-sm text-muted-foreground">
              No messages in this conversation yet.
            </p>
          ) : (
            <ol className="divide-y divide-border/60">
              {messages.map((message) => {
                const isAgent = message.authorType === "agent";
                const isInternal = message.isInternal;
                return (
                  <li
                    key={message.id}
                    className={`flex gap-3 px-4 py-3.5 ${isAgent ? "justify-end" : "justify-start"} ${
                      isInternal
                        ? "bg-status-pending-soft/20"
                        : message.authorType === "system"
                          ? "bg-muted/20"
                          : ""
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                        isInternal
                          ? "bg-status-pending-soft text-status-pending"
                          : isAgent
                            ? "bg-primary/10 text-primary"
                            : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {isInternal ? (
                        <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        (message.authorName || "?").charAt(0).toUpperCase()
                      )}
                    </span>
                    <div className={"min-w-0 flex-1 " + (isAgent ? "max-w-[80%] break-words rounded-2xl px-3.5 py-2 text-sm rounded-br-sm bg-primary text-primary-foreground" : message.authorType === "customer" ? "max-w-[80%] break-words rounded-2xl px-3.5 py-2 text-sm rounded-bl-sm border border-border bg-card text-foreground" : "")}>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className={isAgent ? "text-xs font-semibold text-primary-foreground" : "text-xs font-semibold text-foreground"}>
                          {message.authorName}
                        </span>
                        <Badge
                          variant={
                            isInternal
                              ? "warning"
                              : isAgent
                                ? "outline"
                                : message.authorType === "customer"
                                  ? "secondary"
                                  : "ghost"
                          }
                          size="sm"
                        >
                          {isInternal
                            ? "Internal note"
                            : isAgent
                              ? "Agent"
                              : message.authorType === "customer"
                                ? "Customer"
                                : "System"}
                        </Badge>
                        <span
                          className="text-[11px] text-primary-foreground"
                          title={formatDateTime(message.createdAt)}
                        >
                          {formatRelative(message.createdAt)}
                        </span>
                      </div>

                      {message.replyTo && (
                        <div className="mt-2 rounded-lg border-l-2 border-primary/40 bg-muted/40 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                          <span className="inline-flex items-center gap-1 font-medium text-foreground/80">
                            <ArrowBendUpLeft
                              className="h-3 w-3"
                              aria-hidden="true"
                            />
                            Replying to {message.replyTo.authorName}
                          </span>
                          <p className="mt-0.5 line-clamp-2 break-words">
                            {message.replyTo.body}
                          </p>
                        </div>
                      )}

                      <p className={"mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed " + (isAgent ? "text-primary-foreground" : "text-foreground")}>
                        {message.body}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}

          <div className="border-t border-border/70 p-4">
            {canAddInternalNote ? (
              <MonitorInternalNoteComposer
                conversationId={conv.id}
                assigneeName={assignee?.name}
              />
            ) : (
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Your role can observe this conversation read-only but cannot
                add internal notes. Public chat replies are never available in
                monitor mode.
              </p>
            )}
          </div>
        </Card>

        <aside className="space-y-4">
          <Card className="p-4">
            <h2 className="flex items-center gap-2 font-display text-base font-normal text-foreground">
              <User className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              Conversation details
            </h2>
            <dl className="mt-3 space-y-2.5 text-xs">
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted-foreground">Status</dt>
                <dd className="text-right font-medium text-foreground">
                  {conv.status}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted-foreground">Priority</dt>
                <dd className="text-right font-medium text-foreground">
                  {PRIORITY_LABELS[conv.priority ?? "medium"] ??
                    conv.priority ??
                    "Medium"}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted-foreground">Assigned agent</dt>
                <dd className="text-right font-medium text-foreground">
                  {assignee?.name ?? "Unassigned"}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted-foreground">Subject</dt>
                <dd className="text-right font-medium text-foreground">
                  {conv.subject ?? "No subject"}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted-foreground">Started</dt>
                <dd className="text-right font-medium text-foreground">
                  {formatDateTime(conv.createdAt)}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted-foreground">Last message</dt>
                <dd className="text-right font-medium text-foreground">
                  {conv.lastMessageAt
                    ? formatRelative(conv.lastMessageAt)
                    : "No messages"}
                </dd>
              </div>
              {ticket?.number ? (
                <div className="flex items-start justify-between gap-3">
                  <dt className="text-muted-foreground">Linked ticket</dt>
                  <dd className="text-right font-mono text-[11px] text-foreground">
                    #{ticket.number}
                  </dd>
                </div>
              ) : null}
              {conv.offline && (
                <div className="flex items-start justify-between gap-3">
                  <dt className="text-muted-foreground">Offline message</dt>
                  <dd className="text-right font-medium text-foreground">Yes</dd>
                </div>
              )}
            </dl>
          </Card>

          <Card className="p-4">
            <h2 className="font-display text-base font-normal text-foreground">
              Visitor
            </h2>
            <dl className="mt-3 space-y-2.5 text-xs">
              <div>
                <dt className="text-muted-foreground">Name</dt>
                <dd className="mt-0.5 font-medium text-foreground">
                  {visitor?.name ?? "Unknown visitor"}
                </dd>
              </div>
              {visitor?.email && (
                <div>
                  <dt className="text-muted-foreground">Email</dt>
                  <dd className="mt-0.5 break-words font-medium text-foreground">
                    {visitor.email}
                  </dd>
                </div>
              )}
              {visitor?.phone && (
                <div>
                  <dt className="text-muted-foreground">Phone</dt>
                  <dd className="mt-0.5 font-medium text-foreground">
                    {visitor.phone}
                  </dd>
                </div>
              )}
              {visitor?.company && (
                <div>
                  <dt className="text-muted-foreground">Company</dt>
                  <dd className="mt-0.5 font-medium text-foreground">
                    {visitor.company}
                  </dd>
                </div>
              )}
              {(visitor?.city || visitor?.country) && (
                <div>
                  <dt className="text-muted-foreground">Location</dt>
                  <dd className="mt-0.5 font-medium text-foreground">
                    {[visitor.city, visitor.country]
                      .filter(Boolean)
                      .join(", ")}
                  </dd>
                </div>
              )}
              {visitor?.lastSeenAt && (
                <div>
                  <dt className="text-muted-foreground">Last seen</dt>
                  <dd className="mt-0.5 flex items-center gap-1 font-medium text-foreground">
                    <Clock className="h-3 w-3" aria-hidden="true" />
                    {formatRelative(visitor.lastSeenAt)}
                  </dd>
                </div>
              )}
            </dl>
          </Card>

          <div className="flex items-start gap-2 rounded-xl border border-dashed border-border px-4 py-3 text-[11px] leading-relaxed text-muted-foreground">
            <Eye className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              Silent observation mode. Public chat replies are disabled here;
              the only write available is a staff-only internal note for the
              handling agent. No typing indicators, presence heartbeats, read
              receipts or call signals are sent to the agent or visitor.
            </span>
          </div>
        </aside>
      </div>
    </div>
  );
}
