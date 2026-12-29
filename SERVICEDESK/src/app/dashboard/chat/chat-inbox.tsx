"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import {
  MagnifyingGlass,
  Chat as MessageSquare,
  Ticket,
  Lightning,
  Circle,
} from "@phosphor-icons/react/ssr";
import { AvailabilityMenu } from "@/components/availability-menu";
import { TYPING_INDICATOR_MS } from "@/lib/chat-stream";

type Conversation = {
  conversation: {
    id: string;
    status: string;
    ticketId: string | null;
    visitorId: string;
    assigneeId: string | null;
    subject: string | null;
  };
  visitorName: string | null;
  visitorEmail: string | null;
  visitorSession: string | null;
  assigneeName: string | null;
  ticketNumber: number | null;
};

const STATUS_VARIANT: Record<
  string,
  | "default"
  | "secondary"
  | "success"
  | "warning"
  | "destructive"
  | "outline"
  | "ghost"
> = {
  open: "default",
  pending: "secondary",
  resolved: "success",
  closed: "outline",
};

type StatusTab = { key: string; label: string; variant?: string };

const STATUS_TABS: StatusTab[] = [
  { key: "open", label: "Open", variant: "primary" },
  { key: "pending", label: "Pending", variant: "secondary" },
  { key: "resolved", label: "Resolved", variant: "success" },
  { key: "closed", label: "Closed", variant: "outline" },
  { key: "all", label: "All", variant: "ghost" },
  { key: "missed", label: "Missed", variant: "destructive" },
  { key: "mine", label: "My assigned chats", variant: "primary" },
  { key: "active", label: "Active Chats", variant: "primary" },
  { key: "active-calls", label: "Active Calls", variant: "destructive" },
];

const FALLBACK_POLL_MS = 8000;

export function ChatInbox() {
  const searchParams = useSearchParams();
  const filter = searchParams.get("filter") ?? "";
  const filterKey =
    filter === "missed" ||
    filter === "active" ||
    filter === "active-calls" ||
    filter === "mine"
      ? filter
      : "";
  const status = searchParams.get("status") ?? "open";
  const search = searchParams.get("search") ?? "";

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchInput, setSearchInput] = useState(search);
  const [unreadCount, setUnreadCount] = useState(0);
  const [streamState, setStreamState] = useState<
    "connecting" | "live" | "polling"
  >("connecting");
  const [agentsOnline, setAgentsOnline] = useState<number | null>(null);
  const [onlineSessions, setOnlineSessions] = useState<Set<string>>(
    () => new Set(),
  );
  const [typing, setTyping] = useState<Record<string, true>>({});

  const loadRef = useRef<() => void>(() => {});
  const typingTimers = useRef<Map<string, number>>(new Map());

  const load = useCallback(() => {
    const params = new URLSearchParams();
    if (filterKey) {
      params.set("filter", filterKey);
    } else if (status !== "all") {
      params.set("status", status);
    }
    if (search) params.set("search", search);
    params.set("limit", "100");

    return fetch(`/api/chat/conversations?${params.toString()}`)
      .then((r) => r.json())
      .then((data: { conversations: Conversation[]; unreadCount?: number }) => {
        setConversations(data?.conversations ?? []);
        setUnreadCount(data?.unreadCount ?? 0);
      })
      .catch(() => {
        /* keep the last good list */
      });
  }, [status, search, filterKey]);

  useEffect(() => {
    loadRef.current = () => {
      void load();
    };
  }, [load]);

  useEffect(() => {
    setLoading(true);
    void load().finally(() => setLoading(false));
  }, [load]);

  // Real-time inbox: one SSE stream pushes conversation creates/updates,
  // message previews, typing, visitor presence and agent availability.
  // Falls back to a slow poll if the stream cannot connect.
  useEffect(() => {
    if (typeof EventSource === "undefined") {
      setStreamState("polling");
      const t = window.setInterval(() => loadRef.current(), FALLBACK_POLL_MS);
      return () => window.clearInterval(t);
    }

    let source: EventSource | null = null;
    let refetchTimer: number | null = null;
    let fallbackTimer: number | null = null;
    let connectedOnce = false;

    const scheduleRefetch = () => {
      if (refetchTimer !== null) return;
      refetchTimer = window.setTimeout(() => {
        refetchTimer = null;
        loadRef.current();
      }, 350);
    };

    const stopFallback = () => {
      if (fallbackTimer !== null) {
        window.clearInterval(fallbackTimer);
        fallbackTimer = null;
      }
    };
    const startFallback = () => {
      if (fallbackTimer !== null) return;
      fallbackTimer = window.setInterval(
        () => loadRef.current(),
        FALLBACK_POLL_MS,
      );
    };

    const markTyping = (conversationId: string) => {
      if (!conversationId) return;
      setTyping((prev) =>
        prev[conversationId] ? prev : { ...prev, [conversationId]: true },
      );
      const existing = typingTimers.current.get(conversationId);
      if (existing) window.clearTimeout(existing);
      const timer = window.setTimeout(() => {
        typingTimers.current.delete(conversationId);
        setTyping((prev) => {
          if (!prev[conversationId]) return prev;
          const next = { ...prev };
          delete next[conversationId];
          return next;
        });
      }, TYPING_INDICATOR_MS);
      typingTimers.current.set(conversationId, timer);
    };

    const parse = <T,>(e: Event): T | null => {
      try {
        return JSON.parse((e as MessageEvent).data) as T;
      } catch {
        return null;
      }
    };

    try {
      source = new EventSource("/api/chat/inbox/stream");

      source.onopen = () => {
        setStreamState("live");
        stopFallback();
      };

      source.onerror = () => {
        // EventSource reconnects on its own (with Last-Event-ID); keep data
        // fresh with a slow poll until it recovers.
        setStreamState("polling");
        startFallback();
      };

      source.addEventListener("ready", (e) => {
        const data = parse<{
          unreadCount?: number;
          agentsOnline?: number;
          activeSessions?: string[];
        }>(e);
        if (data) {
          if (typeof data.unreadCount === "number")
            setUnreadCount(data.unreadCount);
          if (typeof data.agentsOnline === "number")
            setAgentsOnline(data.agentsOnline);
          if (Array.isArray(data.activeSessions))
            setOnlineSessions(new Set(data.activeSessions));
        }
        setStreamState("live");
        // Catch up on anything created or updated while the stream was down.
        // The very first connect is already covered by the mount load above,
        // so skip the duplicate refetch there.
        if (connectedOnce) scheduleRefetch();
        connectedOnce = true;
      });

      source.addEventListener("conversation.created", () => {
        scheduleRefetch();
      });

      source.addEventListener("conversation.updated", (e) => {
        const data = parse<{ conversationId?: string }>(e);
        if (data?.conversationId) {
          setTyping((prev) => {
            if (!prev[data.conversationId as string]) return prev;
            const next = { ...prev };
            delete next[data.conversationId as string];
            return next;
          });
        }
        scheduleRefetch();
      });

      source.addEventListener("message", (e) => {
        const data = parse<{
          conversationId?: string;
          message?: { isInternal?: boolean };
        }>(e);
        if (data?.conversationId && !data.message?.isInternal) {
          setTyping((prev) => {
            if (!prev[data.conversationId as string]) return prev;
            const next = { ...prev };
            delete next[data.conversationId as string];
            return next;
          });
        }
        scheduleRefetch();
      });

      source.addEventListener("typing", (e) => {
        const data = parse<{ conversationId?: string; who?: string }>(e);
        // Inbox agents care about visitors typing (their own typing is local).
        if (data?.who === "visitor" && data.conversationId)
          markTyping(data.conversationId);
      });

      source.addEventListener("presence", (e) => {
        const data = parse<{ sessions?: string[] }>(e);
        if (Array.isArray(data?.sessions))
          setOnlineSessions(new Set(data.sessions));
      });

      source.addEventListener("agent.updated", (e) => {
        const data = parse<{ agentsOnline?: number }>(e);
        if (typeof data?.agentsOnline === "number")
          setAgentsOnline(data.agentsOnline);
      });
    } catch {
      setStreamState("polling");
      startFallback();
    }

    const onVisible = () => {
      if (document.visibilityState === "visible") scheduleRefetch();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);

    return () => {
      source?.close();
      if (refetchTimer !== null) window.clearTimeout(refetchTimer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      stopFallback();
      for (const timer of typingTimers.current.values())
        window.clearTimeout(timer);
      typingTimers.current.clear();
    };
  }, []);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Live Chat"
        subtitle={
          unreadCount > 0
            ? `${unreadCount} open conversation${unreadCount === 1 ? "" : "s"} need attention`
            : "Real-time conversations with your visitors."
        }
        action={
          <div className="flex items-center gap-2">
            <AvailabilityMenu />
            <Button
              variant="outline"
              size="sm"
              className="h-9 gap-1.5 px-3 text-xs"
              asChild
            >
              <Link href="/dashboard/chat/triggers" aria-label="Manage chat triggers">
                <Lightning className="h-3.5 w-3.5" /> Triggers
              </Link>
            </Button>
            <div className="relative">
              <MagnifyingGlass className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    const p = new URLSearchParams();
                    if (filterKey) p.set("filter", filterKey);
                    else if (status !== "open") p.set("status", status);
                    if (searchInput.trim()) p.set("search", searchInput.trim());
                    window.location.href = `/dashboard/chat?${p.toString()}`;
                  }
                }}
                placeholder="Search visitors…"
                aria-label="Search conversations"
                className="h-9 w-56 rounded-lg border border-border bg-card/70 pl-9 pr-3 text-sm placeholder:text-muted-foreground shadow-none focus:border-primary/60 focus:outline-none focus:ring-1 focus:ring-primary/25"
              />
            </div>
          </div>
        }
      />

      {/* Status tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {STATUS_TABS.map((tab) => {
          const isViewFilter =
            tab.key === "missed" ||
            tab.key === "active" ||
            tab.key === "active-calls" ||
            tab.key === "mine";
          const active = isViewFilter
            ? filterKey === tab.key
            : !filterKey && status === tab.key;
          const href =
            tab.key === "missed"
              ? `/dashboard/chat?filter=missed${search ? `&search=${encodeURIComponent(search)}` : ""}`
              : tab.key === "mine"
                ? `/dashboard/chat?filter=mine${search ? `&search=${encodeURIComponent(search)}` : ""}`
                : tab.key === "active"
                  ? `/dashboard/chat?filter=active${search ? `&search=${encodeURIComponent(search)}` : ""}`
                  : tab.key === "active-calls"
                    ? `/dashboard/chat?filter=active-calls${search ? `&search=${encodeURIComponent(search)}` : ""}`
                    : tab.key === "open"
                      ? `/dashboard/chat${search ? `?search=${encodeURIComponent(search)}` : ""}`
                      : `/dashboard/chat?status=${tab.key}${search ? `&search=${encodeURIComponent(search)}` : ""}`;
          return (
            <Link
              key={tab.key}
              href={href}
              className={cn(
                "shrink-0 rounded-full px-4 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
                active
                  ? `bg-${
                      tab.variant ?? "-muted"
                    }/10 text-${
                      tab.variant ?? "-muted"
                    } shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.15)]`
                  : `bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground`,
              )}
            >
              {tab.label}
            </Link>
          );
        })}
      </div>

      <div className="grid gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
        {/* Left: conversation list */}
        <Card className="overflow-hidden flex flex-col h-[clamp(24rem,calc(100dvh_-_13rem),64rem)]">
          <div className="flex items-center justify-between border-b border-divider bg-muted/35 px-4 py-3">
            <h3 className="flex items-center gap-2 font-display text-[1.05rem] font-normal tracking-[-0.01em]">
              Conversations
              <span
                title={
                  streamState === "live"
                    ? "Live updates connected"
                    : "Reconnecting - using a slow fallback poll"
                }
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                  streamState === "live"
                    ? "bg-status-resolved-soft text-status-resolved"
                    : "bg-status-pending-soft text-status-pending",
                )}
              >
                <span
                  className={cn(
                    "h-1.5 w-1.5 rounded-full",
                    streamState === "live"
                      ? "animate-pulse bg-status-resolved"
                      : "bg-status-pending",
                  )}
                />
                {streamState === "live" ? "Live" : "Reconnecting"}
              </span>
            </h3>
            <div className="flex items-center gap-2">
              {agentsOnline !== null && (
                <span
                  className="text-[10px] font-medium text-muted-foreground"
                  title="Agents currently available for chat"
                >
                  {agentsOnline} {agentsOnline === 1 ? "agent" : "agents"}{" "}
                  online
                </span>
              )}
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                {conversations.length}
              </span>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2">
            {loading ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                <p className="mt-3 text-xs text-muted-foreground">Loading…</p>
              </div>
            ) : conversations.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-card text-muted-foreground">
                  <MessageSquare className="h-5 w-5" weight="light" />
                </div>
                <p className="mt-3 font-display text-[1.1rem]">No conversations</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  All caught up - no chats here.
                </p>
              </div>
            ) : (
              <div className="space-y-1">
                {conversations.map((c) => {
                  const online =
                    !!c.visitorSession && onlineSessions.has(c.visitorSession);
                  const visiting = !!typing[c.conversation.id];
                  const statusVariant = STATUS_VARIANT[c.conversation.status] ?? "outline";
                  const statusColor = c.conversation.status;
                  return (
                    <Link
                      key={c.conversation.id}
                      href={`/dashboard/chat/${c.conversation.id}`}
                      className="group flex items-center gap-3 rounded-xl px-3 py-3 transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                      aria-label={`Conversation: ${c.visitorName ?? "unknown visitor"} — ${c.conversation.status}`}
                    >
                      <div className="relative shrink-0">
                        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
                          {c.visitorName
                            ? c.visitorName.charAt(0).toUpperCase()
                            : "V"}
                        </div>
                        <span
                          title={
                            online ? "Visitor online now" : "Visitor offline"
                          }
                          className={cn(
                            "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-card",
                            online
                              ? "bg-status-resolved"
                              : "bg-muted-foreground/40",
                          )}
                        />
                        {/* Priority badge for triage */}
                        {c.conversation.status === "open" && (
                          <span
                            className="absolute -bottom-0.5 -right-0.5 h-1 w-1 rounded-full bg-warning/20"
                          />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">
                          {c.visitorName ?? "Unknown visitor"}
                        </p>
                        {visiting ? (
                          <p className="truncate text-xs font-medium text-primary">
                            typing…
                          </p>
                        ) : (
                          <p className="truncate text-xs text-muted-foreground">
                            {c.visitorEmail ??
                              c.visitorSession ??
                              "Chat session"}
                          </p>
                        )}
                        <p className="truncate text-xs text-muted-foreground">
                          {c.assigneeName
                            ? `Attended by ${c.assigneeName}`
                            : "Unassigned"}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <Badge
                          variant={statusVariant}
                          className="h-5 px-1.5 text-[10px]"
                        >
                          {c.conversation.status}
                        </Badge>
                        {c.ticketNumber && (
                          <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
                            <Ticket className="h-3 w-3" /> #{c.ticketNumber}
                          </span>
                        )}
                        {/* Online indicator for triage */}
                        {online && (
                          <span
                            className="text-[10px] text-status-resolved font-medium"
                            title="Visitor currently online"
                          >
                            <Circle className="h-1 w-1 rounded-full bg-status-resolved" />
                          </span>
                        )}
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        </Card>

        {/* Right: empty state - detail page lives at /dashboard/chat/[id] */}
        <Card className="hidden h-[clamp(24rem,calc(100dvh_-_13rem),64rem)] items-center justify-center lg:flex">
          <div className="text-center">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-xl border border-brass/30 bg-card text-brass-text">
              <MessageSquare className="h-7 w-7" weight="light" />
            </div>
            <p className="mt-4 font-display text-[1.2rem] tracking-[-0.01em]">Select a conversation</p>
            <p className="mt-1 max-w-xs text-xs text-muted-foreground">
              Pick a chat from the list to start messaging the visitor.
            </p>
          </div>
        </Card>
      </div>
    </div>
  );
}
