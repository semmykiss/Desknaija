"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { cn, formatRelative } from "@/lib/utils";
import { Mail, Clock, Send, Check, Copy, ArrowLeftRight, Ticket, Globe, CornerDownLeft, Flag, Eye, Smartphone, MapPin, Monitor, Languages, TrendingUp, Target, ChevronDown, ChevronRight, UserRound, MousePointerClick, ShieldCheck, PanelRightClose, PanelRightOpen, Sparkles, X, Route, Loader2, BookOpen } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/page-header";
import { AvailabilityMenu } from "@/components/availability-menu";
import { inferDepartmentHint, DEFAULT_ROUTING_RULES } from "@/lib/chat-routing";

type CopilotSuggestion = {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
  body?: string;
  score: number;
};

type Message = {
  id: string;
  createdAt: Date;
  tenantId: string;
  authorType: "agent" | "customer" | "system";
  authorId: string | null;
  authorName: string;
  body: string;
  isInternal: boolean;
  conversationId: string;
};

type VisitorContext = {
  currentUrl?: string | null;
  pageTitle?: string | null;
  referrer?: string | null;
  landingPage?: string | null;
  pageViews?: number | null;
  screen?: string | null;
  language?: string | null;
  visitDurationMs?: number | null;
};

/** Enrichment fields progressively profiled onto visitor.metadata. */
type VisitorMeta = {
  context?: VisitorContext;
  planTier?: string | null;
  leadScore?: number | null;
  opportunity?: string | null;
  source?: string | null;
};

type Conversation = {
  conversation: {
    id: string;
    status: string;
    assigneeId: string | null;
    subject: string | null;
    ticketId: string | null;
    visitorId: string;
    offline?: boolean;
    csatRating?: number | null;
    csatComment?: string | null;
    csatAt?: Date | null;
  };
  visitor: {
    id: string;
    name: string | null;
    email: string | null;
    sessionId: string | null;
    lastSeenAt: Date | null;
    device?: string | null;
    browser?: string | null;
    city?: string | null;
    country?: string | null;
    ipAddress?: string | null;
    metadata?: VisitorMeta | null;
  } | null;
  assignee: { name: string | null } | null;
  ticket: { number: number | null; id: string } | null;
};

const STATUS_VARIANT: Record<string, "default" | "secondary" | "success" | "warning" | "destructive" | "outline" | "ghost"> = {
  open: "default",
  pending: "secondary",
  resolved: "success",
  closed: "outline",
};

const STATUS_LABEL: Record<string, string> = {
  open: "Open",
  pending: "Pending",
  resolved: "Resolved",
  closed: "Closed",
};

type ChatWindowProps = {
  conversation: Conversation;
  messages: Message[];
  currentUser: { id: string; name: string };
};

function getVisitorAvatar(visitor: Conversation["visitor"]) {
  return (
    <Avatar className="h-9 w-9">
      <AvatarFallback>{visitor?.name ? visitor.name.charAt(0).toUpperCase() : "V"}</AvatarFallback>
    </Avatar>
  );
}

function ContextRow({
  icon: Icon,
  label,
  value,
  href,
  mono,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value?: string | null;
  href?: string | null;
  mono?: boolean;
}) {
  if (!value) return null;
  return (
    <div className="flex items-start gap-2">
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <span className="block text-[10px] text-muted-foreground">{label}</span>
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className={cn("block truncate text-xs text-foreground hover:text-primary hover:underline", mono && "font-mono")}
            title={href}
          >
            {value}
          </a>
        ) : (
          <span className={cn("block truncate text-xs text-foreground", mono && "font-mono")} title={value}>
            {value}
          </span>
        )}
      </div>
    </div>
  );
}

function Collapsible({
  title,
  children,
  defaultOpen = false,
}: {
  title: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-t border-border">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between px-4 py-3 text-xs font-semibold text-foreground hover:bg-muted/40"
      >
        <span>{title}</span>
        {open ? <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />}
      </button>
      {open && <div className="space-y-1.5 px-4 pb-4">{children}</div>}
    </div>
  );
}

function messageBubbleClass(authorType: Message["authorType"]) {
  return cn(
    "max-w-[80%] break-words rounded-2xl px-3.5 py-2 text-sm shadow-sm",
    authorType === "agent"
      ? "rounded-br-sm bg-primary text-white"
      : authorType === "system"
      ? "rounded-none bg-transparent text-transparent"
      : "rounded-bl-sm border border-border bg-card text-foreground"
  );
}

export function ChatWindow({ conversation: initialConversation, messages: initialMessages, currentUser }: ChatWindowProps) {
  const [conversation, setConversation] = useState(initialConversation);
  const [messageList, setMessageList] = useState<Message[]>(initialMessages);
  const [inputValue, setInputValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [visitorTyping, setVisitorTyping] = useState(false);
  const [live, setLive] = useState(false);
  const [toast, setToast] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [showVisitorPanel, setShowVisitorPanel] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastMessageIdRef = useRef<string | null>(initialMessages.at(-1)?.id ?? null);
  const lastAgentTypingPingRef = useRef(0);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((kind: "success" | "error", text: string) => {
    setToast({ kind, text });
    setTimeout(() => setToast(null), 3000);
  }, []);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messageList]);

  // CSAT prompt state
  const [showCsat, setShowCsat] = useState(false);

  // KB co-pilot suggestions for the agent's in-progress reply (never auto-sent)
  const [copilotSuggestions, setCopilotSuggestions] = useState<CopilotSuggestion[]>([]);
  const [copilotLoading, setCopilotLoading] = useState(false);
  const [copilotDismissed, setCopilotDismissed] = useState(false);

  useEffect(() => {
    const draft = inputValue.trim();
    if (draft.length < 3) {
      setCopilotSuggestions([]);
      setCopilotLoading(false);
      setCopilotDismissed(false);
      return;
    }
    if (copilotDismissed) return;
    let cancelled = false;
    setCopilotLoading(true);
    const timer = setTimeout(() => {
      fetch(`/api/manage/chat/copilot?draft=${encodeURIComponent(draft)}`)
        .then((r) => (r.ok ? r.json() : { suggestions: [] }))
        .then((d: { suggestions?: CopilotSuggestion[] }) => {
          if (!cancelled) setCopilotSuggestions(d?.suggestions ?? []);
        })
        .catch(() => {
          if (!cancelled) setCopilotSuggestions([]);
        })
        .finally(() => {
          if (!cancelled) setCopilotLoading(false);
        });
    }, 450);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [inputValue, copilotDismissed]);

  function useSuggestion(s: CopilotSuggestion) {
    setInputValue((s.body ?? s.excerpt ?? s.title).trim());
    setCopilotSuggestions([]);
    setCopilotDismissed(true);
  }

  // When conversation status changes to resolved, prompt for CSAT after a short delay
  useEffect(() => {
    if (showCsat) return;
    const currentStatus = conversation.conversation.status;
    if (currentStatus === "resolved" || currentStatus === "closed") {
      const timeout = setTimeout(() => setShowCsat(true), 800);
      return () => clearTimeout(timeout);
    }
  }, [conversation.conversation.id, showCsat]);

  // Real-time updates via Server-Sent Events. Falls back to slow polling if SSE drops.
  useEffect(() => {
    const convId = conversation.conversation.id;
    let cancelled = false;
    let es: EventSource | null = null;
    let reconnect: ReturnType<typeof setTimeout> | null = null;

    const refreshMessages = async () => {
      try {
        const res = await fetch(`/api/chat/conversations/${convId}/messages?limit=200`);
        if (res.ok && !cancelled) {
          const data = await res.json();
          const fresh: Message[] = data.messages ?? [];
          const lastId = fresh.at(-1)?.id ?? null;
          if (lastId && lastId !== lastMessageIdRef.current) {
            lastMessageIdRef.current = lastId;
            setMessageList(fresh);
          }
        }
      } catch {
        /* ignore transient errors */
      }
    };

    const connect = () => {
      if (cancelled) return;
      es = new EventSource(`/api/chat/conversations/${convId}/stream`);

      es.addEventListener("ready", () => { if (!cancelled) setLive(true); });

      es.addEventListener("message", (e) => {
        if (cancelled) return;
        try {
          const msg = JSON.parse((e as MessageEvent).data) as Message;
          setMessageList((prev) =>
            prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]
          );
          lastMessageIdRef.current = msg.id;
          // If the new message resolves the conversation, trigger CSAT after delay
          if (msg.isInternal && msg.body?.includes(" resolved ")) {
            setShowCsat(true);
          }
        } catch {
          refreshMessages();
        }
      });

      es.addEventListener("typing", (e) => {
        if (cancelled) return;
        try {
          const data = JSON.parse((e as MessageEvent).data) as { who: string };
          if (data.who === "visitor") {
            setVisitorTyping(true);
            if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
            typingTimeoutRef.current = setTimeout(() => setVisitorTyping(false), 6500);
          }
        } catch {
          /* ignore */
        }
      });

      es.addEventListener("conversation", (e) => {
        if (cancelled) return;
        try {
          const data = JSON.parse((e as MessageEvent).data) as { status?: string };
          setConversation((prev) =>
            data.status ? { ...prev, conversation: { ...prev.conversation, status: data.status } } : prev
          );
        } catch {
          /* ignore */
        }
      });

      es.onerror = () => {
        setLive(false);
        es?.close();
        es = null;
        // Reconnect after a short delay; stream endpoint is free to re-open.
        if (!cancelled) reconnect = setTimeout(connect, 3000);
      };
    };

    connect();
    const fallback = setInterval(() => { if (!live) refreshMessages(); }, 15000);

    return () => {
      cancelled = true;
      es?.close();
      if (reconnect) clearTimeout(reconnect);
      clearInterval(fallback);
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    };
  }, [conversation.conversation.id]);

  // ... rest of the component

  const patchConversation = async (body: Record<string, unknown>, successText: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/chat/conversations/${conversation.conversation.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error("Request failed");
      const data = await res.json();
      setConversation((prev) => ({
        ...prev,
        conversation: {
          ...prev.conversation,
          status: (data.conversation?.status as string) ?? prev.conversation.status,
          assigneeId: "assigneeId" in body ? (body.assigneeId as string | null) : prev.conversation.assigneeId,
        },
        assignee: "assigneeId" in body && body.assigneeId === currentUser.id ? { name: currentUser.name } : prev.assignee,
      }));
      showToast("success", successText);
    } catch {
      showToast("error", "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleAssignToMe = () =>
    patchConversation({ assigneeId: currentUser.id }, "Assigned to you.");

  const handleToggleStatus = () => {
    const next = conversation.conversation.status === "open" || conversation.conversation.status === "pending" ? "resolved" : "open";
    patchConversation({ status: next }, next === "resolved" ? "Conversation resolved." : "Conversation reopened.");
  };

  const handleConvert = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/chat/conversations/${conversation.conversation.id}/convert`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Conversion failed");
      setConversation((prev) => ({
        ...prev,
        conversation: { ...prev.conversation, ticketId: data.ticket.id },
        ticket: { number: data.ticket.number, id: data.ticket.id },
      }));
      const hint = (data.ticket.metadata as { routingHint?: string | null } | null)?.routingHint;
      showToast("success", `Converted to ticket #${data.ticket.number}${hint ? ` · routing hint: ${hint}` : ""}.`);
    } catch (e: any) {
      showToast("error", e.message ?? "Conversion failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleCsat = async (rating: number) => {
    setShowCsat(false);
    try {
      const res = await fetch(`/api/chat/conversations/${conversation.conversation.id}/csat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rating }),
      });
      if (!res.ok) throw new Error("Request failed");
      setConversation((prev) => ({
        ...prev,
        conversation: { ...prev.conversation, csatRating: rating },
      }));
      showToast("success", "Thanks for the feedback!");
    } catch {
      showToast("error", "Could not save rating.");
    }
  };

  const handleCopyTranscript = async () => {
    const transcript = messageList
      .filter((m) => m.authorType !== "system")
      .map((m) => `[${new Date(m.createdAt).toLocaleTimeString()}] ${m.authorName}: ${m.body}`)
      .join("\n");
    try {
      await navigator.clipboard.writeText(transcript);
      showToast("success", "Transcript copied to clipboard.");
    } catch {
      showToast("error", "Could not copy transcript.");
    }
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    const body = inputValue.trim();
    if (!body) return;
    fetch(`/api/chat/conversations/${conversation.conversation.id}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ authorType: "agent", authorId: currentUser.id, authorName: currentUser.name, body }),
    })
      .then((r) => r.json())
      .then((data: { message: Message }) => {
        setMessageList((prev) => [...prev, data.message]);
        lastMessageIdRef.current = data.message.id;
        setInputValue("");
      })
      .catch(() => showToast("error", "Failed to send message."));
  };

  // Signal the widget that the agent is typing (throttled)
  const pingAgentTyping = () => {
    const now = Date.now();
    if (now - lastAgentTypingPingRef.current < 1800) return;
    lastAgentTypingPingRef.current = now;
    fetch(`/api/chat/conversations/${conversation.conversation.id}/typing`, { method: "POST" }).catch(() => {});
  };

  // SalesIQ-style visitor context (stored in visitor.metadata.context)
  const meta = conversation.visitor?.metadata ?? null;
  const context = meta?.context ?? null;
  const hostOf = (url?: string | null) => {
    if (!url) return null;
    try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
  };
  const pathOf = (url?: string | null) => {
    if (!url) return null;
    try { const u = new URL(url); return `${u.hostname.replace(/^www\./, "")}${u.pathname}`; } catch { return url; }
  };
  // A returning visitor has prior page views or a previous session; otherwise New.
  const visitorType = (context?.pageViews ?? 0) > 1 ? "Returning Visitor" : "New Visitor";
  const leadScore = meta?.leadScore ?? null;
  const opportunity = meta?.opportunity ?? null;
  const planTier = meta?.planTier ?? null;
  const sourceLabel = meta?.source ?? hostOf(context?.referrer);

  const isVisitorOnline = conversation.visitor?.lastSeenAt
    ? new Date(conversation.visitor.lastSeenAt).getTime() > Date.now() - 5 * 60 * 1000
    : false;

  const visitorName = conversation.visitor?.name ?? "Visitor";
  const visitorEmail = conversation.visitor?.email ?? conversation.visitor?.sessionId ?? "Chat session";
  const isClosed = conversation.conversation.status === "resolved" || conversation.conversation.status === "closed";
  const isAssignedToMe = conversation.conversation.assigneeId === currentUser.id;

  // Skill-based routing hint preview (same pure rules the conversion service uses).
  const transcript = messageList
    .filter((m) => m.authorType !== "system")
    .map((m) => `${m.authorName}: ${m.body}`)
    .join("\n");
  const routingHint = conversation.ticket ? null : inferDepartmentHint(transcript, DEFAULT_ROUTING_RULES);
  const showCopilot = !isClosed && !copilotDismissed && (copilotLoading || copilotSuggestions.length > 0);

  return (
    <div className="space-y-5">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            <Button variant="ghost" size="icon" className="h-8 w-8" asChild>
              <Link href="/dashboard/chat" aria-label="Back to inbox">
                <ArrowLeftRight className="h-4 w-4" />
              </Link>
            </Button>
            Chat · {visitorName}
          </span>
        }
        subtitle={visitorEmail}
        action={
          <div className="flex items-center gap-2">
            <AvailabilityMenu compact />
            <Badge variant={STATUS_VARIANT[conversation.conversation.status] ?? "outline"} className="h-8 text-[10px]">
              {STATUS_LABEL[conversation.conversation.status]}
            </Badge>
            {conversation.conversation.offline && (
              <Badge variant="outline" className="h-8 text-[10px] border-warning/20 bg-warning/10 text-warning">
                Offline message
              </Badge>
            )}
            {conversation.conversation.csatRating != null && (
              <span
                className="inline-flex h-8 items-center gap-0.5 rounded-md border border-warning/20 bg-warning/10 px-2.5 text-xs font-medium text-warning"
                title={conversation.conversation.csatComment || `Rated ${conversation.conversation.csatRating}/5`}
              >
                <span>{"★".repeat(conversation.conversation.csatRating)}</span>
                <span className="text-warning/40">{"★".repeat(5 - conversation.conversation.csatRating)}</span>
              </span>
            )}
            {conversation.ticket && (
              <Link
                href={`/dashboard/tickets/${conversation.ticket.id}`}
                className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-secondary/50 px-2.5 text-[10px] font-medium hover:bg-secondary"
              >
                <Ticket className="h-3 w-3" /> #{conversation.ticket.number}
              </Link>
            )}
            <Badge variant={isAssignedToMe ? "success" : "secondary"} className="h-8 text-[10px]">
              {isAssignedToMe ? "Assigned to you" : conversation.assignee?.name ?? "Unassigned"}
            </Badge>
            <Button
              size="sm"
              variant={isClosed ? "outline" : "brand"}
              className="h-8 px-3 text-xs"
              onClick={handleToggleStatus}
              disabled={busy}
            >
              {isClosed ? "Reopen" : "Resolve"}
            </Button>
            {!isAssignedToMe && (
              <Button size="sm" variant="outline" className="h-8 px-3 text-xs" onClick={handleAssignToMe} disabled={busy}>
                Assign to me
              </Button>
            )}
          </div>
        }
      />

      {toast && (
        <div
          className={cn(
            "fixed bottom-6 right-6 z-50 rounded-lg px-4 py-2.5 text-sm font-medium text-white shadow-lg",
            toast.kind === "success" ? "bg-success" : "bg-destructive"
          )}
        >
          {toast.text}
        </div>
      )}

      {/* Chat on the left, visitor intelligence panel on the right */}
      <div className={cn("grid gap-5", showVisitorPanel ? "lg:grid-cols-[minmax(0,1fr)_320px]" : "lg:grid-cols-[minmax(0,1fr)_320px]")}>
        {/* Visitor info panel — right side */}
        <Card className={cn(
          "order-2 h-[calc(100vh-13rem)] flex-col overflow-hidden shadow-sm",
          showVisitorPanel ? "flex" : "hidden"
        )}>
          <div className="border-b border-border bg-secondary/40 p-4">
            <div className="flex items-center gap-3">
              {getVisitorAvatar(conversation.visitor)}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{visitorName}</p>
                <p className="truncate text-xs text-muted-foreground">{visitorEmail}</p>
              </div>
              <button
                type="button"
                className="rounded-md p-1.5 text-muted-foreground hover:bg-muted lg:hidden"
                onClick={() => setShowVisitorPanel(false)}
                aria-label="Hide visitor panel"
              >
                <PanelRightClose className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto">
            {/* Key facts — mirrors the SalesIQ-style visitor dossier */}
            <div className="space-y-3 p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <UserRound className="h-3.5 w-3.5" /> Type
                </span>
                <Badge variant="secondary" className="text-[10px]">{visitorType}</Badge>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Globe className="h-3.5 w-3.5" /> Source
                </span>
                <span className="flex items-center gap-1 text-xs text-foreground">
                  <Monitor className="h-3 w-3" /> <Smartphone className="h-3 w-3" /> <Globe className="h-3 w-3 text-info" />
                  <span className="ml-1 truncate">{sourceLabel ?? "Direct"}</span>
                </span>
              </div>
              <ContextRow icon={ShieldCheck} label="IP address" value={conversation.visitor?.ipAddress} mono />
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className={cn("h-2 w-2 rounded-full", isVisitorOnline ? "bg-success" : "bg-border")} />
                <span>{conversation.visitor?.lastSeenAt ? new Date(conversation.visitor.lastSeenAt).toLocaleString() : "—"}</span>
              </div>
              <ContextRow icon={CornerDownLeft} label="Chat initiated page" value={pathOf(context?.landingPage)} href={context?.landingPage} />
              <ContextRow icon={Globe} label="Current Page" value={pathOf(context?.currentUrl)} href={context?.currentUrl} />
              <ContextRow icon={MousePointerClick} label="Referrer" value={hostOf(context?.referrer)} />
              <ContextRow icon={Eye} label="Page views" value={context?.pageViews != null ? String(context.pageViews) : null} />
              {context?.visitDurationMs != null && (
                <ContextRow icon={Clock} label="Time on page" value={`${Math.round(context.visitDurationMs / 1000)}s`} />
              )}
              <ContextRow icon={Monitor} label="Device" value={[conversation.visitor?.device, context?.screen].filter(Boolean).join(" · ") || conversation.visitor?.browser || null} />
              <ContextRow icon={Languages} label="Language" value={context?.language ?? null} />
              <ContextRow icon={MapPin} label="Location" value={[conversation.visitor?.city, conversation.visitor?.country].filter(Boolean).join(", ") || null} />
              {planTier && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground">Plan</span>
                  <Badge variant="outline" className="text-[10px]">{planTier}</Badge>
                </div>
              )}
              {leadScore != null && (
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <TrendingUp className="h-3.5 w-3.5" /> Lead score
                  </span>
                  <span className="text-xs font-semibold text-foreground">{leadScore}</span>
                </div>
              )}
              {opportunity && (
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Target className="h-3.5 w-3.5" /> Opportunity
                  </span>
                  <span className="max-w-[160px] truncate text-xs text-foreground">{opportunity}</span>
                </div>
              )}
              {conversation.visitor?.sessionId && (
                <ContextRow icon={Clock} label="Session" value={conversation.visitor.sessionId.slice(0, 8) + "…"} mono />
              )}
            </div>

            <Collapsible title="Conversation info" defaultOpen>
              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between"><span className="text-muted-foreground">Status</span><span>{conversation.conversation.status}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Started</span><span>{formatRelative(conversation.visitor?.lastSeenAt ?? new Date())}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Messages</span><span>{messageList.filter((m) => m.authorType !== "system").length}</span></div>
              </div>
            </Collapsible>
            <Collapsible title="Recent chats">
              <p className="text-xs text-muted-foreground">No prior chats recorded.</p>
            </Collapsible>
            <Collapsible title="Notes">
              <p className="text-xs text-muted-foreground">No notes yet. Add context for your team.</p>
            </Collapsible>

            <div className="space-y-2 p-4">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Actions</p>
              {routingHint && (
                <div className="rounded-lg border border-primary/20 bg-primary/5 p-2.5">
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold text-primary">
                    <Route className="h-3.5 w-3.5" /> Suggested routing
                  </p>
                  <p className="mt-1 text-[11px] text-foreground">
                    {routingHint.departmentName ?? routingHint.departmentId}
                  </p>
                  <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
                    Matched on transcript keywords. Converting tags the ticket and pre-selects a matching department
                    when it exists.
                  </p>
                </div>
              )}
              <div className="flex flex-col gap-2">
                <Button variant="outline" size="sm" className="w-full justify-start text-left" onClick={handleCopyTranscript}>
                  <Copy className="h-4 w-4 mr-2" /> Copy transcript
                </Button>
                {!conversation.ticket && (
                  <Button variant="outline" size="sm" className="w-full justify-start text-left" onClick={handleConvert} disabled={busy}>
                    <Ticket className="h-4 w-4 mr-2" /> Convert to ticket
                  </Button>
                )}
              </div>
            </div>
          </div>
        </Card>

        {/* Chat window — left side */}
        <Card className="flex h-[calc(100vh-13rem)] flex-col overflow-hidden shadow-sm lg:order-1">
          <div className="flex items-center justify-between gap-3 border-b border-border bg-card p-4">
            <div className="flex min-w-0 items-center gap-3">
              {getVisitorAvatar(conversation.visitor)}
              <div className="min-w-0">
                <h3 className="truncate text-sm font-semibold">{visitorName}</h3>
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span className={cn("h-2 w-2 rounded-full", isVisitorOnline ? "bg-success" : "bg-border")} />
                  {isVisitorOnline ? "Online" : "Offline"} · {conversation.conversation.status}
                  {live && <span className="ml-1 inline-flex items-center gap-0.5 text-[10px] text-success"><span className="h-1 w-1 rounded-full bg-success" />live</span>}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {!conversation.ticket && (
                <Button variant="outline" size="sm" className="h-8 px-2.5 text-xs" onClick={handleConvert} disabled={busy}>
                  <Ticket className="h-3.5 w-3.5" />
                </Button>
              )}
              <Button variant="outline" size="sm" className="h-8 px-2.5 text-xs" onClick={handleCopyTranscript}>
                <Copy className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-8 px-2.5 text-xs"
                onClick={() => setShowVisitorPanel((s) => !s)}
                aria-label="Toggle visitor panel"
                title="Toggle visitor panel"
              >
                {showVisitorPanel ? <PanelRightClose className="h-3.5 w-3.5" /> : <PanelRightOpen className="h-3.5 w-3.5" />}
              </Button>
            </div>
          </div>

          <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto bg-secondary/20 p-4">
            {messageList.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-secondary">
                  <Mail className="h-6 w-6 text-muted-foreground/60" />
                </div>
                <p className="mt-3 text-sm font-medium">No messages yet</p>
                <p className="mt-1 text-xs text-muted-foreground">Send the first message to start the conversation.</p>
              </div>
            ) : (
              messageList.map((m) =>
                m.authorType === "system" ? (
                  <div key={m.id} className="flex items-center justify-center py-1 text-center text-[10px] text-muted-foreground">
                    {m.body}
                  </div>
                ) : (
                  <div
                    key={m.id}
                    className={cn("flex items-end gap-2", m.authorType === "agent" ? "justify-end" : "justify-start")}
                  >
                    {m.authorType !== "agent" && getVisitorAvatar(conversation.visitor)}
                    <div className={messageBubbleClass(m.authorType)}>
                      <p className="whitespace-pre-wrap">{m.body}</p>
                      <p
                        className={cn(
                          "mt-1 text-[10px]",
                          m.authorType === "agent" ? "text-white/70" : "text-muted-foreground"
                        )}
                      >
                        {m.authorName} · {formatRelative(m.createdAt)}
                      </p>
                      {m.isInternal && (
                        <span className="mt-1 block text-[10px] font-medium text-warning/60">Internal note</span>
                      )}
                    </div>
                    {m.authorType === "agent" && (
                      <Avatar className="h-7 w-7">
                        <AvatarFallback className="bg-primary text-[10px] text-white">
                          {m.authorName ? m.authorName.charAt(0).toUpperCase() : "A"}
                        </AvatarFallback>
                      </Avatar>
                    )}
                  </div>
                )
              )
            )}
            {/* Visitor typing indicator */}
            {visitorTyping && (
              <div className="flex items-end gap-2">
                {getVisitorAvatar(conversation.visitor)}
                <div className="inline-flex items-center gap-1 rounded-2xl rounded-bl-sm border border-border bg-card px-3.5 py-2.5 shadow-sm">
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground" />
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:150ms]" />
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:300ms]" />
                </div>
              </div>
            )}
          </div>

          {showCopilot && (
            <div className="border-t border-border bg-secondary/30 px-4 py-2.5">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <Sparkles className="h-3 w-3 text-primary" /> KB co-pilot
                  {copilotLoading && <Loader2 className="h-3 w-3 animate-spin" />}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setCopilotDismissed(true);
                    setCopilotSuggestions([]);
                  }}
                  className="rounded p-0.5 text-muted-foreground hover:bg-muted"
                  aria-label="Dismiss suggestions"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {copilotSuggestions.length === 0 ? (
                <p className="text-[11px] text-muted-foreground">Searching the knowledge base for your draft...</p>
              ) : (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {copilotSuggestions.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => useSuggestion(s)}
                      className="w-64 shrink-0 rounded-lg border border-border bg-card p-2.5 text-left shadow-xs transition-colors hover:border-primary/40 hover:bg-primary/5"
                    >
                      <p className="flex items-center gap-1.5 truncate text-[11px] font-semibold text-foreground">
                        <BookOpen className="h-3 w-3 shrink-0 text-primary" /> {s.title}
                      </p>
                      <p className="mt-1 max-h-[2.7em] overflow-hidden text-[10px] leading-relaxed text-muted-foreground">
                        {s.excerpt}
                      </p>
                      <p className="mt-1.5 text-[10px] font-medium text-primary">Use article</p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <form
            onSubmit={handleSend}
            className={cn("bg-card p-4", showCopilot ? "" : "border-t border-border")}
          >
            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder={isClosed ? "Conversation is resolved — reopen to reply" : "Type a message…"}
                value={inputValue}
                onChange={(e) => {
                  setInputValue(e.target.value);
                  if (e.target.value.trim()) pingAgentTyping();
                }}
                disabled={isClosed}
                className="h-10 flex-1 rounded-lg border border-input bg-secondary/40 px-3 text-sm placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary disabled:cursor-not-allowed disabled:opacity-60"
              />
              <Button type="submit" variant="brand" className="h-10 w-10 shrink-0" disabled={!inputValue.trim() || isClosed}>
                <Send className="h-4 w-4" />
              </Button>
            </div>
          </form>
        </Card>
      </div>

      {showCsat && (
        <div className="fixed bottom-6 right-6 z-50 rounded-lg bg-secondary/80 p-4 text-sm max-w-xs">
          <p className="font-medium text-foreground mb-2">How would you rate your experience?</p>
          <div className="flex gap-1">
            {[1, 2, 3, 4, 5].map((rating) => (
              <button
                key={rating}
                type="button"
                className={cn(
                  "rounded-full px-3 py-1.5 text-[10px] font-medium",
                  rating <= 3 ? "text-destructive bg-destructive/20" : "text-foreground bg-secondary/20",
                  "hover:bg-secondary"
                )}
                onClick={() => handleCsat(rating)}
              >
                {"★".repeat(rating)} {"★".repeat(5 - rating)}
                <span className="sr-only">{rating}/5</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            className="mt-2 rounded-md px-3 py-1.5 text-[10px] font-medium text-secondary hover:bg-secondary"
            onClick={() => setShowCsat(false)}
          >
            Skip
          </button>
        </div>
      )}
    </div>
  );
}