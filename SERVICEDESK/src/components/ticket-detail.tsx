"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { CannedShortcutMenu } from "@/components/canned-shortcut-menu";
import {
  applyCannedReply,
  autoExpandShortcut,
  filterCannedReplies,
  findSlashCommand,
  renderMessageTemplate,
  type CannedShortcutItem,
} from "@/lib/canned-shortcuts";
import {
  cn,
  formatRelative,
  formatDateTime,
  ticketNumber,
  PRIORITY_LABELS,
  TICKET_TYPE_LABELS,
  CHANNEL_LABELS,
} from "@/lib/utils";
import { StatusBadge, SlaBadge } from "@/components/ticket-row";
import {
  findStatus,
  statusLabelOf,
  statusStageOf,
  statusVariantForStage,
  useStatusCatalogue,
} from "@/components/status-catalogue";
import { ChatTranscriptCard } from "@/components/chat-transcript-card";
import { isChatTranscriptBody } from "@/lib/chat-transcript";
import { minutesUntil, formatCountdown } from "@/lib/services/sla";
import { api } from "@/lib/api-client";
import {
  Send,
  Lock,
  CheckCircle2,
  UserCircle2,
  Loader2,
  MessageSquare,
  Tag as TagIcon,
  Zap,
  FileText,
  PenLine,
  RefreshCw,
  AlertTriangle,
  Star,
  Pencil,
  Clock,
  Users,
  X,
  Plus,
  PlayCircle,
  History,
  ArrowRightLeft,
  Paperclip,
  Trash2,
  ArrowUpRight,
  GitMerge,
  LifeBuoy,
  Download,
  Mail,
  Phone,
  Globe,
  Workflow,
  ClipboardCheck,
  BookOpen,
  Check,
  Scissors,
  Eye,
  Facebook,
  Instagram,
  Twitter,
} from "lucide-react";
import type {
  Ticket,
  Message,
  TicketEvent,
  Customer,
  Macro,
  CannedReply,
} from "@/lib/db/schema";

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
  /** field definitions for rendering stored custom field values. */
  customFieldDefs?: {
    slug: string;
    name: string;
    fieldType: string;
    options: Array<{ value: string; label?: string } | string>;
  }[];
  /** attachments (feature-flagged; omitted when off). */
  attachments?: AttachmentItem[];
  canUploadAttachments?: boolean;
  /** ticket links (merge / parent-child), feature-flagged. */
  linksEnabled?: boolean;
  canMerge?: boolean;
  parentTicket?: {
    id: string;
    number: number;
    subject: string;
    status: string;
  } | null;
  mergedInto?: {
    id: string;
    number: number;
    subject: string;
    status: string;
  } | null;
  childTickets?: Array<{
    id: string;
    number: number;
    subject: string;
    status: string;
    priority: string;
  }>;
  /** catalogue service name, when the ticket was filed for a service. */
  serviceName?: string | null;
  /** Reply suggestions are enabled for this workspace and the agent may use them. */
  aiEnabled?: boolean;
  /** Agent may split a message out into a new linked ticket. */
  canSplit?: boolean;
};

type AiSource = { id: string; title: string; slug: string; excerpt: string };
type AiTone = "friendly" | "concise" | "formal";

type TimelineItem =
  | { kind: "message"; at: Date; message: Message }
  | { kind: "event"; at: Date; event: TicketEvent };

const PRIORITY_DOT: Record<string, string> = {
  low: "bg-muted-foreground/45",
  medium: "bg-info",
  high: "bg-warning",
  urgent: "bg-destructive",
};

const CHANNEL_ICON: Record<
  string,
  React.ComponentType<{ className?: string }>
> = {
  email: Mail,
  chat: MessageSquare,
  phone: Phone,
  whatsapp: MessageSquare,
  web: Globe,
  portal: UserCircle2,
  facebook: Facebook,
  instagram: Instagram,
  x: Twitter,
};

const EVENT_ICON: Record<string, { icon: any; className: string }> = {
  created: { icon: FileText, className: "text-muted-foreground/70" },
  updated: { icon: Pencil, className: "text-muted-foreground/70" },
  automation: { icon: Zap, className: "text-chart-5" },
  sla: { icon: AlertTriangle, className: "text-destructive" },
  csat: { icon: Star, className: "text-warning" },
  reopened: { icon: RefreshCw, className: "text-info" },
  customer_reply: { icon: MessageSquare, className: "text-info" },
  macro: { icon: PlayCircle, className: "text-success" },
  reply: { icon: Send, className: "text-muted-foreground/70" },
  note: { icon: Lock, className: "text-warning" },
  workflow: { icon: Workflow, className: "text-chart-5" },
  approval: { icon: ClipboardCheck, className: "text-warning" },
  task: { icon: ClipboardCheck, className: "text-success" },
  time: { icon: Clock, className: "text-info" },
};

function formatCustomFieldValue(
  f: {
    fieldType: string;
    options: Array<{ value: string; label?: string } | string>;
  },
  raw: unknown,
): string {
  if (raw === null || raw === undefined || raw === "") return " -";
  const labelOf = (o: { value: string; label?: string } | string) =>
    typeof o === "string" ? o : (o.label ?? o.value);
  switch (f.fieldType) {
    case "checkbox":
      return raw ? "Yes" : "No";
    case "multiselect":
      return Array.isArray(raw) && raw.length
        ? raw
            .map((v) =>
              labelOf(
                f.options.find(
                  (o) => (typeof o === "string" ? o : o.value) === v,
                ) ?? (v as string),
              ),
            )
            .join(",")
        : " -";
    case "select":
      return labelOf(
        f.options.find((o) => (typeof o === "string" ? o : o.value) === raw) ??
          (raw as string),
      );
    case "number":
      return typeof raw === "number" ? String(raw) : String(raw);
    default:
      return String(raw);
  }
}

export function TicketDetail({
  ticket,
  customer,
  messages,
  events,
  followers,
  agents,
  teams,
  departments = [],
  departmentName,
  macros,
  cannedReplies,
  liveSla,
  currentUser,
  canTransfer = false,
  customFieldDefs = [],
  attachments = [],
  canUploadAttachments = false,
  linksEnabled = false,
  canMerge = false,
  parentTicket = null,
  mergedInto = null,
  childTickets = [],
  serviceName = null,
  aiEnabled = false,
  canSplit = false,
}: Props) {
  const router = useRouter();
  const statuses = useStatusCatalogue();
  const activeStatuses = useMemo(
    () =>
      statuses.filter((s) => s.isActive !== false || s.key === ticket.status),
    [statuses, ticket.status],
  );
  const statusStage = statusStageOf(statuses, ticket.status);
  const [reply, setReply] = useState("");
  const [replyCaret, setReplyCaret] = useState(0);
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const replyInputRef = useRef<HTMLTextAreaElement>(null);
  const [peers, setPeers] = useState<
    Array<{ userId: string; name: string; replying: boolean }>
  >([]);
  const replyingRef = useRef(false);
  const [splitMessageId, setSplitMessageId] = useState<string | null>(null);
  const [splitSubject, setSplitSubject] = useState("");
  const [splitBusy, setSplitBusy] = useState<string | null>(null);
  const [splitNotice, setSplitNotice] = useState("");
  const [aiOpen, setAiOpen] = useState(false);
  const [aiTone, setAiTone] = useState<AiTone>("friendly");
  const [aiInstruction, setAiInstruction] = useState("");
  const [aiBusy, setAiBusy] = useState<"reply" | "summary" | null>(null);
  const [aiError, setAiError] = useState("");
  const [aiDraft, setAiDraft] = useState<{
    draft: string;
    sources: AiSource[];
    provider: string;
    mode: string;
  } | null>(null);
  const [aiSummary, setAiSummary] = useState<{
    summary: string;
    nextAction: string;
    risk: string;
    sources: AiSource[];
    provider: string;
    mode: string;
  } | null>(null);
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

  const departmentGroups = teams.filter(
    (t) => !t.departmentId || t.departmentId === ticket.departmentId,
  );
  const destinationGroups = teams.filter(
    (t) => t.departmentId === transferDept,
  );

  async function transfer() {
    if (!transferDept) {
      setTransferMsg("Choose a destination department.");
      return;
    }
    setTransferBusy(true);
    setTransferMsg("");
    setError("");
    try {
      await api(`/api/tickets/${ticket.id}/transfer`, {
        method: "POST",
        body: {
          toDepartmentId: transferDept,
          toGroupId: transferGroup || null,
          reason: transferReason || null,
        },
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
    if (
      !confirm(
        `Merge ticket #${num} INTO #${ticket.number}? The duplicate will be closed and its history moved here. This cannot be undone.`,
      )
    )
      return;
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

  useEffect(() => {
    replyingRef.current = reply.trim().length > 0;
  }, [reply]);

  // Agent collision detection: heartbeat viewing/typing presence for this ticket.
  useEffect(() => {
    let cancelled = false;
    async function beat() {
      if (document.hidden) return;
      try {
        const res = await api<{
          peers: Array<{ userId: string; name: string; replying: boolean }>;
        }>(`/api/tickets/${ticket.id}/presence`, {
          method: "POST",
          body: { replying: replyingRef.current },
        });
        if (!cancelled) setPeers(res.peers ?? []);
      } catch {
        /* presence is best-effort */
      }
    }
    void beat();
    const timer = window.setInterval(beat, 15000);
    const onVisible = () => {
      if (!document.hidden) void beat();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      void api(`/api/tickets/${ticket.id}/presence`, {
        method: "POST",
        body: { leave: true },
      }).catch(() => {});
    };
  }, [ticket.id]);

  const slaState = statusStage === "pending" ? "paused" : liveSla;
  const ChannelIcon = CHANNEL_ICON[ticket.channel] ?? Globe;
  const followerIds = useMemo(
    () => new Set(ticket.followers ?? []),
    [ticket.followers],
  );

  const timeline = useMemo<TimelineItem[]>(() => {
    const items: TimelineItem[] = [
      ...messages.map((m) => ({
        kind: "message" as const,
        at: new Date(m.createdAt),
        message: m,
      })),
      ...events.map((e) => ({
        kind: "event" as const,
        at: new Date(e.createdAt),
        event: e,
      })),
    ];
    return items.sort((a, b) => a.at.getTime() - b.at.getTime());
  }, [messages, events]);

  async function patch(changes: Record<string, unknown>) {
    setUpdating(true);
    setError("");
    try {
      await api(`/api/tickets/${ticket.id}`, {
        method: "PATCH",
        body: changes,
      });
      router.refresh();
    } catch (e: any) {
      setError(e.message ?? "Update failed");
    } finally {
      setUpdating(false);
    }
  }

  async function generateReplyDraft() {
    setAiBusy("reply");
    setAiError("");
    try {
      const res = await api(`/api/ai/ticket/${ticket.id}/reply`, {
        method: "POST",
        body: { tone: aiTone, instruction: aiInstruction.trim() || undefined },
      });
      setAiDraft({
        draft: res.draft ?? "",
        sources: res.sources ?? [],
        provider: res.provider ?? "",
        mode: res.mode ?? "",
      });
      setAiSummary(null);
    } catch (e: any) {
      setAiError(e?.message ?? "Could not generate a draft");
    } finally {
      setAiBusy(null);
    }
  }

  async function generateSummary() {
    setAiBusy("summary");
    setAiError("");
    try {
      const res = await api(`/api/ai/ticket/${ticket.id}/summary`, {
        method: "POST",
        body: {},
      });
      setAiSummary({
        summary: res.summary ?? "",
        nextAction: res.nextAction ?? "",
        risk: res.risk ?? "",
        sources: res.sources ?? [],
        provider: res.provider ?? "",
        mode: res.mode ?? "",
      });
      setAiDraft(null);
    } catch (e: any) {
      setAiError(e?.message ?? "Could not summarise the ticket");
    } finally {
      setAiBusy(null);
    }
  }

  async function sendReply(resolve = false) {
    if (!reply.trim()) return;
    setSending(true);
    setError("");
    try {
      await api(`/api/tickets/${ticket.id}`, {
        method: "POST",
        body: { body: reply, isInternal: internal, resolve },
      });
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
      await api(`/api/tickets/${ticket.id}/macro`, {
        method: "POST",
        body: { macroId },
      });
      router.refresh();
    } catch (e: any) {
      setError(e.message ?? "Macro failed");
    } finally {
      setMacroBusy(false);
    }
  }

  function addTag() {
    const t = tagInput.trim().toLowerCase();
    if (!t || ticket.tags.includes(t)) {
      setTagInput("");
      return;
    }
    patch({ tags: [...ticket.tags, t] });
    setTagInput("");
  }

  function removeTag(t: string) {
    patch({ tags: ticket.tags.filter((x) => x !== t) });
  }

  function toggleFollower(id: string) {
    const next = followerIds.has(id)
      ? (ticket.followers ?? []).filter((x) => x !== id)
      : [...(ticket.followers ?? []), id];
    patch({ followers: next });
  }

  async function splitMessage(messageId: string) {
    setSplitBusy(messageId);
    setSplitNotice("");
    setError("");
    try {
      const res = await api<{ ticket: { id: string; number: number } }>(
        `/api/tickets/${ticket.id}/split`,
        {
          method: "POST",
          body: { messageId, subject: splitSubject.trim() || undefined },
        },
      );
      setSplitMessageId(null);
      setSplitSubject("");
      setSplitNotice(`Created ticket #${res.ticket.number} from this message.`);
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Could not split the message");
    } finally {
      setSplitBusy(null);
    }
  }

  const frRemaining = minutesUntil(ticket.firstResponseDueAt);
  const resRemaining = minutesUntil(ticket.dueAt);

  // Resolve placeholders like {{customer.name}} once per render so slash
  // shortcuts, the suggestion menu and the "Insert canned reply" dropdown all
  // insert ready-to-send copy.
  const templateContext = {
    "customer.name": customer?.name?.trim() || "there",
    "customer.email": customer?.email ?? "",
    "customer.phone": customer?.phone ?? "",
    "customer.company": customer?.company ?? "",
    "agent.name": currentUser.name,
    "user.name": currentUser.name,
    "ticket.number": ticketNumber(ticket.number),
    "ticket.subject": ticket.subject,
    "ticket.status": statusLabelOf(statuses, ticket.status),
    "ticket.priority": PRIORITY_LABELS[ticket.priority] ?? ticket.priority,
  };
  const cannedReplyItems: CannedShortcutItem[] = cannedReplies.map((c) => ({
    id: c.id,
    title: c.title,
    shortcut: c.shortcut,
    body: renderMessageTemplate(c.body, templateContext),
  }));

  // `/` canned-reply shortcuts in the composer.
  const slashToken = slashDismissed
    ? null
    : findSlashCommand(reply, replyCaret);
  const slashMatches = slashToken
    ? filterCannedReplies(cannedReplyItems, slashToken.query)
    : [];
  const slashActive =
    slashMatches.length > 0 ? Math.min(slashIndex, slashMatches.length - 1) : 0;

  function focusReplyAt(caret: number) {
    requestAnimationFrame(() => {
      const el = replyInputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(caret, caret);
      setReplyCaret(caret);
    });
  }

  function pickCanned(item: CannedShortcutItem) {
    if (!slashToken) return;
    const next = applyCannedReply(reply, slashToken, item.body);
    setReply(next.value);
    setReplyCaret(next.caret);
    setSlashDismissed(false);
    setSlashIndex(0);
    focusReplyAt(next.caret);
  }

  function handleReplyChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    const next = e.target.value;
    const caret = e.target.selectionStart ?? next.length;
    setSlashDismissed(false);
    setSlashIndex(0);
    const expanded = autoExpandShortcut(cannedReplyItems, next, caret);
    if (expanded) {
      setReply(expanded.value);
      setReplyCaret(expanded.caret);
      focusReplyAt(expanded.caret);
      return;
    }
    setReply(next);
    setReplyCaret(caret);
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-3">
      {/* Main conversation */}
      <div className="min-w-0 space-y-4 lg:col-span-2">
        <Card className="overflow-hidden">
          <CardContent className="p-6 !pt-7 sm:p-7 sm:!pt-7">
            <div className="flex flex-wrap items-center gap-2.5">
              <StatusBadge status={ticket.status} />
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <span
                  className={cn(
                    "h-1.5 w-1.5 rounded-full",
                    PRIORITY_DOT[ticket.priority] ?? "bg-muted-foreground/45",
                  )}
                />
                {PRIORITY_LABELS[ticket.priority] ?? ticket.priority} priority
              </span>
              {(slaState === "breached" || slaState === "at_risk") && (
                <SlaBadge status={slaState} />
              )}
              {(ticket.reopenedCount ?? 0) > 0 && (
                <Badge variant="warning">
                  Reopened {ticket.reopenedCount}×
                </Badge>
              )}
            </div>
            <h1 className="mt-5 text-2xl font-semibold leading-snug tracking-tight text-foreground">
              {ticket.subject}
            </h1>
            <div className="mt-3.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[13px] text-muted-foreground">
              <span className="rounded-md bg-muted/70 px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground/80">
                {ticketNumber(ticket.number)}
              </span>
              <span suppressHydrationWarning>
                Created {formatRelative(ticket.createdAt)} by{" "}
                {customer?.name ?? "agent"}
              </span>
              <span
                aria-hidden
                className="h-1 w-1 rounded-full bg-muted-foreground/40"
              />
              <span className="inline-flex items-center gap-1">
                <ChannelIcon className="h-3.5 w-3.5" />
                {CHANNEL_LABELS[ticket.channel] ?? ticket.channel}
              </span>
              <span
                aria-hidden
                className="h-1 w-1 rounded-full bg-muted-foreground/40"
              />
              <span>{TICKET_TYPE_LABELS[ticket.type] ?? ticket.type}</span>
              {departmentName && (
                <>
                  <span
                    aria-hidden
                    className="h-1 w-1 rounded-full bg-muted-foreground/40"
                  />
                  <span>{departmentName}</span>
                </>
              )}
              {ticket.category && (
                <>
                  <span
                    aria-hidden
                    className="h-1 w-1 rounded-full bg-muted-foreground/40"
                  />
                  <span>{ticket.category}</span>
                </>
              )}
              {serviceName && (
                <>
                  <span
                    aria-hidden
                    className="h-1 w-1 rounded-full bg-muted-foreground/40"
                  />
                  <span className="inline-flex items-center gap-1">
                    <LifeBuoy className="h-3.5 w-3.5" /> {serviceName}
                  </span>
                </>
              )}
            </div>
            {linksEnabled && parentTicket && (
              <div className="mt-4 border-t border-border/60 pt-3">
                <Link
                  href={`/dashboard/tickets/${parentTicket.id}`}
                  className="inline-flex items-center gap-1.5 text-[13px] font-medium text-primary hover:underline"
                >
                  <ArrowUpRight className="h-3.5 w-3.5" /> Parent:{" "}
                  {ticketNumber(parentTicket.number)} - {parentTicket.subject}
                </Link>
              </div>
            )}
          </CardContent>
        </Card>

        {linksEnabled && mergedInto && (
          <div
            className="flex items-start gap-2.5 rounded-xl border border-warning/25 bg-warning/10 px-4 py-3 text-sm text-warning"
            role="status"
          >
            <GitMerge className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              This ticket was merged into{""}
              <Link
                href={`/dashboard/tickets/${mergedInto.id}`}
                className="font-semibold underline"
              >
                {ticketNumber(mergedInto.number)} - {mergedInto.subject}
              </Link>
              . Its history lives there.
            </span>
          </div>
        )}

        {peers.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-2 rounded-xl border border-info/25 bg-info/10 px-4 py-2.5 text-xs text-info"
            role="status"
            aria-live="polite"
          >
            <Eye className="h-3.5 w-3.5 shrink-0" />
            <span>
              {peers.map((p) => p.name).join(",")}{" "}
              {peers.length === 1 ? "is" : "are"} also viewing this ticket
              {peers.some((p) => p.replying)
                ? ` - ${peers
                    .filter((p) => p.replying)
                    .map((p) => p.name)
                    .join(
                      ",",
                    )} ${peers.filter((p) => p.replying).length === 1 ? "is" : "are"} replying`
                : ""}
              .
            </span>
          </div>
        )}
        {splitNotice && (
          <div
            className="flex items-center gap-2 rounded-xl border border-success/25 bg-success/10 px-4 py-2.5 text-xs text-success"
            role="status"
          >
            <Scissors className="h-3.5 w-3.5 shrink-0" /> {splitNotice}
          </div>
        )}

        <div className="relative space-y-3">
          {timeline.length === 0 && (
            <div className="rounded-xl border border-dashed border-border bg-muted/20 px-4 py-8 text-center text-sm text-muted-foreground">
              No activity yet - send the first reply below.
            </div>
          )}
          {timeline.map((item) => {
            if (item.kind === "event") {
              const e = item.event;
              const cfg = EVENT_ICON[e.type] ?? EVENT_ICON.updated;
              const Icon = cfg.icon;
              return (
                <div
                  key={e.id}
                  className="flex items-center gap-2.5 px-1 py-0.5 text-xs text-muted-foreground"
                >
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted/70">
                    <Icon className={cn("h-3 w-3", cfg.className)} />
                  </span>
                  <span className="min-w-0 flex-1">
                    {e.actorName && (
                      <span className="font-medium text-foreground/80">
                        {e.actorName}{" "}
                      </span>
                    )}
                    {e.message}
                  </span>
                  <span
                    suppressHydrationWarning
                    className="shrink-0 tabular-nums text-muted-foreground/80"
                    title={formatDateTime(e.createdAt)}
                  >
                    {formatRelative(e.createdAt)}
                  </span>
                </div>
              );
            }
            const m = item.message;
            const isInternal = m.isInternal;
            const isAgent = m.authorType === "agent";
            const isSystem = m.authorType === "system";
            if (isSystem && isInternal && isChatTranscriptBody(m.body)) {
              return (
                <ChatTranscriptCard
                  key={m.id}
                  body={m.body}
                  fallbackAt={m.createdAt}
                />
              );
            }
            return (
              <div
                key={m.id}
                className={cn(
                  "rounded-xl border p-4",
                  isInternal
                    ? "border-warning/25 bg-warning/[0.07]"
                    : isAgent
                      ? "border-border/70 bg-card"
                      : isSystem
                        ? "border-chart-5/20 bg-chart-5/[0.07]"
                        : "border-border/70 bg-muted/40",
                )}
              >
                <div className="mb-2.5 flex flex-wrap items-center gap-2">
                  <div
                    className={cn(
                      "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
                      isInternal
                        ? "bg-warning/20 text-warning"
                        : isAgent
                          ? "bg-primary/10 text-primary"
                          : isSystem
                            ? "bg-chart-5/15 text-chart-5"
                            : "bg-muted text-muted-foreground",
                    )}
                  >
                    {m.authorName.slice(0, 1).toUpperCase()}
                  </div>
                  <span className="text-sm font-medium">{m.authorName}</span>
                  {isInternal && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-warning/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-warning">
                      <Lock className="h-2.5 w-2.5" /> Internal note
                    </span>
                  )}
                  {!isAgent && !isSystem && (
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Customer
                    </span>
                  )}
                  {isSystem && (
                    <span className="rounded-full bg-chart-5/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-chart-5">
                      System
                    </span>
                  )}
                  {canSplit && !isSystem && (
                    <button
                      type="button"
                      onClick={() => {
                        setSplitMessageId(
                          splitMessageId === m.id ? null : m.id,
                        );
                        setSplitSubject("");
                      }}
                      className="inline-flex items-center gap-1 rounded border border-border/70 px-2 py-0.5 text-[10px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
                      title="Split this message into a new ticket"
                      aria-label="Split message into a new ticket"
                    >
                      <Scissors className="h-2.5 w-2.5" /> Split
                    </button>
                  )}
                  <span
                    suppressHydrationWarning
                    className="ml-auto text-xs tabular-nums text-muted-foreground"
                    title={formatDateTime(m.createdAt)}
                  >
                    {formatRelative(m.createdAt)}
                  </span>
                </div>
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground/85">
                  {m.body}
                </p>
                {splitMessageId === m.id && (
                  <div className="mt-3 space-y-2 rounded-lg border border-border/70 bg-card p-3">
                    <label
                      className="block text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
                      htmlFor={`split-subject-${m.id}`}
                    >
                      New ticket subject
                    </label>
                    <Input
                      id={`split-subject-${m.id}`}
                      value={splitSubject}
                      onChange={(e) => setSplitSubject(e.target.value)}
                      placeholder={`Split from #${ticket.number}: ${ticket.subject}`.slice(
                        0,
                        120,
                      )}
                      maxLength={300}
                      className="h-9 text-sm"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="brand"
                        className="h-8 text-xs"
                        onClick={() => void splitMessage(m.id)}
                        disabled={splitBusy === m.id}
                      >
                        {splitBusy === m.id ? (
                          <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
                        ) : (
                          <Scissors className="h-3.5 w-3.5" />
                        )}
                        Create linked ticket
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-8 text-xs"
                        onClick={() => setSplitMessageId(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Copies this message into a new ticket linked as a child of
                      #{ticket.number}; this ticket is unchanged.
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Composer */}
        <Card
          className={cn(
            "overflow-hidden transition-colors",
            internal && "border-warning/30",
          )}
        >
          <div
            className={cn(
              "flex flex-wrap items-center gap-2 border-b border-border/60 px-4 py-3",
              internal ? "bg-warning/[0.06]" : "bg-muted/30",
            )}
          >
            <div className="flex items-center gap-0.5 rounded-lg bg-muted/80 p-0.5">
              <button
                type="button"
                onClick={() => setInternal(false)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-all",
                  !internal
                    ? "bg-card text-primary"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <MessageSquare className="h-3 w-3" /> Public reply
              </button>
              <button
                type="button"
                onClick={() => setInternal(true)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-all",
                  internal
                    ? "bg-card text-warning"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Lock className="h-3 w-3" /> Internal note
              </button>
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              {aiEnabled && !internal && (
                <Button
                  type="button"
                  variant={aiOpen ? "brand" : "outline"}
                  size="sm"
                  className="h-8 text-xs"
                  onClick={() => setAiOpen((v) => !v)}
                  aria-expanded={aiOpen}
                >
                  <PenLine className="h-3.5 w-3.5" /> Reply tools
                </Button>
              )}
              <Select
                value=""
                onChange={(e) => {
                  const c = cannedReplyItems.find(
                    (x) => x.id === e.target.value,
                  );
                  if (c) setReply((r) => (r ? `${r}\n\n${c.body}` : c.body));
                }}
                className="h-8 w-40 text-xs"
                aria-label="Insert canned reply"
              >
                <option value="">Insert canned reply…</option>
                {cannedReplies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </Select>
              <Select
                value=""
                onChange={(e) => applyMacro(e.target.value)}
                disabled={macroBusy}
                className="h-8 w-36 text-xs"
                aria-label="Apply macro"
              >
                <option value="">Apply macro…</option>
                {macros.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <CardContent className="p-0">
            {aiEnabled && !internal && aiOpen && (
              <div className="space-y-2.5 border-b border-border/60 bg-primary/[0.03] px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <PenLine className="h-3.5 w-3.5 text-primary" /> Reply
                    suggestions
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    Suggestions only - review before sending
                  </span>
                  <Select
                    value={aiTone}
                    onChange={(e) => setAiTone(e.target.value as AiTone)}
                    className="ml-auto h-8 w-28 text-xs"
                    aria-label="Reply tone"
                  >
                    <option value="friendly">Friendly</option>
                    <option value="concise">Concise</option>
                    <option value="formal">Formal</option>
                  </Select>
                </div>
                <Input
                  value={aiInstruction}
                  onChange={(e) => setAiInstruction(e.target.value)}
                  placeholder="Optional guidance for the draft (e.g. mention the refund timeline)"
                  maxLength={500}
                  className="h-8 text-xs"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="brand"
                    size="sm"
                    className="h-8 text-xs"
                    onClick={() => void generateReplyDraft()}
                    disabled={aiBusy !== null}
                  >
                    {aiBusy === "reply" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <PenLine className="h-3.5 w-3.5" />
                    )}
                    Draft reply
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs"
                    onClick={() => void generateSummary()}
                    disabled={aiBusy !== null}
                  >
                    {aiBusy === "summary" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <BookOpen className="h-3.5 w-3.5" />
                    )}
                    Summarize ticket
                  </Button>
                </div>
                {aiError && (
                  <p
                    className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                    role="alert"
                  >
                    {aiError}
                  </p>
                )}
                {aiDraft && (
                  <div className="space-y-2 rounded-lg border border-border bg-card p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-foreground">
                        Suggested reply
                      </span>
                      <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                        {aiDraft.mode === "mock"
                          ? "Local preview"
                          : aiDraft.provider}
                      </span>
                    </div>
                    <p className="whitespace-pre-wrap text-sm leading-relaxed">
                      {aiDraft.draft}
                    </p>
                    {aiDraft.sources.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {aiDraft.sources.map((s) => (
                          <span
                            key={s.id}
                            className="inline-flex max-w-full items-center gap-1 truncate rounded border border-border bg-muted/50 px-2 py-0.5 text-[10px] text-muted-foreground"
                            title={s.excerpt}
                          >
                            <BookOpen className="h-2.5 w-2.5 shrink-0 text-primary" />{" "}
                            {s.title}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="brand"
                        size="sm"
                        className="h-8 text-xs"
                        onClick={() => {
                          setReply(aiDraft.draft);
                          setAiDraft(null);
                        }}
                      >
                        <Check className="h-3.5 w-3.5" /> Insert into reply
                      </Button>
                      {reply.trim() && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 text-xs"
                          onClick={() => {
                            setReply((r) =>
                              r ? `${r}\n\n${aiDraft.draft}` : aiDraft.draft,
                            );
                            setAiDraft(null);
                          }}
                        >
                          Append
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-8 text-xs"
                        onClick={() => setAiDraft(null)}
                      >
                        Dismiss
                      </Button>
                    </div>
                  </div>
                )}
                {aiSummary && (
                  <div className="space-y-2 rounded-lg border border-border bg-card p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-foreground">
                        Ticket summary
                      </span>
                      <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                        {aiSummary.mode === "mock"
                          ? "Local preview"
                          : aiSummary.provider}
                      </span>
                    </div>
                    <p className="whitespace-pre-wrap text-sm leading-relaxed">
                      {aiSummary.summary}
                    </p>
                    {aiSummary.nextAction && (
                      <p className="text-xs text-muted-foreground">
                        <span className="font-semibold text-foreground">
                          Next step:
                        </span>{" "}
                        {aiSummary.nextAction}
                      </p>
                    )}
                    {aiSummary.risk && (
                      <p className="text-xs text-muted-foreground">
                        <span className="font-semibold text-foreground">
                          Risk:
                        </span>{" "}
                        {aiSummary.risk}
                      </p>
                    )}
                    {aiSummary.sources.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {aiSummary.sources.map((s) => (
                          <span
                            key={s.id}
                            className="inline-flex max-w-full items-center gap-1 truncate rounded border border-border bg-muted/50 px-2 py-0.5 text-[10px] text-muted-foreground"
                            title={s.excerpt}
                          >
                            <BookOpen className="h-2.5 w-2.5 shrink-0 text-primary" />{" "}
                            {s.title}
                          </span>
                        ))}
                      </div>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 text-xs"
                      onClick={() => setAiSummary(null)}
                    >
                      Dismiss
                    </Button>
                  </div>
                )}
              </div>
            )}
            <div className="relative">
              <CannedShortcutMenu
                items={slashMatches}
                activeIndex={slashActive}
                onPick={pickCanned}
                onHover={setSlashIndex}
                className="left-4 right-4 w-auto"
              />
              <Textarea
                ref={replyInputRef}
              value={reply}
              onChange={handleReplyChange}
              onSelect={(e) => setReplyCaret(e.currentTarget.selectionStart ?? 0)}
              onKeyDown={(e) => {
                if (
                  slashMatches.length > 0 &&
                  !e.metaKey &&
                  !e.ctrlKey &&
                  !e.altKey
                ) {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setSlashIndex((slashActive + 1) % slashMatches.length);
                    return;
                  }
                  if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setSlashIndex(
                      (slashActive - 1 + slashMatches.length) %
                        slashMatches.length,
                    );
                    return;
                  }
                  if (e.key === "Enter" || e.key === "Tab") {
                    e.preventDefault();
                    pickCanned(slashMatches[slashActive]);
                    return;
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setSlashDismissed(true);
                    return;
                  }
                }
                if (
                  (e.metaKey || e.ctrlKey) &&
                  e.key === "Enter" &&
                  !sending &&
                  reply.trim()
                ) {
                  e.preventDefault();
                  void sendReply(false);
                }
              }}
              placeholder={
                internal
                  ? "Add a note for your team (customer won't see this)…"
                  : "Type your reply to the customer. Type / for canned replies."
              }
              rows={5}
              className={cn(
                "min-h-[120px] resize-y rounded-none border-0 bg-transparent px-4 py-3.5 text-sm shadow-none focus-visible:ring-0",
                internal && "bg-warning/[0.03]",
              )}
            />
            </div>
            {error && (
              <p
                className="mx-4 mb-2 rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                role="alert"
              >
                {error}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 px-4 py-3">
              <p className="hidden items-center gap-1.5 text-[11px] text-muted-foreground sm:inline-flex">
                {internal ? (
                  <Lock className="h-3 w-3 text-warning" />
                ) : (
                  <Send className="h-3 w-3" />
                )}
                {internal
                  ? "Only agents can see internal notes"
                  : "Sent to the customer"}
                <span className="ml-1 rounded border border-border bg-muted/60 px-1 py-px font-mono text-[10px]">
                  Ctrl ↵
                </span>
              </p>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => sendReply(true)}
                  disabled={sending || !reply.trim()}
                >
                  <CheckCircle2 className="h-4 w-4" /> Reply &amp; resolve
                </Button>
                <Button
                  size="sm"
                  variant="brand"
                  onClick={() => sendReply(false)}
                  disabled={sending || !reply.trim()}
                >
                  {sending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}{" "}
                  Send
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* attachments */}
        <AttachmentPanel
          ticketId={ticket.id}
          initial={attachments}
          canUpload={canUploadAttachments}
        />
      </div>

      {/* Sidebar */}
      <div className="min-w-0 space-y-4">
        <Card className="">
          <CardContent className="space-y-3.5 p-5 !pt-6 sm:p-6 sm:!pt-6">
            <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <History className="h-3.5 w-3.5" /> Properties{" "}
              {updating && <Loader2 className="h-3 w-3 animate-spin" />}
            </p>
            <div>
              <label
                htmlFor="ticket-status"
                className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
              >
                Status
              </label>
              <Select
                id="ticket-status"
                value={ticket.status}
                onChange={(e) => patch({ status: e.target.value })}
                disabled={updating}
                className="mt-1 h-9"
              >
                {activeStatuses.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
                {!activeStatuses.some((s) => s.key === ticket.status) && (
                  <option value={ticket.status}>
                    {statusLabelOf(statuses, ticket.status)}
                  </option>
                )}
              </Select>
            </div>
            <div>
              <label
                htmlFor="ticket-priority"
                className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
              >
                Priority
              </label>
              <Select
                id="ticket-priority"
                value={ticket.priority}
                onChange={(e) => patch({ priority: e.target.value })}
                disabled={updating}
                className="mt-1 h-9"
              >
                {Object.entries(PRIORITY_LABELS).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label
                htmlFor="ticket-type"
                className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
              >
                Type
              </label>
              <Select
                id="ticket-type"
                value={ticket.type}
                onChange={(e) => patch({ type: e.target.value })}
                disabled={updating}
                className="mt-1 h-9"
              >
                {Object.entries(TICKET_TYPE_LABELS).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label
                htmlFor="ticket-group"
                className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
              >
                Group
              </label>
              <Select
                id="ticket-group"
                value={ticket.groupId ?? ""}
                onChange={(e) => patch({ teamId: e.target.value || null })}
                disabled={updating}
                className="mt-1 h-9"
              >
                <option value="">No group</option>
                {departmentGroups.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label
                htmlFor="ticket-assignee"
                className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
              >
                Assignee
              </label>
              <Select
                id="ticket-assignee"
                value={ticket.assigneeId ?? ""}
                onChange={(e) => patch({ assigneeId: e.target.value || null })}
                disabled={updating}
                className="mt-1 h-9"
              >
                <option value="">Unassigned</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label
                htmlFor="ticket-category"
                className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
              >
                Category
              </label>
              <Input
                id="ticket-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                onBlur={() => {
                  if ((ticket.category ?? "") !== category)
                    patch({ category: category || null });
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                }}
                placeholder="e.g. Billing"
                className="mt-1 h-9"
              />
            </div>
            <div>
              <label className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                <TagIcon className="h-3 w-3" /> Tags
              </label>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {ticket.tags.length === 0 && (
                  <span className="text-xs text-muted-foreground/70">
                    No tags
                  </span>
                )}
                {ticket.tags.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => removeTag(t)}
                    className="group inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                    title="Remove tag"
                  >
                    {t}{" "}
                    <X className="h-3 w-3 opacity-50 group-hover:opacity-100" />
                  </button>
                ))}
              </div>
              <div className="mt-2 flex gap-1.5">
                <Input
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addTag();
                    }
                  }}
                  placeholder="Add tag…"
                  aria-label="Add tag"
                  className="h-8 flex-1 text-xs"
                />
                <button
                  type="button"
                  onClick={addTag}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-input bg-card text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                  aria-label="Add tag"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* custom field values */}
            {customFieldDefs.length > 0 && (
              <div>
                <label className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  Custom fields
                </label>
                <dl className="mt-1.5 space-y-1.5">
                  {customFieldDefs.map((f) => {
                    const raw = (
                      ticket.customFields as
                        Record<string, unknown> | null | undefined
                    )?.[f.slug];
                    return (
                      <div
                        key={f.slug}
                        className="rounded-lg border border-border/60 bg-muted/30 px-2.5 py-1.5"
                      >
                        <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">
                          {f.name}
                        </dt>
                        <dd className="break-words text-xs font-medium text-foreground">
                          {formatCustomFieldValue(f, raw)}
                        </dd>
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
          <Card className="">
            <CardContent className="space-y-3 p-5 !pt-6 sm:p-6 sm:!pt-6">
              <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <ArrowRightLeft className="h-3.5 w-3.5" /> Transfer ticket
              </p>
              <p className="rounded-lg bg-muted/40 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                Current department:{" "}
                <span className="font-medium text-foreground">
                  {departmentName ?? "None"}
                </span>
                . Transfers are logged and clear the assignee.
              </p>
              <div>
                <label
                  className="text-xs font-medium text-muted-foreground"
                  htmlFor="transfer-dept"
                >
                  Destination department
                </label>
                <Select
                  id="transfer-dept"
                  value={transferDept}
                  onChange={(e) => {
                    setTransferDept(e.target.value);
                    setTransferGroup("");
                  }}
                  disabled={transferBusy}
                  className="mt-1 h-9"
                >
                  <option value="">Choose department…</option>
                  {departments
                    .filter((d) => d.id !== ticket.departmentId)
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                </Select>
              </div>
              <div>
                <label
                  className="text-xs font-medium text-muted-foreground"
                  htmlFor="transfer-group"
                >
                  Group (optional)
                </label>
                <Select
                  id="transfer-group"
                  value={transferGroup}
                  onChange={(e) => setTransferGroup(e.target.value)}
                  disabled={
                    transferBusy ||
                    !transferDept ||
                    destinationGroups.length === 0
                  }
                  className="mt-1 h-9"
                >
                  <option value="">No group</option>
                  {destinationGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </Select>
              </div>
              <Input
                value={transferReason}
                onChange={(e) => setTransferReason(e.target.value)}
                placeholder="Reason (optional)"
                className="h-9"
              />
              {transferMsg && (
                <p className="text-xs text-muted-foreground">{transferMsg}</p>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={transfer}
                disabled={transferBusy || !transferDept}
              >
                {transferBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ArrowRightLeft className="h-3.5 w-3.5" />
                )}{" "}
                Transfer
              </Button>
            </CardContent>
          </Card>
        )}

        {/* related tickets + merge */}
        {linksEnabled &&
          (parentTicket || childTickets.length > 0 || canMerge) && (
            <Card className="">
              <CardContent className="space-y-3 p-5 !pt-6 sm:p-6 sm:!pt-6">
                <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <GitMerge className="h-3.5 w-3.5" /> Related tickets
                </p>
                {parentTicket && (
                  <div className="rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-sm">
                    <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                      Parent
                    </p>
                    <Link
                      href={`/dashboard/tickets/${parentTicket.id}`}
                      className="font-medium hover:underline"
                    >
                      {ticketNumber(parentTicket.number)} -{" "}
                      {parentTicket.subject}
                    </Link>
                  </div>
                )}
                {childTickets.length > 0 && (
                  <div>
                    <p className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                      Children ({childTickets.length})
                    </p>
                    <ul className="space-y-1">
                      {childTickets.map((c) => (
                        <li key={c.id}>
                          <Link
                            href={`/dashboard/tickets/${c.id}`}
                            className="block truncate rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-sm transition-colors hover:border-input hover:bg-muted/60"
                          >
                            {ticketNumber(c.number)} - {c.subject}
                            <span className="ml-1 text-[11px] text-muted-foreground">
                              ({c.status})
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {canMerge && (
                  <div className="space-y-2 border-t border-border/60 pt-3">
                    <p className="text-[11px] text-muted-foreground">
                      Merge a duplicate <strong>into</strong> this ticket. The
                      duplicate is closed and its history moves here.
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
                    {mergeMsg && (
                      <p className="text-xs text-muted-foreground">
                        {mergeMsg}
                      </p>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={mergeDuplicate}
                      disabled={mergeBusy || !mergeNumber.trim()}
                    >
                      {mergeBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <GitMerge className="h-3.5 w-3.5" />
                      )}{" "}
                      Merge duplicate
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

        {/* SLA */}
        <Card className="">
          <CardContent className="space-y-3 p-5 !pt-6 sm:p-6 sm:!pt-6">
            <p className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <span className="flex items-center gap-2">
                <Clock className="h-3.5 w-3.5" /> SLA
              </span>
              <SlaBadge status={slaState} />
            </p>
            <div className="space-y-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">First response</span>
                <span className="text-right font-medium">
                  {ticket.firstResponseAt ? (
                    <span
                      suppressHydrationWarning
                      className="text-success"
                    >
                      {formatRelative(ticket.firstResponseAt)}
                    </span>
                  ) : (
                    <span
                      suppressHydrationWarning
                      className={cn(
                        "tabular-nums",
                        frRemaining !== null &&
                          frRemaining < 0 &&
                          "text-destructive",
                      )}
                    >
                      {formatCountdown(frRemaining)}
                    </span>
                  )}
                </span>
              </div>
              <p
                suppressHydrationWarning
                className="-mt-1 text-right text-[11px] text-muted-foreground"
              >
                Due {formatDateTime(ticket.firstResponseDueAt)}
              </p>
              <div className="flex items-center justify-between gap-2 border-t border-border/40 pt-2">
                <span className="text-muted-foreground">Resolution</span>
                <span className="text-right font-medium">
                  {ticket.resolvedAt ? (
                    <span
                      suppressHydrationWarning
                      className={cn(
                        ticket.dueAt &&
                          new Date(ticket.resolvedAt) > new Date(ticket.dueAt)
                          ? "text-destructive"
                          : "text-success",
                      )}
                    >
                      resolved {formatRelative(ticket.resolvedAt)}
                    </span>
                  ) : (
                    <span
                      suppressHydrationWarning
                      className={cn(
                        "tabular-nums",
                        resRemaining !== null &&
                          resRemaining < 0 &&
                          "text-destructive",
                      )}
                    >
                      {formatCountdown(resRemaining)}
                    </span>
                  )}
                </span>
              </div>
              <p
                suppressHydrationWarning
                className="-mt-1 text-right text-[11px] text-muted-foreground"
              >
                Due {formatDateTime(ticket.dueAt)}
              </p>
              {statusStage === "pending" && (
                <p className="rounded-lg bg-muted/50 px-2.5 py-2 text-[11px] leading-relaxed text-muted-foreground">
                  SLA clock is paused while the ticket is{" "}
                  {statusLabelOf(statuses, ticket.status)}.
                </p>
              )}
            </div>
          </CardContent>
        </Card>

        {/* CSAT */}
        {ticket.satisfactionScore != null && (
          <Card className="border-warning/25 bg-warning/[0.06]">
            <CardContent className="p-5 !pt-6 sm:p-6 sm:!pt-6">
              <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-warning">
                <Star className="h-3.5 w-3.5" /> Customer satisfaction
              </p>
              <div className="mt-2.5 flex items-center gap-2">
                <div className="flex text-lg leading-none">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <span
                      key={n}
                      className={
                        n <= (ticket.satisfactionScore ?? 0)
                          ? "text-warning"
                          : "text-warning/25"
                      }
                    >
                      ★
                    </span>
                  ))}
                </div>
                <span className="text-sm font-semibold tabular-nums">
                  {ticket.satisfactionScore}/5
                </span>
              </div>
              {ticket.csatComment && (
                <p className="mt-2.5 text-sm italic leading-relaxed text-muted-foreground">
                  “{ticket.csatComment}”
                </p>
              )}
            </CardContent>
          </Card>
        )}

        <Card className="">
          <CardContent className="space-y-3 p-5 !pt-6 sm:p-6 sm:!pt-6">
            <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <UserCircle2 className="h-3.5 w-3.5" /> Requester
            </p>
            {customer ? (
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
                  {customer.name.slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0 space-y-0.5">
                  <p className="truncate text-sm font-medium">
                    {customer.name}
                  </p>
                  {customer.email && (
                    <p className="truncate text-xs text-muted-foreground">
                      {customer.email}
                    </p>
                  )}
                  {customer.phone && (
                    <p className="truncate text-xs text-muted-foreground">
                      {customer.phone}
                    </p>
                  )}
                  {customer.company && (
                    <p className="truncate text-xs text-muted-foreground">
                      {customer.company}
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                No customer linked.
              </p>
            )}
          </CardContent>
        </Card>

        {/* Followers */}
        <Card className="">
          <CardContent className="space-y-3 p-5 !pt-6 sm:p-6 sm:!pt-6">
            <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <Users className="h-3.5 w-3.5" /> Followers
            </p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Followers get notified about new replies and SLA breaches.
            </p>
            <div className="space-y-0.5">
              {agents
                .filter((a) => a.id !== currentUser.id)
                .map((a) => (
                  <label
                    key={a.id}
                    className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm transition-colors hover:bg-muted/50"
                  >
                    <input
                      type="checkbox"
                      checked={followerIds.has(a.id)}
                      onChange={() => toggleFollower(a.id)}
                      className="h-3.5 w-3.5 accent-primary"
                    />
                    <span className="truncate">{a.name}</span>
                    {a.role !== "agent" && (
                      <span className="ml-auto text-[10px] uppercase tracking-wide text-muted-foreground">
                        {a.role}
                      </span>
                    )}
                  </label>
                ))}
              {agents.filter((a) => a.id !== currentUser.id).length === 0 && (
                <p className="text-xs text-muted-foreground">
                  No other agents in this workspace yet.
                </p>
              )}
            </div>
            {followers.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5 border-t border-border/60 pt-3">
                {followers.map((f) => (
                  <span
                    key={f.id}
                    className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary"
                  >
                    {f.name}
                  </span>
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
/* attachments */
/* -------------------------------------------------------------------------- */

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const SCAN_BADGE: Record<string, { label: string; className: string }> = {
  pending: { label: "Scanning", className: "bg-warning/15 text-warning" },
  clean: { label: "Clean", className: "bg-success/15 text-success" },
  infected: {
    label: "Blocked",
    className: "bg-destructive/10 text-destructive",
  },
  rejected: {
    label: "Rejected",
    className: "bg-destructive/10 text-destructive",
  },
  failed: { label: "Scan failed", className: "bg-muted text-foreground/80" },
};

function AttachmentPanel({
  ticketId,
  initial,
  canUpload,
}: {
  ticketId: string;
  initial: AttachmentItem[];
  canUpload: boolean;
}) {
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
        const res = await fetch(`/api/tickets/${ticketId}/attachments`, {
          method: "POST",
          body: fd,
        });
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
    if (!confirm("Remove this attachment? The record is kept for audit."))
      return;
    try {
      await api(`/api/attachments/${id}`, { method: "DELETE" });
      setItems((prev) => prev.filter((a) => a.id !== id));
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Delete failed");
    }
  }

  return (
    <Card className="">
      <CardContent className="space-y-3 p-5 !pt-6 sm:p-6 sm:!pt-6">
        <div className="flex items-center justify-between gap-3 border-b border-border/60 pb-3">
          <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            <Paperclip className="h-3.5 w-3.5" /> Attachments ({items.length})
          </p>
          {canUpload && (
            <label
              className={cn(
                "inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-input bg-card px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-accent/60",
                uploading && "pointer-events-none opacity-60",
              )}
            >
              {uploading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              Attach file
              <input
                ref={inputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => upload(e.target.files)}
                disabled={uploading}
              />
            </label>
          )}
        </div>
        {error && (
          <p
            className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            role="alert"
          >
            {error}
          </p>
        )}
        {items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-muted/20 px-4 py-6 text-center">
            <Paperclip className="mx-auto mb-2 h-5 w-5 text-muted-foreground/60" />
            <p className="text-xs text-muted-foreground">
              No files attached.
              {canUpload
                ? " Files are virus-scanned before anyone can download them."
                : ""}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70">
            {items.map((a) => {
              const badge = SCAN_BADGE[a.scanStatus] ?? SCAN_BADGE.pending;
              const downloadable = a.scanStatus === "clean";
              return (
                <li
                  key={a.id}
                  className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-muted/30"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted/70 text-muted-foreground">
                    <Paperclip className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    {downloadable ? (
                      <a
                        href={`/api/attachments/${a.id}`}
                        className="block truncate text-sm font-medium hover:underline"
                      >
                        {a.fileName}
                      </a>
                    ) : (
                      <span className="block truncate text-sm font-medium">
                        {a.fileName}
                      </span>
                    )}
                    <p
                      suppressHydrationWarning
                      className="text-[11px] text-muted-foreground"
                    >
                      {formatBytes(a.sizeBytes)} ·{" "}
                      {formatRelative(new Date(a.createdAt))}
                    </p>
                  </div>
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium",
                      badge.className,
                    )}
                  >
                    {badge.label}
                  </span>
                  {downloadable && (
                    <a
                      href={`/api/attachments/${a.id}`}
                      className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      title="Download"
                      aria-label={`Download ${a.fileName}`}
                    >
                      <Download className="h-4 w-4" />
                    </a>
                  )}
                  {canUpload && (
                    <button
                      type="button"
                      onClick={() => remove(a.id)}
                      className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                      title="Remove"
                      aria-label={`Remove ${a.fileName}`}
                    >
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
