"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import {
  cn, formatRelative, formatDateTime, ticketNumber, STATUS_LABELS, PRIORITY_LABELS, TICKET_TYPE_LABELS, CHANNEL_LABELS,
} from "@/lib/utils";
import { StatusBadge, PriorityBadge, SlaBadge } from "@/components/ticket-row";
import { minutesUntil, formatCountdown } from "@/lib/services/sla";
import { api } from "@/lib/api-client";
import {
  Send, Lock, CheckCircle2, UserCircle2, Loader2, MessageSquare, Tag as TagIcon, Zap, Sparkles, RefreshCw,
  AlertTriangle, Star, Pencil, Clock, Users, X, Plus, Quote, PlayCircle, History, ArrowRightLeft, Paperclip, Trash2,
  ArrowUpRight, GitMerge, LifeBuoy,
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
    <div className="grid gap-6 lg:grid-cols-3">
      {/* Main conversation */}
      <div className="min-w-0 space-y-4 lg:col-span-2">
        <Card>
          <CardContent className="p-6">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={ticket.status} />
              <PriorityBadge priority={ticket.priority} />
              <SlaBadge status={slaState} />
              <span className="inline-flex items-center rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                {TICKET_TYPE_LABELS[ticket.type] ?? ticket.type}
              </span>
              <Badge variant="outline" className="capitalize">{CHANNEL_LABELS[ticket.channel] ?? ticket.channel}</Badge>
              {serviceName && <Badge variant="info" className="gap-1"><LifeBuoy className="h-3 w-3" /> {serviceName}</Badge>}
              {(ticket.reopenedCount ?? 0) > 0 && <Badge variant="warning">Reopened {ticket.reopenedCount}×</Badge>}
            </div>
            <h1 className="mt-3 text-2xl font-bold tracking-tight">{ticket.subject}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {ticketNumber(ticket.number)} · created {formatRelative(ticket.createdAt)} by {customer?.name ?? "agent"}
              {departmentName ? ` · ${departmentName}` : ""}
              {ticket.category ? ` · ${ticket.category}` : ""}
            </p>
            {linksEnabled && parentTicket && (
              <p className="mt-2 text-sm">
                <Link href={`/dashboard/tickets/${parentTicket.id}`} className="inline-flex items-center gap-1 text-primary hover:underline">
                  <ArrowUpRight className="h-3.5 w-3.5" /> Parent: {ticketNumber(parentTicket.number)} — {parentTicket.subject}
                </Link>
              </p>
            )}
          </CardContent>
        </Card>

        {linksEnabled && mergedInto && (
          <div className="rounded-lg border border-warning/20 bg-warning/10 px-4 py-3 text-sm text-warning" role="status">
            This ticket was merged into{" "}
            <Link href={`/dashboard/tickets/${mergedInto.id}`} className="font-medium underline">
              {ticketNumber(mergedInto.number)} — {mergedInto.subject}
            </Link>
            . Its history lives there.
          </div>
        )}

        <div className="space-y-3">
          {timeline.map((item) => {
            if (item.kind === "event") {
              const e = item.event;
              const cfg = EVENT_ICON[e.type] ?? EVENT_ICON.updated;
              const Icon = cfg.icon;
              return (
                <div key={e.id} className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
                  <Icon className={cn("h-3.5 w-3.5 shrink-0", cfg.className)} />
                  <span className="min-w-0 flex-1">
                    {e.actorName && <span className="font-medium text-muted-foreground">{e.actorName} </span>}
                    {e.message}
                  </span>
                  <span className="shrink-0" title={formatDateTime(e.createdAt)}>{formatRelative(e.createdAt)}</span>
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
                  "rounded-xl border p-4",
                  isInternal ? "border-warning/20 bg-warning/10" : isAgent ? "bg-card" : isSystem ? "bg-chart-5/10" : "bg-muted/40"
                )}
              >
                <div className="mb-2 flex items-center gap-2">
                  <div className={cn("flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold", isAgent ? "bg-primary/10 text-primary" : isSystem ? "bg-chart-5/15 text-chart-5" : "bg-muted text-muted-foreground")}>
                    {m.authorName.slice(0, 1).toUpperCase()}
                  </div>
                  <span className="text-sm font-medium">{m.authorName}</span>
                  {isInternal && (
                    <span className="inline-flex items-center gap-1 rounded bg-warning/25 px-1.5 py-0.5 text-[10px] font-semibold text-warning">
                      <Lock className="h-3 w-3" /> Internal note
                    </span>
                  )}
                  {!isAgent && !isSystem && !isInternal && (
                    <span className="rounded bg-muted/70 px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">Customer</span>
                  )}
                  <span className="ml-auto text-xs text-muted-foreground" title={formatDateTime(m.createdAt)}>{formatRelative(m.createdAt)}</span>
                </div>
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground/80">{m.body}</p>
              </div>
            );
          })}
        </div>

        {/* Composer */}
        <Card>
          <CardContent className="p-4">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <button onClick={() => setInternal(false)} className={cn("rounded-md px-3 py-1 text-xs font-medium", !internal ? "bg-primary text-white" : "bg-muted text-muted-foreground")}>
                <MessageSquare className="mr-1 inline h-3 w-3" /> Public reply
              </button>
              <button onClick={() => setInternal(true)} className={cn("rounded-md px-3 py-1 text-xs font-medium", internal ? "bg-warning text-white" : "bg-muted text-muted-foreground")}>
                <Lock className="mr-1 inline h-3 w-3" /> Internal note
              </button>
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 text-xs text-muted-foreground">
                  <Quote className="h-3.5 w-3.5" />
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
                </div>
                <div className="flex items-center gap-1 text-xs text-muted-foreground">
                  <PlayCircle className="h-3.5 w-3.5" />
                  <Select value="" onChange={(e) => applyMacro(e.target.value)} disabled={macroBusy} className="h-8 w-36 text-xs" aria-label="Apply macro">
                    <option value="">Apply macro…</option>
                    {macros.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </Select>
                </div>
              </div>
            </div>
            <Textarea
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              placeholder={internal ? "Add a note for your team (customer won't see this)…" : "Type your reply to the customer…"}
              rows={4}
              className={cn(internal && "bg-warning/10")}
            />
            {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
            <div className="mt-3 flex items-center justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => sendReply(true)} disabled={sending || !reply.trim()}>
                <CheckCircle2 className="h-4 w-4" /> Reply & resolve
              </Button>
              <Button size="sm" variant="brand" onClick={() => sendReply(false)} disabled={sending || !reply.trim()}>
                {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Phase 1c: attachments */}
        <AttachmentPanel ticketId={ticket.id} initial={attachments} canUpload={canUploadAttachments} />
      </div>

      {/* Sidebar */}
      <div className="space-y-4">
        <Card>
          <CardContent className="space-y-4 p-5">
            <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <History className="h-3.5 w-3.5" /> Properties {updating && <Loader2 className="h-3 w-3 animate-spin" />}
            </p>
            <div>
              <label className="text-xs font-medium text-muted-foreground">Status</label>
              <Select value={ticket.status} onChange={(e) => patch({ status: e.target.value })} disabled={updating} className="mt-1 h-9">
                {Object.entries(STATUS_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground">Priority</label>
              <Select value={ticket.priority} onChange={(e) => patch({ priority: e.target.value })} disabled={updating} className="mt-1 h-9">
                {Object.entries(PRIORITY_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-medium text-muted-foreground">Type</label>
                <Select value={ticket.type} onChange={(e) => patch({ type: e.target.value })} disabled={updating} className="mt-1 h-9">
                  {Object.entries(TICKET_TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </Select>
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Group</label>
                <Select value={ticket.groupId ?? ""} onChange={(e) => patch({ teamId: e.target.value || null })} disabled={updating} className="mt-1 h-9">
                  <option value="">No group</option>
                  {departmentGroups.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </Select>
              </div>
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground">Assignee</label>
              <Select value={ticket.assigneeId ?? ""} onChange={(e) => patch({ assigneeId: e.target.value || null })} disabled={updating} className="mt-1 h-9">
                <option value="">Unassigned</option>
                {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground">Category</label>
              <input
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                onBlur={() => { if ((ticket.category ?? "") !== category) patch({ category: category || null }); }}
                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                placeholder="e.g. Billing"
                className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              />
            </div>
            <div>
              <label className="flex items-center gap-1 text-xs font-medium text-muted-foreground"><TagIcon className="h-3 w-3" /> Tags</label>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {ticket.tags.map((t) => (
                  <button key={t} onClick={() => removeTag(t)} className="group inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground hover:bg-destructive/10 hover:text-destructive" title="Remove tag">
                    {t} <X className="h-3 w-3 opacity-50 group-hover:opacity-100" />
                  </button>
                ))}
              </div>
              <div className="mt-2 flex gap-1.5">
                <input
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTag(); } }}
                  placeholder="Add tag…"
                  className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-xs"
                />
                <button onClick={addTag} className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-input hover:bg-muted/40"><Plus className="h-3.5 w-3.5" /></button>
              </div>
            </div>

            {/* Phase 1b: custom field values */}
            {customFieldDefs.length > 0 && (
              <div>
                <label className="text-xs font-medium text-muted-foreground">Custom fields</label>
                <dl className="mt-1.5 space-y-1.5">
                  {customFieldDefs.map((f) => {
                    const raw = (ticket.customFields as Record<string, unknown> | null | undefined)?.[f.slug];
                    return (
                      <div key={f.slug} className="rounded-md bg-muted/40 px-2.5 py-1.5">
                        <dt className="text-[11px] text-muted-foreground">{f.name}</dt>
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
          <Card>
            <CardContent className="space-y-3 p-5">
              <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <ArrowRightLeft className="h-3.5 w-3.5" /> Transfer ticket
              </p>
              <p className="text-xs text-muted-foreground">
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
              <input
                value={transferReason}
                onChange={(e) => setTransferReason(e.target.value)}
                placeholder="Reason (optional)"
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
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
          <Card>
            <CardContent className="space-y-3 p-5">
              <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <GitMerge className="h-3.5 w-3.5" /> Related tickets
              </p>
              {parentTicket && (
                <div className="rounded-md bg-muted/40 px-3 py-2 text-sm">
                  <p className="text-[11px] text-muted-foreground">Parent</p>
                  <Link href={`/dashboard/tickets/${parentTicket.id}`} className="font-medium hover:underline">
                    {ticketNumber(parentTicket.number)} — {parentTicket.subject}
                  </Link>
                </div>
              )}
              {childTickets.length > 0 && (
                <div>
                  <p className="mb-1 text-[11px] text-muted-foreground">Children ({childTickets.length})</p>
                  <ul className="space-y-1">
                    {childTickets.map((c) => (
                      <li key={c.id}>
                        <Link href={`/dashboard/tickets/${c.id}`} className="block truncate rounded-md bg-muted/40 px-3 py-2 text-sm hover:bg-muted">
                          {ticketNumber(c.number)} — {c.subject}
                          <span className="ml-1 text-[11px] text-muted-foreground">({c.status})</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {canMerge && (
                <div className="space-y-2 border-t pt-3">
                  <p className="text-[11px] text-muted-foreground">
                    Merge a duplicate <strong>into</strong> this ticket. The duplicate is closed and its history moves here.
                  </p>
                  <input
                    value={mergeNumber}
                    onChange={(e) => setMergeNumber(e.target.value)}
                    inputMode="numeric"
                    placeholder="Duplicate ticket #"
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                  />
                  <input
                    value={mergeReason}
                    onChange={(e) => setMergeReason(e.target.value)}
                    placeholder="Reason (optional)"
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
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
        <Card>
          <CardContent className="space-y-3 p-5">
            <p className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-muted-foreground">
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
                    <span className={cn(frRemaining !== null && frRemaining < 0 && "text-destructive")}>{formatCountdown(frRemaining)}</span>
                  )}
                </span>
              </div>
              <p className="-mt-1 text-right text-[11px] text-muted-foreground">Due {formatDateTime(ticket.firstResponseDueAt)}</p>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Resolution</span>
                <span className="text-right font-medium">
                  {ticket.resolvedAt ? (
                    <span className={cn(ticket.dueAt && new Date(ticket.resolvedAt) > new Date(ticket.dueAt) ? "text-destructive" : "text-success")}>
                      resolved {formatRelative(ticket.resolvedAt)}
                    </span>
                  ) : (
                    <span className={cn(resRemaining !== null && resRemaining < 0 && "text-destructive")}>{formatCountdown(resRemaining)}</span>
                  )}
                </span>
              </div>
              <p className="-mt-1 text-right text-[11px] text-muted-foreground">Due {formatDateTime(ticket.dueAt)}</p>
              {ticket.status === "pending" && <p className="rounded-md bg-muted/40 px-2 py-1.5 text-[11px] text-muted-foreground">SLA clock is paused while the ticket is Pending.</p>}
            </div>
          </CardContent>
        </Card>

        {/* CSAT */}
        {ticket.satisfactionScore != null && (
          <Card className="border-warning/20 bg-warning/10">
            <CardContent className="p-5">
              <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-warning"><Star className="h-3.5 w-3.5" /> Customer satisfaction</p>
              <div className="mt-2 flex items-center gap-2">
                <div className="flex text-lg">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <span key={n} className={n <= (ticket.satisfactionScore ?? 0) ? "text-warning" : "text-warning/30"}>★</span>
                  ))}
                </div>
                <span className="font-semibold">{ticket.satisfactionScore}/5</span>
              </div>
              {ticket.csatComment && <p className="mt-2 text-sm italic text-muted-foreground">“{ticket.csatComment}”</p>}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardContent className="space-y-3 p-5">
            <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground"><UserCircle2 className="h-3.5 w-3.5" /> Requester</p>
            {customer ? (
              <div>
                <p className="font-medium">{customer.name}</p>
                {customer.email && <p className="truncate text-sm text-muted-foreground">{customer.email}</p>}
                {customer.phone && <p className="text-sm text-muted-foreground">{customer.phone}</p>}
                {customer.company && <p className="text-sm text-muted-foreground">{customer.company}</p>}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No customer linked.</p>
            )}
          </CardContent>
        </Card>

        {/* Followers */}
        <Card>
          <CardContent className="p-5">
            <p className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground"><Users className="h-3.5 w-3.5" /> Followers</p>
            <p className="mb-3 text-xs text-muted-foreground">Followers get notified about new replies and SLA breaches.</p>
            <div className="max-h-44 space-y-1 overflow-y-auto">
              {agents.filter((a) => a.id !== currentUser.id).map((a) => (
                <label key={a.id} className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-muted/40">
                  <input type="checkbox" checked={followerIds.has(a.id)} onChange={() => toggleFollower(a.id)} className="h-3.5 w-3.5 accent-primary" />
                  <span className="truncate">{a.name}</span>
                  {a.role !== "agent" && <span className="ml-auto text-[10px] uppercase text-muted-foreground">{a.role}</span>}
                </label>
              ))}
              {agents.filter((a) => a.id !== currentUser.id).length === 0 && <p className="text-xs text-muted-foreground">No other agents in this workspace yet.</p>}
            </div>
            {followers.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5 border-t pt-3">
                {followers.map((f) => (
                  <span key={f.id} className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">{f.name}</span>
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
    <Card>
      <CardContent className="space-y-3 p-5">
        <div className="flex items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <Paperclip className="h-3.5 w-3.5" /> Attachments ({items.length})
          </p>
          {canUpload && (
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-input bg-background px-2.5 py-1.5 text-xs font-medium hover:bg-muted/40">
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              Attach file
              <input ref={inputRef} type="file" multiple className="hidden" onChange={(e) => upload(e.target.files)} disabled={uploading} />
            </label>
          )}
        </div>
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        {items.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No files attached.{canUpload ? " Files are virus-scanned before anyone can download them." : ""}
          </p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {items.map((a) => {
              const badge = SCAN_BADGE[a.scanStatus] ?? SCAN_BADGE.pending;
              const downloadable = a.scanStatus === "clean";
              return (
                <li key={a.id} className="flex items-center gap-3 px-3 py-2">
                  <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    {downloadable ? (
                      <a href={`/api/attachments/${a.id}`} className="block truncate text-sm font-medium hover:underline">{a.fileName}</a>
                    ) : (
                      <span className="block truncate text-sm font-medium">{a.fileName}</span>
                    )}
                    <p className="text-[11px] text-muted-foreground">{formatBytes(a.sizeBytes)} · {formatRelative(new Date(a.createdAt))}</p>
                  </div>
                  <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", badge.className)}>{badge.label}</span>
                  {downloadable && <a href={`/api/attachments/${a.id}`} className="shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" title="Download"><CheckCircle2 className="h-4 w-4" /></a>}
                  {canUpload && (
                    <button onClick={() => remove(a.id)} className="shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" title="Remove">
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
