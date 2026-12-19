"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import {
  cn, formatRelative, formatDateTime, ticketNumber, STATUS_LABELS, PRIORITY_LABELS, TICKET_TYPE_LABELS, CHANNEL_LABELS,
} from "@/lib/utils";
import { StatusBadge, SlaBadge } from "@/components/ticket-row";
import { minutesUntil, formatCountdown } from "@/lib/services/sla";
import { api } from "@/lib/api-client";
import {
  Send, Lock, CheckCircle2, UserCircle2, Loader2, MessageSquare, Tag as TagIcon, Zap, Sparkles, RefreshCw,
  AlertTriangle, Star, Pencil, Clock, Users, X, Plus, PlayCircle, History, ArrowRightLeft, Paperclip, Trash2,
  ArrowUpRight, GitMerge, LifeBuoy, Download, Mail, Phone, Globe,
} from "lucide-react";
import type { Ticket, Message, TicketEvent, Customer, Macro, CannedReply } from "@/lib/db/schema";

export type AttachmentItem = {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  scanStatus: "pending" | "clean" | "infected" | "rejected" | "failed";
  uploaderId: string | null;
  createdAt: string | Date;
};

type Props = {
  ticket: Ticket;
  customer: Customer | null;
  messages: Message[];
  events: TicketEvent[];
  followers: { id: string; name: string }[];
  agents: { id: string; name: string; role: string }[];
  teams: { id: string; name: string; departmentId?: string | null }[];
  departments?: { id: string; name: string }[];
  departmentName?: string | null;
  macros: Macro[];
  cannedReplies: CannedReply[];
  liveSla: string;
  currentUser: { id: string; name: string };
  canTransfer?: boolean;
  /** Phase 1b: field definitions for rendering stored custom field values. */
  customFieldDefs?: { slug: string; name: string; fieldType: string; options: Array<{ value: string; label?: string } | string> }[];
  /** Phase 1c: attachments (feature-flagged; omitted when off). */
  attachments?: AttachmentItem[];
  canUploadAttachments?: boolean;
  /** Phase 1d: ticket links (merge / parent-child), feature-flagged. */
  linksEnabled?: boolean;
  canMerge?: boolean;
  parentTicket?: { id: string; number: number; subject: string; status: string } | null;
  mergedInto?: { id: string; number: number; subject: string; status: string } | null;
  childTickets?: Array<{ id: string; number: number; subject: string; status: string; priority: string }>;
  /** Phase 1g: catalogue service name, when the ticket was filed for a service. */
  serviceName?: string | null;
};

type TimelineItem =
  | { kind: "message"; at: Date; message: Message }
  | { kind: "event"; at: Date; event: TicketEvent };

const PRIORITY_DOT: Record<string, string> = {
  low: "bg-muted-foreground/45",
  medium: "bg-info",
  high: "bg-warning",
  urgent: "bg-destructive",
};

const CHANNEL_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  email: Mail,
  chat: MessageSquare,
  phone: Phone,
  web: Globe,
  portal: UserCircle2,
};

const EVENT_ICON: Record<string, { icon: any; className: string }> = {
  created: { icon: Sparkles, className: "text-muted-foreground/70" },
  updated: { icon: Pencil, className: "text-muted-foreground/70" },
  automation: { icon: Zap, className: "text-chart-5" },
  sla: { icon: AlertTriangle, className: "text-destructive" },
  csat: { icon: Star, className: "text-warning" },
  reopened: { icon: RefreshCw, className: "text-info" },
  customer_reply: { icon: MessageSquare, className: "text-info" },
  macro: { icon: PlayCircle, className: "text-success" },
  reply: { icon: Send, className: "text-muted-foreground/70" },
  note: { icon: Lock, className: "text-warning" },
};

function formatCustomFieldValue(
  f: { fieldType: string; options: Array<{ value: string; label?: string } | string> },
  raw: unknown
): string {
  if (raw === null || raw === undefined || raw === "") return "—";
  const labelOf = (o: { value: string; label?: string } | string) => (typeof o === "string" ? o : o.label ?? o.value);
  switch (f.fieldType) {
    case "checkbox":
      return raw ? "Yes" : "No";
    case "multiselect":
      return Array.isArray(raw) && raw.length
        ? raw.map((v) => labelOf(f.options.find((o) => (typeof o === "string" ? o : o.value) === v) ?? (v as string))).join(", ")
        : "—";
    case "select":
      return labelOf(f.options.find((o) => (typeof o === "string" ? o : o.value) === raw) ?? (raw as string));
    case "number":
      return typeof raw === "number" ? String(raw) : String(raw);
    default:
      return String(raw);
  }
}

export function TicketDetail({ ticket, customer, messages, events, followers, agents, teams, departments = [], departmentName, macros, cannedReplies, liveSla, currentUser, canTransfer = false, customFieldDefs = [], attachments = [], canUploadAttachments = false, linksEnabled = false, canMerge = false, parentTicket = null, mergedInto = null, childTickets = [], serviceName = null }: Props) {
  const router = useRouter();
  const [reply, setReply] = useState("");
  const [internal, setInternal] = useState(false);
  const [sending, setSending] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [tagInput, setTagInput] = useState("");
  const [category, setCategory] = useState(ticket.category ?? "");
  const [error, setError] = useState("");
  const [macroBusy, setMacroBusy] = useState(false);
  const [transferDept, setTransferDept] = useState("");
  const [transferGroup, setTransferGroup] = useState("");
  const [transferReason, setTransferReason] = useState("");
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferMsg, setTransferMsg] = useState("");
  const [mergeNumber, setMergeNumber] = useState("");
  const [mergeReason, setMergeReason] = useState("");
  const [mergeBusy, setMergeBusy] = useState(false);
  const [mergeMsg, setMergeMsg] = useState("");

  const departmentGroups = teams.filter((t) => !t.departmentId || t.departmentId === ticket.departmentId);
  const destinationGroups = teams.filter((t) => t.departmentId === transferDept);

  async function transfer() {
    if (!transferDept) { setTransferMsg("Choose a destination department."); return; }
    setTransferBusy(true);
    setTransferMsg("");
    setError("");
    try {
      await api(`/api/tickets/${ticket.id}/transfer`, {
        method: "POST",
        body: { toDepartmentId: transferDept, toGroupId: transferGroup || null, reason: transferReason || null },
      });
      setTransferDept("");
      setTransferGroup("");
      setTransferReason("");
      setTransferMsg("Ticket transferred.");
      router.refresh();
    } catch (e: any) {
      setTransferMsg(e.message ?? "Transfer failed");
    } finally {
      setTransferBusy(false);
    }
  }

  async function mergeDuplicate() {
    const num = Number(mergeNumber);
    if (!mergeNumber.trim() || !Number.isFinite(num) || num <= 0) {
      setMergeMsg("Enter the duplicate's ticket number.");
      return;
    }
    if (!confirm(`Merge ticket #${num} INTO #${ticket.number}? The duplicate will be closed and its history moved here. This cannot be undone.`)) return;
    setMergeBusy(true);
    setMergeMsg("");
    setError("");
    try {
      await api(`/api/tickets/${ticket.id}/merge`, {
        method: "POST",
        body: { duplicateNumber: num, reason: mergeReason || null },
      });
      setMergeNumber("");
      setMergeReason("");
      setMergeMsg("Tickets merged.");
      router.refresh();
    } catch (e: any) {
      setMergeMsg(e.message ?? "Merge failed");
    } finally {
      setMergeBusy(false);
    }
  }

  const slaState = ticket.status === "pending" ? "paused" : liveSla;
  const ChannelIcon = CHANNEL_ICON[ticket.channel] ?? Globe;
  const followerIds = useMemo(() => new Set(ticket.followers ?? []), [ticket.followers]);

  const timeline = useMemo<TimelineItem[]>(() => {
    const items: TimelineItem[] = [
      ...messages.map((m) => ({ kind: "message" as const, at: new Date(m.createdAt), message: m })),
      ...events.map((e) => ({ kind: "event" as const, at: new Date(e.createdAt), event: e })),
    ];
    return items.sort((a, b) => a.at.getTime() - b.at.getTime());
  }, [messages, events]);

  async function patch(changes: Record<string, unknown>) {
    setUpdating(true);
    setError("");
    try {
      await api(`/api/tickets/${ticket.id}`, { method: "PATCH", body: changes });
      router.refresh();
    } catch (e: any) {
      setError(e.message ?? "Update failed");
    } finally {
      setUpdating(false);
    }
  }

  async function sendReply(resolve = false) {
    if (!reply.trim()) return;
    setSending(true);
    setError("");
    try {
      await api(`/api/tickets/${ticket.id}`, { method: "POST", body: { body: reply, isInternal: internal, resolve } });
      setReply("");
      router.refresh();
    } catch (e: any) {
      setError(e.message ?? "Could not send");
    } finally {
      setSending(false);
    }
  }

  async function applyMacro(macroId: string) {
    if (!macroId) return;
    setMacroBusy(true);
    setError("");
    try {
      await api(`/api/tickets/${ticket.id}/macro`, { method: "POST", body: { macroId } });
      router.refresh();
    } catch (e: any) {
      setError(e.message ?? "Macro failed");
    } finally {
      setMacroBusy(false);
    }
  }

  function addTag() {
    const t = tagInput.trim().toLowerCase();
    if (!t || ticket.tags.includes(t)) { setTagInput(""); return; }
    patch({ tags: [...ticket.tags, t] });
    setTagInput("");
  }

  function removeTag(t: string) {
    patch({ tags: ticket.tags.filter((x) => x !== t) });
  }

  function toggleFollower(id: string) {
    const next = followerIds.has(id) ? (ticket.followers ?? []).filter((x) => x !== id) : [...(ticket.followers ?? []), id];
    patch({ followers: next });
  }

  const frRemaining = minutesUntil(ticket.firstResponseDueAt);
  const resRemaining = minutesUntil(ticket.dueAt);

  return (
    <div className="grid items-start gap-6 lg:grid-cols-3">
      {/* Main conversation */}
      <div className="min-w-0 space-y-4 lg:col-span-2">
        <Card className="overflow-hidden shadow-sm">
          <CardContent className="p-6 !pt-7 sm:p-7 sm:!pt-7">
            <div className="flex flex-wrap items-center gap-2.5">
              <StatusBadge status={ticket.status} />
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <span className={cn("h-1.5 w-1.5 rounded-full", PRIORITY_DOT[ticket.priority] ?? "bg-muted-foreground/45")} />
                {PRIORITY_LABELS[ticket.priority] ?? ticket.priority} priority
              </span>
              {(slaState === "breached" || slaState === "at_risk") && <SlaBadge status={slaState} />}
              {(ticket.reopenedCount ?? 0) > 0 && <Badge variant="warning">Reopened {ticket.reopenedCount}×</Badge>}
            </div>
            <h1 className="mt-5 text-2xl font-semibold leading-snug tracking-tight text-foreground">{ticket.subject}</h1>
            <div className="mt-3.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[13px] text-muted-foreground">
              <span className="rounded-md bg-muted/70 px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground/80">
                {ticketNumber(ticket.number)}
              </span>
              <span>Created {formatRelative(ticket.createdAt)} by {customer?.name ?? "agent"}</span>
              <span aria-hidden className="h-1 w-1 rounded-full bg-muted-foreground/40" />
              <span className="inline-flex items-center gap-1">
                <ChannelIcon className="h-3.5 w-3.5" />
                {CHANNEL_LABELS[ticket.channel] ?? ticket.channel}
              </span>
              <span aria-hidden className="h-1 w-1 rounded-full bg-muted-foreground/40" />
              <span>{TICKET_TYPE_LABELS[ticket.type] ?? ticket.type}</span>
              {departmentName && (
                <>
                  <span aria-hidden className="h-1 w-1 rounded-full bg-muted-foreground/40" />
                  <span>{departmentName}</span>
                </>
              )}
              {ticket.category && (
                <>
                  <span aria-hidden className="h-1 w-1 rounded-full bg-muted-foreground/40" />
                  <span>{ticket.category}</span>
                </>
              )}
              {serviceName && (
                <>
                  <span aria-hidden className="h-1 w-1 rounded-full bg-muted-foreground/40" />
                  <span className="inline-flex items-center gap-1"><LifeBuoy className="h-3.5 w-3.5" /> {serviceName}</span>
                </>
              )}
            </div>
            {linksEnabled && parentTicket && (
              <div className="mt-4 border-t border-border/60 pt-3">
                <Link href={`/dashboard/tickets/${parentTicket.id}`} className="inline-flex items-center gap-1.5 text-[13px] font-medium text-primary hover:underline">
                  <ArrowUpRight className="h-3.5 w-3.5" /> Parent: {ticketNumber(parentTicket.number)} — {parentTicket.subject}
                </Link>
              </div>
            )}
          </CardContent>
        </Card>

        {linksEnabled && mergedInto && (
          <div className="flex items-start gap-2.5 rounded-xl border border-warning/25 bg-warning/10 px-4 py-3 text-sm text-warning" role="status">
            <GitMerge className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              This ticket was merged into{" "}
              <Link href={`/dashboard/tickets/${mergedInto.id}`} className="font-semibold underline">
                {ticketNumber(mergedInto.number)} — {mergedInto.subject}
              </Link>
              . Its history lives there.
            </span>
          </div>
        )}

        <div className="relative space-y-3">
          {timeline.length === 0 && (
            <div className="rounded-xl border border-dashed border-border bg-muted/20 px-4 py-8 text-center text-sm text-muted-foreground">
              No activity yet — send the first reply below.
            </div>
          )}
          {timeline.map((item) => {
            if (item.kind === "event") {
              const e = item.event;
              const cfg = EVENT_ICON[e.type] ?? EVENT_ICON.updated;
              const Icon = cfg.icon;
              return (
                <div key={e.id} className="flex items-center gap-2.5 px-1 py-0.5 text-xs text-muted-foreground">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted/70">
                    <Icon className={cn("h-3 w-3", cfg.className)} />
                  </span>
                  <span className="min-w-0 flex-1">
                    {e.actorName && <span className="font-medium text-foreground/80">{e.actorName} </span>}
                    {e.message}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground/80" title={formatDateTime(e.createdAt)}>{formatRelative(e.createdAt)}</span>
                </div>
              );
            }
            const m = item.message;
            const isInternal = m.isInternal;
            const isAgent = m.authorType === "agent";
            const isSystem = m.authorType === "system";
            return (
              <div
                key={m.id}
                className={cn(
                  "rounded-xl border p-4 shadow-xs",
                  isInternal
                    ? "border-warning/25 bg-warning/[0.07]"
                    : isAgent
                      ? "border-border/70 bg-card"
                      : isSystem
                        ? "border-chart-5/20 bg-chart-5/[0.07]"
                        : "border-border/70 bg-muted/40"
                )}
              >
                <div className="mb-2.5 flex flex-wrap items-center gap-2">
                  <div className={cn(
                    "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
                    isInternal ? "bg-warning/20 text-warning" : isAgent ? "bg-primary/10 text-primary" : isSystem ? "bg-chart-5/15 text-chart-5" : "bg-muted text-muted-foreground"
                  )}>
                    {m.authorName.slice(0, 1).toUpperCase()}
                  </div>
                  <span className="text-sm font-medium">{m.authorName}</span>
                  {isInternal && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-warning/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-warning">
                      <Lock className="h-2.5 w-2.5" /> Internal note
                    </span>
                  )}
                  {!isAgent && !isSystem && (
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Customer</span>
                  )}
                  {isSystem && (
                    <span className="rounded-full bg-chart-5/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-chart-5">System</span>
                  )}
                  <span className="ml-auto text-xs tabular-nums text-muted-foreground" title={formatDateTime(m.createdAt)}>{formatRelative(m.createdAt)}</span>
                </div>
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground/85">{m.body}</p>
              </div>
            );
          })}
        </div>

        {/* Composer */}
        <Card className={cn("overflow-hidden shadow-sm transition-colors", internal && "border-warning/30")}>
          <div className={cn("flex flex-wrap items-center gap-2 border-b border-border/60 px-4 py-3", internal ? "bg-warning/[0.06]" : "bg-muted/30")}>
            <div className="flex items-center gap-0.5 rounded-lg bg-muted/80 p-0.5">
              <button
                type="button"
                onClick={() => setInternal(false)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-all",
                  !internal ? "bg-card text-primary shadow-xs" : "text-muted-foreground hover:text-foreground"
                )}
              >
                <MessageSquare className="h-3 w-3" /> Public reply
              </button>
              <button
                type="button"
                onClick={() => setInternal(true)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-all",
                  internal ? "bg-card text-warning shadow-xs" : "text-muted-foreground hover:text-foreground"
                )}
              >
                <Lock className="h-3 w-3" /> Internal note
              </button>
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <Select
                value=""
                onChange={(e) => {
                  const c = cannedReplies.find((x) => x.id === e.target.value);
                  if (c) setReply((r) => (r ? `${r}\n\n${c.body}` : c.body));
                }}
                className="h-8 w-40 text-xs"
                aria-label="Insert canned reply"
              >
                <option value="">Insert canned reply…</option>
                {cannedReplies.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
              </Select>
              <Select value="" onChange={(e) => applyMacro(e.target.value)} disabled={macroBusy} className="h-8 w-36 text-xs" aria-label="Apply macro">
                <option value="">Apply macro…</option>
                {macros.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Select>
            </div>
          </div>
          <CardContent className="p-0">
            <Textarea
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !sending && reply.trim()) {
                  e.preventDefault();
                  void sendReply(false);
                }
              }}
              placeholder={internal ? "Add a note for your team (customer won't see this)…" : "Type your reply to the customer…"}
              rows={5}
              className={cn(
                "min-h-[120px] resize-y rounded-none border-0 bg-transparent px-4 py-3.5 text-sm shadow-none focus-visible:ring-0",
                internal && "bg-warning/[0.03]"
              )}
            />
            {error && (
              <p className="mx-4 mb-2 rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">{error}</p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 px-4 py-3">
              <p className="hidden items-center gap-1.5 text-[11px] text-muted-foreground sm:inline-flex">
                {internal ? <Lock className="h-3 w-3 text-warning" /> : <Send className="h-3 w-3" />}
                {internal ? "Only agents can see internal notes" : "Sent to the customer"}
                <span className="ml-1 rounded border border-border bg-muted/60 px-1 py-px font-mono text-[10px]">Ctrl ↵</span>
              </p>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => sendReply(true)} disabled={sending || !reply.trim()}>
                  <CheckCircle2 className="h-4 w-4" /> Reply &amp; resolve
                </Button>
                <Button size="sm" variant="brand" onClick={() => sendReply(false)} disabled={sending || !reply.trim()}>
                  {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Phase 1c: attachments */}
        <AttachmentPanel ticketId={ticket.id} initial={attachments} canUpload={canUploadAttachments} />
      </div>

      {/* Sidebar */}
      <div className="min-w-0 space-y-4">
        <Card className="shadow-sm">
          <CardContent className="space-y-3.5 p-5 !pt-6 sm:p-6 sm:!pt-6">
            <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <History className="h-3.5 w-3.5" /> Properties {updating && <Loader2 className="h-3 w-3 animate-spin" />}
            </p>
            <div>
              <label htmlFor="ticket-status" className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Status</label>
              <Select id="ticket-status" value={ticket.status} onChange={(e) => patch({ status: e.target.value })} disabled={updating} className="mt-1 h-9">
                {Object.entries(STATUS_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </div>
            <div>
              <label htmlFor="ticket-priority" className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Priority</label>
              <Select id="ticket-priority" value={ticket.priority} onChange={(e) => patch({ priority: e.target.value })} disabled={updating} className="mt-1 h-9">
                {Object.entries(PRIORITY_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </div>
            <div>
              <label htmlFor="ticket-type" className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Type</label>
              <Select id="ticket-type" value={ticket.type} onChange={(e) => patch({ type: e.target.value })} disabled={updating} className="mt-1 h-9">
                {Object.entries(TICKET_TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </div>
            <div>
              <label htmlFor="ticket-group" className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Group</label>
              <Select id="ticket-group" value={ticket.groupId ?? ""} onChange={(e) => patch({ teamId: e.target.value || null })} disabled={updating} className="mt-1 h-9">
                <option value="">No group</option>
                {departmentGroups.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </Select>
            </div>
            <div>
              <label htmlFor="ticket-assignee" className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Assignee</label>
              <Select id="ticket-assignee" value={ticket.assigneeId ?? ""} onChange={(e) => patch({ assigneeId: e.target.value || null })} disabled={updating} className="mt-1 h-9">
                <option value="">Unassigned</option>
                {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
            </div>
            <div>
              <label htmlFor="ticket-category" className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Category</label>
              <Input
                id="ticket-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                onBlur={() => { if ((ticket.category ?? "") !== category) patch({ category: category || null }); }}
                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                placeholder="e.g. Billing"
                className="mt-1 h-9"
              />
            </div>
            <div>
              <label className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground"><TagIcon className="h-3 w-3" /> Tags</label>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {ticket.tags.length === 0 && <span className="text-xs text-muted-foreground/70">No tags</span>}
                {ticket.tags.map((t) => (
                  <button key={t} type="button" onClick={() => removeTag(t)} className="group inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive" title="Remove tag">
                    {t} <X className="h-3 w-3 opacity-50 group-hover:opacity-100" />
                  </button>
                ))}
              </div>
              <div className="mt-2 flex gap-1.5">
                <Input
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTag(); } }}
                  placeholder="Add tag…"
                  aria-label="Add tag"
                  className="h-8 flex-1 text-xs"
                />
                <button type="button" onClick={addTag} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-input bg-card text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground" aria-label="Add tag"><Plus className="h-3.5 w-3.5" /></button>
              </div>
            </div>

            {/* Phase 1b: custom field values */}
            {customFieldDefs.length > 0 && (
              <div>
                <label className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Custom fields</label>
                <dl className="mt-1.5 space-y-1.5">
                  {customFieldDefs.map((f) => {
                    const raw = (ticket.customFields as Record<string, unknown> | null | undefined)?.[f.slug];
                    return (
                      <div key={f.slug} className="rounded-lg border border-border/60 bg-muted/30 px-2.5 py-1.5">
                        <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">{f.name}</dt>
                        <dd className="break-words text-xs font-medium text-foreground">{formatCustomFieldValue(f, raw)}</dd>
                      </div>
                    );
                  })}
                </dl>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Department transfer */}
        {canTransfer && departments.length > 0 && (
          <Card className="shadow-sm">
            <CardContent className="space-y-3 p-5 !pt-6 sm:p-6 sm:!pt-6">
              <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <ArrowRightLeft className="h-3.5 w-3.5" /> Transfer ticket
              </p>
              <p className="rounded-lg bg-muted/40 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                Current department: <span className="font-medium text-foreground">{departmentName ?? "None"}</span>. Transfers are logged and clear the assignee.
              </p>
              <div>
                <label className="text-xs font-medium text-muted-foreground" htmlFor="transfer-dept">Destination department</label>
                <Select
                  id="transfer-dept"
                  value={transferDept}
                  onChange={(e) => { setTransferDept(e.target.value); setTransferGroup(""); }}
                  disabled={transferBusy}
                  className="mt-1 h-9"
                >
                  <option value="">Choose department…</option>
                  {departments.filter((d) => d.id !== ticket.departmentId).map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </Select>
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground" htmlFor="transfer-group">Group (optional)</label>
                <Select
                  id="transfer-group"
                  value={transferGroup}
                  onChange={(e) => setTransferGroup(e.target.value)}
                  disabled={transferBusy || !transferDept || destinationGroups.length === 0}
                  className="mt-1 h-9"
                >
                  <option value="">No group</option>
                  {destinationGroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </Select>
              </div>
              <Input
                value={transferReason}
                onChange={(e) => setTransferReason(e.target.value)}
                placeholder="Reason (optional)"
                className="h-9"
              />
              {transferMsg && <p className="text-xs text-muted-foreground">{transferMsg}</p>}
              <Button size="sm" variant="outline" onClick={transfer} disabled={transferBusy || !transferDept}>
                {transferBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowRightLeft className="h-3.5 w-3.5" />} Transfer
              </Button>
            </CardContent>
          </Card>
        )}

        {/* Phase 1d: related tickets + merge */}
        {linksEnabled && (parentTicket || childTickets.length > 0 || canMerge) && (
          <Card className="shadow-sm">
            <CardContent className="space-y-3 p-5 !pt-6 sm:p-6 sm:!pt-6">
              <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <GitMerge className="h-3.5 w-3.5" /> Related tickets
              </p>
              {parentTicket && (
                <div className="rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-sm">
                  <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Parent</p>
                  <Link href={`/dashboard/tickets/${parentTicket.id}`} className="font-medium hover:underline">
                    {ticketNumber(parentTicket.number)} — {parentTicket.subject}
                  </Link>
                </div>
              )}
              {childTickets.length > 0 && (
                <div>
                  <p className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Children ({childTickets.length})</p>
                  <ul className="space-y-1">
                    {childTickets.map((c) => (
                      <li key={c.id}>
                        <Link href={`/dashboard/tickets/${c.id}`} className="block truncate rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-sm transition-colors hover:border-input hover:bg-muted/60">
                          {ticketNumber(c.number)} — {c.subject}
                          <span className="ml-1 text-[11px] text-muted-foreground">({c.status})</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {canMerge && (
                <div className="space-y-2 border-t border-border/60 pt-3">
                  <p className="text-[11px] text-muted-foreground">
                    Merge a duplicate <strong>into</strong> this ticket. The duplicate is closed and its history moves here.
                  </p>
                  <Input
                    value={mergeNumber}
                    onChange={(e) => setMergeNumber(e.target.value)}
                    inputMode="numeric"
                    placeholder="Duplicate ticket #"
                    className="h-9"
                  />
                  <Input
                    value={mergeReason}
                    onChange={(e) => setMergeReason(e.target.value)}
                    placeholder="Reason (optional)"
                    className="h-9"
                  />
                  {mergeMsg && <p className="text-xs text-muted-foreground">{mergeMsg}</p>}
                  <Button size="sm" variant="outline" onClick={mergeDuplicate} disabled={mergeBusy || !mergeNumber.trim()}>
                    {mergeBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <GitMerge className="h-3.5 w-3.5" />} Merge duplicate
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* SLA */}
        <Card className="shadow-sm">
          <CardContent className="space-y-3 p-5 !pt-6 sm:p-6 sm:!pt-6">
            <p className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <span className="flex items-center gap-2"><Clock className="h-3.5 w-3.5" /> SLA</span>
              <SlaBadge status={slaState} />
            </p>
            <div className="space-y-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">First response</span>
                <span className="text-right font-medium">
                  {ticket.firstResponseAt ? (
                    <span className="text-success">{formatRelative(ticket.firstResponseAt)}</span>
                  ) : (
                    <span className={cn("tabular-nums", frRemaining !== null && frRemaining < 0 && "text-destructive")}>{formatCountdown(frRemaining)}</span>
                  )}
                </span>
              </div>
              <p className="-mt-1 text-right text-[11px] text-muted-foreground">Due {formatDateTime(ticket.firstResponseDueAt)}</p>
              <div className="flex items-center justify-between gap-2 border-t border-border/40 pt-2">
                <span className="text-muted-foreground">Resolution</span>
                <span className="text-right font-medium">
                  {ticket.resolvedAt ? (
                    <span className={cn(ticket.dueAt && new Date(ticket.resolvedAt) > new Date(ticket.dueAt) ? "text-destructive" : "text-success")}>
                      resolved {formatRelative(ticket.resolvedAt)}
                    </span>
                  ) : (
                    <span className={cn("tabular-nums", resRemaining !== null && resRemaining < 0 && "text-destructive")}>{formatCountdown(resRemaining)}</span>
                  )}
                </span>
              </div>
              <p className="-mt-1 text-right text-[11px] text-muted-foreground">Due {formatDateTime(ticket.dueAt)}</p>
              {ticket.status === "pending" && <p className="rounded-lg bg-muted/50 px-2.5 py-2 text-[11px] leading-relaxed text-muted-foreground">SLA clock is paused while the ticket is Pending.</p>}
            </div>
          </CardContent>
        </Card>

        {/* CSAT */}
        {ticket.satisfactionScore != null && (
          <Card className="border-warning/25 bg-warning/[0.06] shadow-sm">
            <CardContent className="p-5 !pt-6 sm:p-6 sm:!pt-6">
              <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-warning"><Star className="h-3.5 w-3.5" /> Customer satisfaction</p>
              <div className="mt-2.5 flex items-center gap-2">
                <div className="flex text-lg leading-none">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <span key={n} className={n <= (ticket.satisfactionScore ?? 0) ? "text-warning" : "text-warning/25"}>★</span>
                  ))}
                </div>
                <span className="text-sm font-semibold tabular-nums">{ticket.satisfactionScore}/5</span>
              </div>
              {ticket.csatComment && <p className="mt-2.5 text-sm italic leading-relaxed text-muted-foreground">“{ticket.csatComment}”</p>}
            </CardContent>
          </Card>
        )}

        <Card className="shadow-sm">
          <CardContent className="space-y-3 p-5 !pt-6 sm:p-6 sm:!pt-6">
            <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"><UserCircle2 className="h-3.5 w-3.5" /> Requester</p>
            {customer ? (
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
                  {customer.name.slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0 space-y-0.5">
                  <p className="truncate text-sm font-medium">{customer.name}</p>
                  {customer.email && <p className="truncate text-xs text-muted-foreground">{customer.email}</p>}
                  {customer.phone && <p className="truncate text-xs text-muted-foreground">{customer.phone}</p>}
                  {customer.company && <p className="truncate text-xs text-muted-foreground">{customer.company}</p>}
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No customer linked.</p>
            )}
          </CardContent>
        </Card>

        {/* Followers */}
        <Card className="shadow-sm">
          <CardContent className="space-y-3 p-5 !pt-6 sm:p-6 sm:!pt-6">
            <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"><Users className="h-3.5 w-3.5" /> Followers</p>
            <p className="text-xs leading-relaxed text-muted-foreground">Followers get notified about new replies and SLA breaches.</p>
            <div className="space-y-0.5">
              {agents.filter((a) => a.id !== currentUser.id).map((a) => (
                <label key={a.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm transition-colors hover:bg-muted/50">
                  <input type="checkbox" checked={followerIds.has(a.id)} onChange={() => toggleFollower(a.id)} className="h-3.5 w-3.5 accent-primary" />
                  <span className="truncate">{a.name}</span>
                  {a.role !== "agent" && <span className="ml-auto text-[10px] uppercase tracking-wide text-muted-foreground">{a.role}</span>}
                </label>
              ))}
              {agents.filter((a) => a.id !== currentUser.id).length === 0 && <p className="text-xs text-muted-foreground">No other agents in this workspace yet.</p>}
            </div>
            {followers.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5 border-t border-border/60 pt-3">
                {followers.map((f) => (
                  <span key={f.id} className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">{f.name}</span>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Phase 1c: attachments                                                      */
/* -------------------------------------------------------------------------- */

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const SCAN_BADGE: Record<string, { label: string; className: string }> = {
  pending: { label: "Scanning", className: "bg-warning/15 text-warning" },
  clean: { label: "Clean", className: "bg-success/15 text-success" },
  infected: { label: "Blocked", className: "bg-destructive/10 text-destructive" },
  rejected: { label: "Rejected", className: "bg-destructive/10 text-destructive" },
  failed: { label: "Scan failed", className: "bg-muted text-foreground/80" },
};

function AttachmentPanel({ ticketId, initial, canUpload }: { ticketId: string; initial: AttachmentItem[]; canUpload: boolean }) {
  const router = useRouter();
  const [items, setItems] = useState<AttachmentItem[]>(initial);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  async function upload(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploading(true);
    setError("");
    try {
      for (const file of Array.from(files)) {
        const fd = new FormData();
        fd.append("file", file);
        const res = await fetch(`/api/tickets/${ticketId}/attachments`, { method: "POST", body: fd });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          setError(data?.error ?? "Upload failed");
        } else if (data?.attachment) {
          setItems((prev) => [data.attachment, ...prev]);
        }
      }
      if (inputRef.current) inputRef.current.value = "";
      router.refresh();
    } finally {
      setUploading(false);
    }
  }

  async function remove(id: string) {
    if (!confirm("Remove this attachment? The record is kept for audit.")) return;
    try {
      await api(`/api/attachments/${id}`, { method: "DELETE" });
      setItems((prev) => prev.filter((a) => a.id !== id));
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Delete failed");
    }
  }

  return (
    <Card className="shadow-sm">
      <CardContent className="space-y-3 p-5 !pt-6 sm:p-6 sm:!pt-6">
        <div className="flex items-center justify-between gap-3 border-b border-border/60 pb-3">
          <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            <Paperclip className="h-3.5 w-3.5" /> Attachments ({items.length})
          </p>
          {canUpload && (
            <label className={cn(
              "inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-input bg-card px-2.5 py-1.5 text-xs font-medium text-foreground shadow-xs transition-colors hover:bg-accent/60",
              uploading && "pointer-events-none opacity-60"
            )}>
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              Attach file
              <input ref={inputRef} type="file" multiple className="hidden" onChange={(e) => upload(e.target.files)} disabled={uploading} />
            </label>
          )}
        </div>
        {error && <p className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">{error}</p>}
        {items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-muted/20 px-4 py-6 text-center">
            <Paperclip className="mx-auto mb-2 h-5 w-5 text-muted-foreground/60" />
            <p className="text-xs text-muted-foreground">
              No files attached.{canUpload ? " Files are virus-scanned before anyone can download them." : ""}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70">
            {items.map((a) => {
              const badge = SCAN_BADGE[a.scanStatus] ?? SCAN_BADGE.pending;
              const downloadable = a.scanStatus === "clean";
              return (
                <li key={a.id} className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-muted/30">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted/70 text-muted-foreground">
                    <Paperclip className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    {downloadable ? (
                      <a href={`/api/attachments/${a.id}`} className="block truncate text-sm font-medium hover:underline">{a.fileName}</a>
                    ) : (
                      <span className="block truncate text-sm font-medium">{a.fileName}</span>
                    )}
                    <p className="text-[11px] text-muted-foreground">{formatBytes(a.sizeBytes)} · {formatRelative(new Date(a.createdAt))}</p>
                  </div>
                  <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", badge.className)}>{badge.label}</span>
                  {downloadable && (
                    <a href={`/api/attachments/${a.id}`} className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground" title="Download" aria-label={`Download ${a.fileName}`}>
                      <Download className="h-4 w-4" />
                    </a>
                  )}
                  {canUpload && (
                    <button type="button" onClick={() => remove(a.id)} className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive" title="Remove" aria-label={`Remove ${a.fileName}`}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
