"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  cn,
  formatRelative,
  PRIORITY_LABELS,
  ticketNumber,
} from "@/lib/utils";
import {
  Envelope,
  Clock,
  PaperPlaneTilt,
  Check,
  Copy,
  ArrowsLeftRight,
  Ticket,
  Globe,
  ArrowElbowDownLeft,
  Flag,
  Eye,
  DeviceMobile,
  MapPin,
  Desktop,
  Translate,
  TrendUp,
  Target,
  CaretDown,
  CaretRight,
  User,
  CursorClick,
  ShieldCheck,
  SidebarSimple as PanelRightClose,
  SidebarSimple as PanelRightOpen,
  X,
  Path,
  CircleNotch,
  BookOpen,
  Pen,
  Phone,
  PhoneSlash,
  Microphone,
  MicrophoneSlash,
  PhoneIncoming,
  ArrowBendUpLeft,
  GitFork,
  Lock,
} from "@phosphor-icons/react/ssr";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/page-header";
import { AvailabilityMenu } from "@/components/availability-menu";
import { CannedShortcutMenu } from "@/components/canned-shortcut-menu";
import {
  applyCannedReply,
  autoExpandShortcut,
  filterCannedReplies,
  findSlashCommand,
  renderMessageTemplate,
  type CannedShortcutItem,
} from "@/lib/canned-shortcuts";
import { inferDepartmentHint, DEFAULT_ROUTING_RULES } from "@/lib/chat-routing";
import { useVoiceCall, type CallSignal } from "@/lib/use-voice-call";
import { startRingtone } from "@/lib/ringtone";
import { api } from "@/lib/api-client";

type ReplyPreview = {
  id: string;
  authorType: string;
  authorName: string;
  body: string;
  isInternal?: boolean;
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
  replyToMessageId?: string | null;
  replyTo?: ReplyPreview | null;
  pending?: boolean;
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
    priority: string | null;
    ticketId: string | null;
    visitorId: string;
    forkedFromConversationId?: string | null;
    forkedFromMessageId?: string | null;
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
  /** ArrowBendUpLeft suggestions are enabled for this workspace and the agent may use them. */
  aiEnabled?: boolean;
  /** Active staff members offered in the transfer dialog. */
  agents?: Array<{ id: string; name: string }>;
  /** Canned replies expandable via `/shortcut` in the composer. */
  cannedReplies?: CannedShortcutItem[];
};

function getVisitorAvatar(visitor: Conversation["visitor"]) {
  return (
    <Avatar className="h-9 w-9">
      <AvatarFallback>
        {visitor?.name ? visitor.name.charAt(0).toUpperCase() : "V"}
      </AvatarFallback>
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
            className={cn(
              "block truncate text-xs text-foreground hover:text-primary hover:underline",
              mono && "font-mono",
            )}
            title={href}
          >
            {value}
          </a>
        ) : (
          <span
            className={cn(
              "block truncate text-xs text-foreground",
              mono && "font-mono",
            )}
            title={value}
          >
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
        {open ? (
          <CaretDown className="h-3.5 w-3.5 text-muted-foreground" />
        ) : (
          <CaretRight className="h-3.5 w-3.5 text-muted-foreground" />
        )}
      </button>
      {open && <div className="space-y-1.5 px-4 pb-4">{children}</div>}
    </div>
  );
}

function formatCallTime(total: number): string {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function messageBubbleClass(authorType: Message["authorType"]) {
  return cn(
    "max-w-[80%] break-words rounded-2xl px-3.5 py-2 text-sm",
    authorType === "agent"
      ? "rounded-br-sm bg-primary text-primary-foreground"
      : authorType === "system"
        ? "rounded-none bg-transparent text-transparent"
        : "rounded-bl-sm border border-border bg-card text-foreground",
  );
}

export function ChatWindow({
  conversation: initialConversation,
  messages: initialMessages,
  currentUser,
  aiEnabled = false,
  agents = [],
  cannedReplies = [],
}: ChatWindowProps) {
  const router = useRouter();
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState("");
  const [aiDraft, setAiDraft] = useState<{
    draft: string;
    sources: Array<{ id: string; title: string }>;
    mode: string;
  } | null>(null);
  const [conversation, setConversation] = useState(initialConversation);
  const [messageList, setMessageList] = useState<Message[]>(initialMessages);
  const [inputValue, setInputValue] = useState("");
  const [inputCaret, setInputCaret] = useState(0);
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const chatInputRef = useRef<HTMLInputElement>(null);
  const [isInternalNote, setIsInternalNote] = useState(false);
  const [replyTarget, setReplyTarget] = useState<Message | null>(null);
  const [forking, setForking] = useState(false);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [visitorTyping, setVisitorTyping] = useState(false);
  const [live, setLive] = useState(false);
  const [toast, setToast] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);
  const [showVisitorPanel, setShowVisitorPanel] = useState(true);
  // Locale and timezone are only known in the browser; delay absolute time
  // rendering until after hydration so the markup matches the server.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastMessageIdRef = useRef<string | null>(
    initialMessages.at(-1)?.id ?? null,
  );
  const lastAgentTypingPingRef = useRef(0);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const callSignalRef = useRef<(signal: CallSignal) => void>(() => {});
  const callSeqRef = useRef(0);
  const activeCallIdRef = useRef<string | null>(null);

  const showToast = useCallback((kind: "success" | "error", text: string) => {
    setToast({ kind, text });
    setTimeout(() => setToast(null), 3000);
  }, []);

  const dispatchCallSignal = useCallback(
    (signal: CallSignal) => {
      if (signal.seq && signal.seq > callSeqRef.current)
        callSeqRef.current = signal.seq;
      // Round-robin: only the targeted agent rings for visitor-initiated calls.
      if (
        signal.action === "invite" &&
        signal.from === "visitor" &&
        signal.targetUserId &&
        signal.targetUserId !== currentUser.id
      ) {
        return;
      }
      callSignalRef.current(signal);
    },
    [currentUser.id],
  );

  const sendCallSignal = useCallback(
    (signal: CallSignal) =>
      fetch(
        `/api/chat/conversations/${initialConversation.conversation.id}/call`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(signal),
        },
      )
        .then(() => undefined)
        .catch(() => undefined),
    [initialConversation.conversation.id],
  );

  const voiceCall = useVoiceCall({
    role: "agent",
    sendSignal: sendCallSignal,
    currentUserId: currentUser.id,
  });
  callSignalRef.current = voiceCall.handleSignal;
  activeCallIdRef.current = voiceCall.callId;
  // Sequence numbers are per call, so reset the cursor when a new call starts.
  useEffect(() => {
    callSeqRef.current = 0;
  }, [voiceCall.callId]);
  const handleCallSignal = voiceCall.handleSignal;
  const acceptVoiceCall = voiceCall.acceptCall;

  useEffect(() => {
    if (voiceCall.error) showToast("error", voiceCall.error);
  }, [voiceCall.error, showToast]);

  // Accepting an incoming call from the dashboard ringer navigates here with
  // ?call=<id>&accept=1. Wait for the conversation SSE to be live, then join.
  const [pendingCallId, setPendingCallId] = useState<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const callId = params.get("call");
    if (!callId || params.get("accept") !== "1") return;
    setPendingCallId(callId);
    params.delete("call");
    params.delete("accept");
    const qs = params.toString();
    window.history.replaceState(
      {},
      "",
      `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`,
    );
  }, []);

  // Ring while an incoming call is waiting for this agent's answer.
  useEffect(() => {
    if (voiceCall.phase !== "incoming" || pendingCallId) return;
    return startRingtone();
  }, [voiceCall.phase, pendingCallId]);

  useEffect(() => {
    if (!live || !pendingCallId) return;
    const callId = pendingCallId;
    setPendingCallId(null);
    void handleCallSignal({
      action: "invite",
      callId,
      conversationId: initialConversation.conversation.id,
      from: "visitor",
    }).then(() => acceptVoiceCall());
  }, [
    live,
    pendingCallId,
    handleCallSignal,
    acceptVoiceCall,
    initialConversation.conversation.id,
  ]);

  // Catch up on any signaling messages missed while SSE was connecting or
  // reconnecting. Polls only during the brief outgoing/connecting window.
  useEffect(() => {
    const activeCallId = voiceCall.callId;
    if (!activeCallId) return;
    if (voiceCall.phase !== "connecting" && voiceCall.phase !== "outgoing")
      return;
    let stopped = false;
    const convId = initialConversation.conversation.id;
    const sync = async () => {
      try {
        const res = await fetch(
          `/api/chat/conversations/${convId}/call?callId=${encodeURIComponent(activeCallId)}&after=${callSeqRef.current}`,
        );
        if (!res.ok || stopped) return;
        const data = (await res.json()) as { signals?: CallSignal[] };
        for (const signal of data.signals ?? []) {
          if (stopped) return;
          dispatchCallSignal(signal);
        }
      } catch {
        /* transient; next tick retries */
      }
    };
    void sync();
    const timer = setInterval(sync, 2000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [
    voiceCall.callId,
    voiceCall.phase,
    initialConversation.conversation.id,
    dispatchCallSignal,
  ]);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messageList]);

  async function generateAiDraft() {
    setAiBusy(true);
    setAiError("");
    try {
      const res = await api(
        `/api/ai/chat/${conversation.conversation.id}/reply`,
        {
          method: "POST",
          body: { draft: inputValue.trim() || undefined },
        },
      );
      setAiDraft({
        draft: res.draft ?? "",
        sources: res.sources ?? [],
        mode: res.mode ?? "",
      });
    } catch (e: any) {
      setAiError(e?.message ?? "Could not draft a reply");
    } finally {
      setAiBusy(false);
    }
  }

  // Real-time updates via Server-Sent Events. Falls back to slow polling if SSE drops.
  useEffect(() => {
    const convId = conversation.conversation.id;
    let cancelled = false;
    let es: EventSource | null = null;
    let reconnect: ReturnType<typeof setTimeout> | null = null;
    let streamLive = false;

    const refreshMessages = async () => {
      try {
        const res = await fetch(
          `/api/chat/conversations/${convId}/messages?limit=200`,
        );
        if (res.ok && !cancelled) {
          const data = await res.json();
          const raw: Message[] = data.messages ?? [];
          const seen = new Set<string>();
          const fresh = raw.filter((m) =>
            seen.has(m.id) ? false : (seen.add(m.id), true),
          );
          const lastId = fresh.at(-1)?.id ?? null;
          if (lastId && lastId !== lastMessageIdRef.current) {
            lastMessageIdRef.current = lastId;
            setMessageList((prev) => {
              const pending = prev.filter((m) => m.pending);
              if (pending.length === 0) return fresh;
              const merged = fresh.slice();
              for (const p of pending) {
                const landed = merged.some(
                  (m) =>
                    m.id === p.id ||
                    (m.authorType === p.authorType &&
                      m.body === p.body &&
                      m.isInternal === p.isInternal &&
                      (m.replyToMessageId ?? null) ===
                        (p.replyToMessageId ?? null)),
                );
                if (!landed) merged.push(p);
              }
              return merged;
            });
          }
        }
      } catch {
        /* ignore transient errors */
      }
    };

    const connect = () => {
      if (cancelled) return;
      es = new EventSource(`/api/chat/conversations/${convId}/stream`);

      es.addEventListener("ready", () => {
        if (cancelled) return;
        streamLive = true;
        setLive(true);
        // Catch up on any message sent before this connection (or while it was
        // reconnecting); the server replays buffered events too.
        void refreshMessages();
        // Replay any call signals that arrived before this stream was live.
        const activeCallId = activeCallIdRef.current;
        if (activeCallId) {
          fetch(
            `/api/chat/conversations/${convId}/call?callId=${encodeURIComponent(activeCallId)}&after=${callSeqRef.current}`,
          )
            .then((res) => (res.ok ? res.json() : null))
            .then((data: { signals?: CallSignal[] } | null) => {
              if (cancelled || !data?.signals) return;
              for (const signal of data.signals) dispatchCallSignal(signal);
            })
            .catch(() => {});
        }
      });

      es.addEventListener("message", (e) => {
        if (cancelled) return;
        try {
          const msg = JSON.parse((e as MessageEvent).data) as Message;
          setMessageList((prev) => {
            if (prev.some((m) => m.id === msg.id)) return prev;
            // Swap in the server message for the matching optimistic bubble.
            const pendingIndex =
              msg.authorType === "agent"
                ? prev.findIndex(
                    (m) =>
                      m.pending &&
                      m.body === msg.body &&
                      m.isInternal === msg.isInternal &&
                      (m.replyToMessageId ?? null) ===
                        (msg.replyToMessageId ?? null),
                  )
                : -1;
            if (pendingIndex >= 0) {
              const next = prev.slice();
              next[pendingIndex] = msg;
              return next;
            }
            return [...prev, msg];
          });
          lastMessageIdRef.current = msg.id;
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
            if (typingTimeoutRef.current)
              clearTimeout(typingTimeoutRef.current);
            typingTimeoutRef.current = setTimeout(
              () => setVisitorTyping(false),
              6500,
            );
          }
        } catch {
          /* ignore */
        }
      });

      es.addEventListener("conversation", (e) => {
        if (cancelled) return;
        try {
          const data = JSON.parse((e as MessageEvent).data) as {
            status?: string;
            priority?: string;
            assigneeId?: string | null;
          };
          setConversation((prev) => {
            const next = { ...prev.conversation };
            let changed = false;
            if (data.status) {
              next.status = data.status;
              changed = true;
            }
            if (data.priority) {
              next.priority = data.priority;
              changed = true;
            }
            if (data.assigneeId !== undefined) {
              next.assigneeId = data.assigneeId;
              changed = true;
            }
            return changed ? { ...prev, conversation: next } : prev;
          });
        } catch {
          /* ignore */
        }
      });

      es.addEventListener("call", (e) => {
        if (cancelled) return;
        try {
          const signal = JSON.parse((e as MessageEvent).data) as CallSignal;
          dispatchCallSignal(signal);
        } catch {
          /* ignore malformed signaling payloads */
        }
      });

      es.onerror = () => {
        streamLive = false;
        setLive(false);
        es?.close();
        es = null;
        // Reconnect quickly; ready triggers a message catch-up and the server
        // replays anything buffered since the last event id.
        if (!cancelled) reconnect = setTimeout(connect, 1000);
      };
    };

    connect();
    // Safety net only while the stream is down, plus an immediate catch-up
    // when the agent returns to the tab.
    const fallback = setInterval(() => {
      if (!streamLive) void refreshMessages();
    }, 8000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshMessages();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);

    return () => {
      cancelled = true;
      es?.close();
      if (reconnect) clearTimeout(reconnect);
      clearInterval(fallback);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    };
  }, [conversation.conversation.id, dispatchCallSignal]);

  // ... rest of the component

  const patchConversation = async (
    body: Record<string, unknown>,
    successText: string,
  ) => {
    setBusy(true);
    try {
      const res = await fetch(
        `/api/chat/conversations/${conversation.conversation.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (!res.ok) throw new Error("Request failed");
      const data = await res.json().catch(() => ({}));
      setConversation((prev) => ({
        ...prev,
        conversation: {
          ...prev.conversation,
          status:
            (data.conversation?.status as string) ??
            (typeof body.status === "string"
              ? body.status
              : prev.conversation.status),
          priority:
            (data.conversation?.priority as string | undefined) ??
            (typeof body.priority === "string"
              ? body.priority
              : prev.conversation.priority),
          assigneeId:
            "assigneeId" in body
              ? (body.assigneeId as string | null)
              : prev.conversation.assigneeId,
        },
        assignee:
          "assigneeId" in body && body.assigneeId === currentUser.id
            ? { name: currentUser.name }
            : prev.assignee,
      }));
      showToast("success", successText);
      // Resolving or ending a conversation returns the agent to the chat inbox.
      const status =
        (data.conversation?.status as string | undefined) ??
        (body.status as string | undefined);
      if (status === "resolved" || status === "closed") {
        router.push("/dashboard/chat");
        router.refresh();
      }
    } catch {
      showToast("error", "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleAssignToMe = () =>
    patchConversation({ assigneeId: currentUser.id }, "Assigned to you.");

  const handleToggleStatus = () => {
    const next =
      conversation.conversation.status === "open" ||
      conversation.conversation.status === "pending"
        ? "resolved"
        : "open";
    patchConversation(
      { status: next },
      next === "resolved" ? "Conversation resolved." : "Conversation reopened.",
    );
  };

  const handlePriorityChange = (priority: string) =>
    patchConversation({ priority }, "Priority updated.");

  const handleConvert = async () => {
    setBusy(true);
    try {
      const res = await fetch(
        `/api/chat/conversations/${conversation.conversation.id}/convert`,
        { method: "POST" },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok)
        throw new Error((data?.error as string) ?? "Conversion failed");
      setConversation((prev) => ({
        ...prev,
        conversation: { ...prev.conversation, ticketId: data.ticket.id },
        ticket: { number: data.ticket.number, id: data.ticket.id },
      }));
      const hint = (
        data.ticket.metadata as { routingHint?: string | null } | null
      )?.routingHint;
      showToast(
        "success",
        `Converted to ticket #${data.ticket.number}${hint ? ` · routing hint: ${hint}` : ""}.`,
      );
    } catch (e: any) {
      showToast("error", e.message ?? "Conversion failed.");
    } finally {
      setBusy(false);
    }
  };

  const [showTransferDialog, setShowTransferDialog] = useState(false);
  const [transferTarget, setTransferTarget] = useState<string | null>(null);
  const [showForkDialog, setShowForkDialog] = useState(false);
  const [forkTargetAgentId, setForkTargetAgentId] = useState<string | null>(null);
  const [forkTargetAgentName, setForkTargetAgentName] = useState<string | null>(null);

  const handleTransferChat = async (targetAssigneeId: string) => {
    setShowTransferDialog(false);
    setTransferTarget(null);
    setBusy(true);
    try {
      const res = await fetch(
        `/api/chat/conversations/${conversation.conversation.id}/transfer`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ assigneeId: targetAssigneeId }),
        },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok)
        throw new Error((data?.error as string) ?? "Failed to transfer chat.");
      showToast("success", "Chat transferred.");
      // Refresh the conversation data from the API response
      setConversation((prev) => ({
        ...prev,
        conversation: {
          ...prev.conversation,
          assigneeId: data.conversation?.assigneeId ?? targetAssigneeId,
          status: data.conversation?.status ?? prev.conversation.status,
        },
      }));
    } catch (e: any) {
      showToast("error", e.message ?? "Failed to transfer chat.");
    } finally {
      setBusy(false);
    }
  };

  // patchConversation already surfaces success and error toasts.
  const handleEndChat = () =>
    patchConversation({ status: "closed" }, "Chat ended.");

  const handleCopyTranscript = async () => {
    const transcript = messageList
      .filter((m) => m.authorType !== "system")
      .map(
        (m) =>
          `[${new Date(m.createdAt).toLocaleTimeString()}] ${m.authorName}: ${m.body}`,
      )
      .join("\n");
    try {
      await navigator.clipboard.writeText(transcript);
      showToast("success", "Transcript copied to clipboard.");
    } catch {
      showToast("error", "Could not copy transcript.");
    }
  };

  const handleFork = async (messageId?: string) => {
    if (forking) return;
    setForking(true);
    try {
      const res = await fetch(
        `/api/chat/conversations/${conversation.conversation.id}/fork`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(messageId ? { messageId } : {}),
        },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? "Failed to fork chat.");
      const forkedId = data?.conversation?.id as string | undefined;
      if (!forkedId) throw new Error("Failed to fork chat.");
      router.push(`/dashboard/chat/${forkedId}`);
    } catch (e: any) {
      showToast("error", e?.message ?? "Failed to fork chat.");
      setForking(false);
    }
  };

  const handleForkChat = async (assigneeId: string) => {
    if (forking) return;
    setForking(true);
    try {
      const res = await fetch(
        `/api/chat/conversations/${conversation.conversation.id}/fork`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messageId: undefined,
            assigneeId,
          }),
        },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? "Failed to fork chat.");
      const forkedId = data?.conversation?.id as string | undefined;
      if (!forkedId) throw new Error("Failed to fork chat.");
      router.push(`/dashboard/chat/${forkedId}`);
    } catch (e: any) {
      showToast("error", e?.message ?? "Failed to fork chat.");
      setForking(false);
    }
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    const body = inputValue.trim();
    if (!body || sendingRef.current) return;
    const target = replyTarget;
    sendingRef.current = true;
    setSending(true);
    const tempId = `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const optimistic: Message = {
      id: tempId,
      createdAt: new Date(),
      tenantId: "",
      authorType: "agent",
      authorId: currentUser.id,
      authorName: currentUser.name,
      body,
      isInternal: isInternalNote,
      conversationId: conversation.conversation.id,
      replyToMessageId: target?.id ?? null,
      replyTo: target
        ? {
            id: target.id,
            authorType: target.authorType,
            authorName: target.authorName,
            body: target.body,
            isInternal: target.isInternal,
          }
        : null,
      pending: true,
    };
    setInputValue("");
    setReplyTarget(null);
    setMessageList((prev) => [...prev, optimistic]);
    fetch(`/api/chat/conversations/${conversation.conversation.id}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        authorType: "agent",
        authorId: currentUser.id,
        authorName: currentUser.name,
        body,
        isInternal: optimistic.isInternal,
        replyToMessageId: target?.id ?? undefined,
      }),
    })
      .then(async (r) => {
        const data = await r.json().catch(() => null);
        if (!r.ok) throw new Error(data?.error ?? "Failed to send message.");
        return data as { message?: Message };
      })
      .then((data) => {
        const message = data.message;
        if (!message) throw new Error("Failed to send message.");
        setMessageList((prev) => {
          const withoutTemp = prev.filter((m) => m.id !== tempId);
          return withoutTemp.some((m) => m.id === message.id)
            ? withoutTemp
            : [...withoutTemp, message];
        });
        lastMessageIdRef.current = message.id;
      })
      .catch((err: any) => {
        setMessageList((prev) => prev.filter((m) => m.id !== tempId));
        setInputValue((prev) => prev || body);
        if (target) setReplyTarget((prev) => prev ?? target);
        showToast("error", err?.message ?? "Failed to send message.");
      })
      .finally(() => {
        sendingRef.current = false;
        setSending(false);
      });
  };

  // Signal the widget that the agent is typing (throttled)
  const pingAgentTyping = () => {
    const now = Date.now();
    if (now - lastAgentTypingPingRef.current < 1800) return;
    lastAgentTypingPingRef.current = now;
    fetch(`/api/chat/conversations/${conversation.conversation.id}/typing`, {
      method: "POST",
    }).catch(() => {});
  };

  // Visitor context (stored in visitor.metadata.context)
  const meta = conversation.visitor?.metadata ?? null;
  const context = meta?.context ?? null;
  const hostOf = (url?: string | null) => {
    if (!url) return null;
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return url;
    }
  };
  const pathOf = (url?: string | null) => {
    if (!url) return null;
    try {
      const u = new URL(url);
      return `${u.hostname.replace(/^www\./, "")}${u.pathname}`;
    } catch {
      return url;
    }
  };
  // A returning visitor has prior page views or a previous session; otherwise New.
  const visitorType =
    (context?.pageViews ?? 0) > 1 ? "Returning Visitor" : "New Visitor";
  const leadScore = meta?.leadScore ?? null;
  const opportunity = meta?.opportunity ?? null;
  const planTier = meta?.planTier ?? null;
  const sourceLabel = meta?.source ?? hostOf(context?.referrer);

  const isVisitorOnline = conversation.visitor?.lastSeenAt
    ? new Date(conversation.visitor.lastSeenAt).getTime() >
      Date.now() - 5 * 60 * 1000
    : false;

  const visitorName = conversation.visitor?.name ?? "Visitor";
  const visitorEmail =
    conversation.visitor?.email ??
    conversation.visitor?.sessionId ??
    "Chat session";
  const isClosed =
    conversation.conversation.status === "resolved" ||
    conversation.conversation.status === "closed";
  const isAssignedToMe =
    conversation.conversation.assigneeId === currentUser.id;

  // Skill-based routing hint preview (same pure rules the conversion service uses).
  const transcript = messageList
    .filter((m) => m.authorType !== "system")
    .map((m) => `${m.authorName}: ${m.body}`)
    .join("\n");
  const routingHint = conversation.ticket
    ? null
    : inferDepartmentHint(transcript, DEFAULT_ROUTING_RULES);

  const actionButtonClass =
    "inline-flex h-7 w-7 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-50";
  const messageActions = (m: Message) => (
    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
      {!m.pending && !m.isInternal && (
        <button
          type="button"
          className={actionButtonClass}
          onClick={() => setReplyTarget(m)}
          title="Reply to this message"
          aria-label={`Reply to message from ${m.authorName}`}
        >
          <ArrowBendUpLeft className="h-3.5 w-3.5" />
        </button>
      )}
      {!m.pending && (
        <button
          type="button"
          className={actionButtonClass}
          onClick={() => void handleFork(m.id)}
          disabled={forking}
          title="Fork chat from this message"
          aria-label={`Fork chat from message by ${m.authorName}`}
        >
          <GitFork className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );

  // Resolve canned-reply placeholders for this conversation before matching
  // and inserting them.
  const cannedTemplateContext = {
    "customer.name": conversation.visitor?.name?.trim() || "there",
    "customer.email": conversation.visitor?.email ?? "",
    "agent.name": currentUser.name,
    "user.name": currentUser.name,
    "ticket.number":
      conversation.ticket?.number != null
        ? ticketNumber(conversation.ticket.number)
        : "",
    "ticket.subject": conversation.conversation.subject ?? "",
    "ticket.status":
      STATUS_LABEL[conversation.conversation.status] ??
      conversation.conversation.status,
    "ticket.priority":
      PRIORITY_LABELS[conversation.conversation.priority ?? ""] ??
      (conversation.conversation.priority ?? ""),
  };
  const cannedReplyItems: CannedShortcutItem[] = cannedReplies.map((c) => ({
    ...c,
    body: renderMessageTemplate(c.body, cannedTemplateContext),
  }));

  // `/` canned-reply shortcuts in the chat composer.
  const slashToken = slashDismissed
    ? null
    : findSlashCommand(inputValue, inputCaret);
  const slashMatches = slashToken
    ? filterCannedReplies(cannedReplyItems, slashToken.query)
    : [];
  const slashActive =
    slashMatches.length > 0 ? Math.min(slashIndex, slashMatches.length - 1) : 0;

  function focusChatInputAt(caret: number) {
    requestAnimationFrame(() => {
      const el = chatInputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(caret, caret);
      setInputCaret(caret);
    });
  }

  function pickCanned(item: CannedShortcutItem) {
    if (!slashToken) return;
    const next = applyCannedReply(inputValue, slashToken, item.body);
    setInputValue(next.value);
    setInputCaret(next.caret);
    setSlashDismissed(false);
    setSlashIndex(0);
    focusChatInputAt(next.caret);
  }

  function handleChatInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const next = e.target.value;
    const caret = e.target.selectionStart ?? next.length;
    setSlashDismissed(false);
    setSlashIndex(0);
    const expanded = autoExpandShortcut(cannedReplyItems, next, caret);
    if (expanded) {
      setInputValue(expanded.value);
      setInputCaret(expanded.caret);
      focusChatInputAt(expanded.caret);
      return;
    }
    setInputValue(next);
    setInputCaret(caret);
    if (next.trim()) pingAgentTyping();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <Button variant="ghost" size="icon" className="h-8 w-8" asChild>
              <Link href="/dashboard/chat" aria-label="Back to inbox">
                <ArrowsLeftRight className="h-4 w-4" />
              </Link>
            </Button>
            <span className="min-w-0 break-words">Chat · {visitorName}</span>
          </span>
        }
        subtitle={visitorEmail}
        action={
          <div className="flex max-w-full flex-wrap items-center gap-2">
            <AvailabilityMenu compact />
            <select
              value={conversation.conversation.priority ?? "medium"}
              onChange={(e) => void handlePriorityChange(e.target.value)}
              disabled={busy}
              aria-label="Chat priority"
              title="Chat priority"
              className="h-8 rounded-md border border-border bg-card px-2 text-[10px] font-medium text-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-60"
            >
              {Object.entries(PRIORITY_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <Badge
              variant={
                STATUS_VARIANT[conversation.conversation.status] ?? "outline"
              }
              className="h-8 text-[10px]"
            >
              {STATUS_LABEL[conversation.conversation.status]}
            </Badge>
            {conversation.conversation.offline && (
              <Badge
                variant="outline"
                className="h-8 text-[10px] border-warning/20 bg-warning/10 text-warning"
              >
                Offline message
              </Badge>
            )}
            {conversation.conversation.csatRating != null && (
              <span
                className="inline-flex h-8 items-center gap-0.5 rounded-md border border-warning/20 bg-warning/10 px-2.5 text-xs font-medium text-warning"
                title={
                  conversation.conversation.csatComment ||
                  `Rated ${conversation.conversation.csatRating}/5`
                }
              >
                <span>{"★".repeat(conversation.conversation.csatRating)}</span>
                <span className="text-warning/40">
                  {"☆".repeat(5 - conversation.conversation.csatRating)}
                </span>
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
            <Badge
              variant={isAssignedToMe ? "success" : "secondary"}
              className="h-8 text-[10px]"
            >
              {isAssignedToMe
                ? "Assigned to you"
                : (conversation.assignee?.name ?? "Unassigned")}
            </Badge>
            <Button
              size="sm"
              variant="outline"
              className="h-8 px-3 text-xs"
              onClick={() => void handleFork()}
              disabled={busy || forking}
              title="Fork this chat into a new conversation with the transcript so far"
            >
              <GitFork className="mr-1.5 h-3.5 w-3.5" />{" "}
              {forking ? "Forking…" : "Fork"}
            </Button>
            <Button
              size="sm"
              variant={isClosed ? "outline" : "brand"}
              className="h-8 px-3 text-xs"
              onClick={handleToggleStatus}
              disabled={busy}
            >
              {isClosed ? "Reopen" : "Resolve"}
            </Button>
            {conversation.ticket ? (
              <Button
                size="sm"
                variant="outline"
                className="h-8 px-3 text-xs"
                onClick={() => router.push("/dashboard/chat")}
                title="Back to inbox"
              >
                Inbox
              </Button>
            ) : (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 px-3 text-xs"
                  onClick={handleAssignToMe}
                  disabled={busy}
                >
                  Assign to me
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 px-3 text-xs"
                  onClick={() => setShowTransferDialog(true)}
                  disabled={busy}
                  title="Transfer chat"
                >
                  Transfer
                </Button>
                {agents.length > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 px-3 text-xs"
                    onClick={() => setShowForkDialog(true)}
                    disabled={busy || forking}
                    title="Fork chat into new conversation"
                  >
                    {forking ? "Forking…" : "Fork"}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="destructive"
                  className="h-8 px-3 text-xs"
                  onClick={handleEndChat}
                  disabled={busy}
                  title="End chat"
                >
                  End
                </Button>
              </>
            )}
          </div>
        }
      />

      {toast && (
        <div
          className={cn(
            "fixed bottom-6 right-6 z-50 rounded-md px-4 py-2.5 text-sm font-medium text-primary-foreground shadow-lg",
            toast.kind === "success" ? "bg-success" : "bg-destructive",
          )}
        >
          {toast.text}
        </div>
      )}

      {/* Chat on the left, visitor intelligence panel on the right */}
      <div
        className={cn(
          "grid gap-5",
          showVisitorPanel
            ? "lg:grid-cols-[minmax(0,1fr)_320px]"
            : "lg:grid-cols-[minmax(0,1fr)_320px]",
        )}
      >
        {/* Visitor info panel - right side */}
        <Card
          className={cn(
            "order-2 h-[clamp(24rem,calc(100dvh_-_13rem),64rem)] flex-col overflow-hidden",
            showVisitorPanel ? "flex" : "hidden",
          )}
        >
          <div className="border-b border-border bg-secondary/40 p-4">
            <div className="flex items-center gap-3">
              {getVisitorAvatar(conversation.visitor)}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{visitorName}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {visitorEmail}
                </p>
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
            {/* Key facts from visitor context */}
            <div className="space-y-3 p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <User className="h-3.5 w-3.5" /> Type
                </span>
                <Badge variant="secondary" className="text-[10px]">
                  {visitorType}
                </Badge>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Globe className="h-3.5 w-3.5" /> Source
                </span>
                <span className="flex items-center gap-1 text-xs text-foreground">
                  <Desktop className="h-3 w-3" />{" "}
                  <DeviceMobile className="h-3 w-3" />{" "}
                  <Globe className="h-3 w-3 text-info" />
                  <span className="ml-1 truncate">
                    {sourceLabel ?? "Direct"}
                  </span>
                </span>
              </div>
              <ContextRow
                icon={ShieldCheck}
                label="IP address"
                value={conversation.visitor?.ipAddress}
                mono
              />
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span
                  className={cn(
                    "h-2 w-2 rounded",
                    isVisitorOnline ? "bg-success" : "bg-border",
                  )}
                />
                <span>
                  {mounted && conversation.visitor?.lastSeenAt
                    ? new Date(conversation.visitor.lastSeenAt).toLocaleString()
                    : " -"}
                </span>
              </div>
              <ContextRow
                icon={ArrowElbowDownLeft}
                label="Chat initiated page"
                value={pathOf(context?.landingPage)}
                href={context?.landingPage}
              />
              <ContextRow
                icon={Globe}
                label="Current Page"
                value={pathOf(context?.currentUrl)}
                href={context?.currentUrl}
              />
              <ContextRow
                icon={CursorClick}
                label="Referrer"
                value={hostOf(context?.referrer)}
              />
              <ContextRow
                icon={Eye}
                label="Page views"
                value={
                  context?.pageViews != null ? String(context.pageViews) : null
                }
              />
              {context?.visitDurationMs != null && (
                <ContextRow
                  icon={Clock}
                  label="Time on page"
                  value={`${Math.round(context.visitDurationMs / 1000)}s`}
                />
              )}
              <ContextRow
                icon={Desktop}
                label="Device"
                value={
                  [conversation.visitor?.device, context?.screen]
                    .filter(Boolean)
                    .join(" ·") ||
                  conversation.visitor?.browser ||
                  null
                }
              />
              <ContextRow
                icon={Translate}
                label="Language"
                value={context?.language ?? null}
              />
              <ContextRow
                icon={MapPin}
                label="Location"
                value={
                  [conversation.visitor?.city, conversation.visitor?.country]
                    .filter(Boolean)
                    .join(",") || null
                }
              />
              {planTier && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground">Plan</span>
                  <Badge variant="outline" className="text-[10px]">
                    {planTier}
                  </Badge>
                </div>
              )}
              {leadScore != null && (
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <TrendUp className="h-3.5 w-3.5" /> Lead score
                  </span>
                  <span className="text-xs font-semibold text-foreground">
                    {leadScore}
                  </span>
                </div>
              )}
              {opportunity && (
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Target className="h-3.5 w-3.5" /> Opportunity
                  </span>
                  <span className="max-w-[160px] truncate text-xs text-foreground">
                    {opportunity}
                  </span>
                </div>
              )}
              {conversation.visitor?.sessionId && (
                <ContextRow
                  icon={Clock}
                  label="Session"
                  value={conversation.visitor.sessionId.slice(0, 8) + "…"}
                  mono
                />
              )}
            </div>

            <Collapsible title="Conversation info" defaultOpen>
              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Status</span>
                  <span>{conversation.conversation.status}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Started</span>
                  <span suppressHydrationWarning>
                    {formatRelative(
                      conversation.visitor?.lastSeenAt ?? new Date(),
                    )}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Messages</span>
                  <span>
                    {
                      messageList.filter((m) => m.authorType !== "system")
                        .length
                    }
                  </span>
                </div>
              </div>
            </Collapsible>
            <Collapsible title="Recent chats">
              <p className="text-xs text-muted-foreground">
                No prior chats recorded.
              </p>
            </Collapsible>
            <Collapsible title="Notes">
              <p className="text-xs text-muted-foreground">
                No notes yet. Add context for your team.
              </p>
            </Collapsible>

            <div className="space-y-2 p-4">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Actions
              </p>
              {routingHint && (
                <div className="rounded-lg border border-primary/20 bg-primary/5 p-2.5">
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold text-primary">
                    <Path className="h-3.5 w-3.5" /> Suggested routing
                  </p>
                  <p className="mt-1 text-[11px] text-foreground">
                    {routingHint.departmentName ?? routingHint.departmentId}
                  </p>
                  <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
                    Matched on transcript keywords. Converting tags the ticket
                    and pre-selects a matching department when it exists.
                  </p>
                </div>
              )}
              <div className="flex flex-col gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full justify-start text-left"
                  onClick={handleCopyTranscript}
                >
                  <Copy className="h-4 w-4 mr-2" /> Copy transcript
                </Button>
                {!conversation.ticket && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full justify-start text-left"
                    onClick={handleConvert}
                    disabled={busy}
                  >
                    <Ticket className="h-4 w-4 mr-2" /> Convert to ticket
                  </Button>
                )}
              </div>
            </div>
          </div>
        </Card>

        {/* Chat window - left side */}
        <Card className="flex h-[clamp(24rem,calc(100dvh_-_13rem),64rem)] flex-col overflow-hidden lg:order-1">
          <div className="flex items-center justify-between gap-3 border-b border-border bg-card p-4">
            <div className="flex min-w-0 items-center gap-3">
              {getVisitorAvatar(conversation.visitor)}
              <div className="min-w-0">
                <h3 className="truncate text-sm font-semibold">
                  {visitorName}
                </h3>
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span
                    className={cn(
                      "h-2 w-2 rounded",
                      isVisitorOnline ? "bg-success" : "bg-border",
                    )}
                  />
                  {isVisitorOnline ? "Online" : "Offline"} ·{" "}
                  {conversation.conversation.status}
                  {live && (
                    <span className="ml-1 inline-flex items-center gap-0.5 text-[10px] text-success">
                      <span className="h-1 w-1 rounded-full bg-success" />
                      live
                    </span>
                  )}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="h-8 px-2.5 text-xs"
                onClick={() => void voiceCall.startCall()}
                disabled={isClosed || voiceCall.phase !== "idle"}
                aria-label="Start voice call"
                title={
                  isClosed
                    ? "Reopen the conversation to call"
                    : "Start a free internet voice call"
                }
              >
                <Phone className="h-3.5 w-3.5" />
              </Button>
              {!conversation.ticket && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 px-2.5 text-xs"
                  onClick={handleConvert}
                  disabled={busy}
                >
                  <Ticket className="h-3.5 w-3.5" />
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                className="h-8 px-2.5 text-xs"
                onClick={handleCopyTranscript}
              >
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
                {showVisitorPanel ? (
                  <PanelRightClose className="h-3.5 w-3.5" />
                ) : (
                  <PanelRightOpen className="h-3.5 w-3.5" />
                )}
              </Button>
            </div>
          </div>



          <div
            ref={scrollRef}
            className="flex-1 space-y-4 overflow-y-auto bg-secondary/20 p-4"
          >
            {messageList.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-secondary">
                  <Envelope className="h-6 w-6 text-muted-foreground/60" />
                </div>
                <p className="mt-3 text-sm font-medium">No messages yet</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Send the first message to start the conversation.
                </p>
              </div>
            ) : (
              messageList.map((m) =>
                m.authorType === "system" ? (
                  <div
                    key={m.id}
                    className="flex items-center justify-center py-1 text-center text-[10px] text-muted-foreground"
                  >
                    {m.body}
                  </div>
                ) : (
                  <div
                    key={m.id}
                    className={cn(
                      "group flex items-end gap-2",
                      m.authorType === "agent"
                        ? "justify-end"
                        : "justify-start",
                    )}
                  >
                    {m.authorType !== "agent" &&
                      getVisitorAvatar(conversation.visitor)}
                    {m.authorType === "agent" && messageActions(m)}
                    <div className={messageBubbleClass(m.authorType)}>
                      {m.replyTo && (
                        <div
                          className={cn(
                            "mb-1.5 rounded-lg border-l-2 px-2 py-1 text-[11px] leading-snug",
                            m.authorType === "agent"
                              ? "border-white/60 bg-white/10 text-white/85"
                              : "border-primary/50 bg-primary/[0.06] text-muted-foreground",
                          )}
                        >
                          <span className="block font-medium">
                            {m.replyTo.authorName}
                          </span>
                          <span className="block max-h-8 overflow-hidden whitespace-pre-wrap break-words">
                            {m.replyTo.body}
                          </span>
                        </div>
                      )}
                      <p className="whitespace-pre-wrap">{m.body}</p>
                      <p
                        suppressHydrationWarning
                        className={cn(
                          "mt-1 text-[10px]",
                          m.authorType === "agent"
                            ? "text-white/70"
                            : "text-muted-foreground",
                        )}
                      >
                        {m.authorName} · {formatRelative(m.createdAt)}
                      </p>
                      {m.isInternal && (
                        <span
                          className={cn(
                            "mt-1.5 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold",
                            m.authorType === "agent"
                              ? "bg-white/20 text-white"
                              : "bg-warning/15 text-warning",
                          )}
                        >
                          <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                          Internal note
                        </span>
                      )}
                    </div>
                    {m.authorType !== "agent" && messageActions(m)}
                    {m.authorType === "agent" && (
                      <Avatar className="h-7 w-7">
                        <AvatarFallback className="bg-primary text-[10px] text-primary-foreground">
                          {m.authorName
                            ? m.authorName.charAt(0).toUpperCase()
                            : "A"}
                        </AvatarFallback>
                      </Avatar>
                    )}
                  </div>
                ),
              )
            )}
            {/* Visitor typing indicator */}
            {visitorTyping && (
              <div className="flex items-end gap-2">
                {getVisitorAvatar(conversation.visitor)}
                <div className="inline-flex items-center gap-1 rounded-2xl rounded-bl-sm border border-border bg-card px-3.5 py-2.5">
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground" />
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:150ms]" />
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:300ms]" />
                </div>
              </div>
            )}
          </div>

          {aiEnabled && (aiDraft || aiError) && (
            <div className="border-t border-border bg-primary/[0.03] px-4 py-2.5">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <Pen className="h-3 w-3 text-primary" /> Suggested reply
                  <span className="font-normal normal-case tracking-normal">
                    suggestion only - review before sending
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAiDraft(null);
                    setAiError("");
                  }}
                  className="rounded p-0.5 text-muted-foreground hover:bg-muted"
                  aria-label="Dismiss suggestion"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {aiError ? (
                <p
                  className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                  role="alert"
                >
                  {aiError}
                </p>
              ) : aiDraft ? (
                <div className="rounded-lg border border-border bg-card p-3">
                  <p className="whitespace-pre-wrap text-sm leading-relaxed">
                    {aiDraft.draft}
                  </p>
                  {aiDraft.sources.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {aiDraft.sources.map((s) => (
                        <span
                          key={s.id}
                          className="inline-flex max-w-full items-center gap-1 truncate rounded border border-border bg-muted/50 px-2 py-0.5 text-[10px] text-muted-foreground"
                        >
                          <BookOpen className="h-2.5 w-2.5 shrink-0 text-primary" />{" "}
                          {s.title}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="mt-2 flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="brand"
                      className="h-8 text-xs"
                      onClick={() => {
                        setInputValue(aiDraft.draft);
                        setAiDraft(null);
                      }}
                    >
                      <Check className="h-3.5 w-3.5" /> Use draft
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-8 text-xs"
                      onClick={() => setAiDraft(null)}
                    >
                      Dismiss
                    </Button>
                    <span className="ml-auto text-[10px] uppercase tracking-wide text-muted-foreground">
                      {aiDraft.mode === "mock"
                        ? "Local preview"
                        : "Suggested draft"}
                    </span>
                  </div>
                </div>
              ) : null}
            </div>
          )}

          {showTransferDialog && (
            <div className="border-t border-border bg-secondary/30 px-4 py-2.5">
              <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                Transfer chat to
              </p>
              <div className="mt-2 flex items-center gap-2">
                <select
                  value={transferTarget ?? ""}
                  onChange={(e) => setTransferTarget(e.target.value || null)}
                  className="h-9 flex-1 rounded-lg border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                  aria-label="Choose an agent to transfer this chat to"
                >
                  <option value="">Select an agent</option>
                  {agents
                    .filter((a) => a.id !== currentUser.id)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                </select>
                <Button
                  type="button"
                  size="sm"
                  variant="brand"
                  className="h-9 px-3 text-xs"
                  disabled={!transferTarget || busy}
                  onClick={() =>
                    transferTarget && handleTransferChat(transferTarget)
                  }
                >
                  Transfer
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-9 px-3 text-xs"
                  onClick={() => {
                    setShowTransferDialog(false);
                    setTransferTarget(null);
                  }}
                >
                  Cancel
                </Button>
              </div>
              {agents.filter((a) => a.id !== currentUser.id).length === 0 && (
                <p className="mt-2 text-xs text-muted-foreground">
                  No other agents are available in this workspace.
                </p>
              )}
            </div>
          )}

          {showForkDialog && (
            <div className="border-t border-border bg-secondary/30 px-4 py-2.5">
              <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                Fork chat into new conversation
              </p>
              <div className="mt-2 flex items-center gap-2">
                <select
                  value={forkTargetAgentId ?? ""}
                  onChange={(e) => {
                    setForkTargetAgentId(e.target.value || null);
                    setForkTargetAgentName(
                      agents.find((a) => a.id === (e.target.value || null))?.name ?? ""
                    );
                  }}
                  className="h-9 flex-1 rounded-lg border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                  aria-label="Choose an agent to fork this chat with"
                >
                  <option value="">Select an agent</option>
                  {agents
                    .filter((a) => a.id !== currentUser.id)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                </select>
                {forkTargetAgentName && (
                  <span className="text-xs text-muted-foreground">{forkTargetAgentName}</span>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="brand"
                  className="h-9 px-3 text-xs"
                  disabled={!forkTargetAgentId || busy || forking}
                  onClick={() => handleForkChat(forkTargetAgentId ?? "")}
                >
                  Fork
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-9 px-3 text-xs"
                  onClick={() => {
                    setShowForkDialog(false);
                    setForkTargetAgentId(null);
                    setForkTargetAgentName(null);
                  }}
                >
                  Cancel
                </Button>
              </div>
              {agents.filter((a) => a.id !== currentUser.id).length === 0 && (
                <p className="mt-2 text-xs text-muted-foreground">
                  No other agents are available in this workspace.
                </p>
              )}
            </div>
          )}

          <form
            onSubmit={handleSend}
            className={cn(
              "bg-card p-4",
              aiEnabled && (aiDraft || aiError) ? "" : "border-t border-border",
            )}
          >
            {replyTarget && (
              <div className="mb-2 flex items-start justify-between gap-2 rounded-lg border border-border bg-secondary/40 px-3 py-2 text-xs">
                <div className="min-w-0">
                  <span className="block font-medium text-foreground">
                    Replying to {replyTarget.authorName}
                  </span>
                  <span className="block max-h-8 overflow-hidden whitespace-pre-wrap break-words text-muted-foreground">
                    {replyTarget.body}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyTarget(null)}
                  className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-label="Cancel reply"
                  title="Cancel reply"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <CannedShortcutMenu
                  items={slashMatches}
                  activeIndex={slashActive}
                  onPick={pickCanned}
                  onHover={setSlashIndex}
                />
                <input
                  ref={chatInputRef}
                  type="text"
                  placeholder={
                    isClosed
                      ? "Conversation is resolved. Reopen it to reply."
                      : "Type a message. Type / for canned replies."
                  }
                  value={inputValue}
                  onChange={handleChatInputChange}
                  onSelect={(e) =>
                    setInputCaret(e.currentTarget.selectionStart ?? 0)
                  }
                  onKeyDown={(e) => {
                    if (
                      slashMatches.length === 0 ||
                      e.metaKey ||
                      e.ctrlKey ||
                      e.altKey
                    )
                      return;
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setSlashIndex(
                        (slashActive + 1) % slashMatches.length,
                      );
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setSlashIndex(
                        (slashActive - 1 + slashMatches.length) %
                          slashMatches.length,
                      );
                    } else if (e.key === "Enter" || e.key === "Tab") {
                      e.preventDefault();
                      pickCanned(slashMatches[slashActive]);
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setSlashDismissed(true);
                    }
                  }}
                  disabled={isClosed}
                  className="h-10 w-full rounded-lg border border-input bg-secondary/40 px-3 text-sm placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary disabled:cursor-not-allowed disabled:opacity-60"
                />
              </div>
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={isInternalNote}
                  onChange={(e) => setIsInternalNote(e.target.checked)}
                />
                Internal note (staff only)
              </label>
              {aiEnabled && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-10 w-10 shrink-0"
                  onClick={() => void generateAiDraft()}
                  disabled={isClosed || aiBusy}
                  aria-label="Suggest a reply"
                  title="Suggest a reply"
                >
                  {aiBusy ? (
                    <CircleNotch className="h-4 w-4 animate-spin" />
                  ) : (
                    <Pen className="h-4 w-4 text-primary" />
                  )}
                </Button>
              )}
              <Button
                type="submit"
                variant="brand"
                className="h-10 w-10 shrink-0"
                disabled={!inputValue.trim() || isClosed || sending}
              >
                <PaperPlaneTilt className="h-4 w-4" />
              </Button>
            </div>
          </form>
        </Card>
      </div>

      <audio ref={voiceCall.remoteAudioRef} autoPlay />

      {voiceCall.phase !== "idle" && (
        <div
          role="dialog"
          aria-label="Voice call"
          className="fixed bottom-6 left-6 z-50 w-72 overflow-hidden rounded-2xl border border-border/80 bg-card shadow-[var(--shadow-xl)] animate-scale-in"
        >
          <div className="flex items-center gap-3 border-b border-border/70 bg-secondary/40 px-4 py-3">
            <span
              className={cn(
                "flex h-10 w-10 shrink-0 items-center justify-center rounded-full",
                voiceCall.phase === "incoming"
                  ? "bg-success/15 text-success"
                  : voiceCall.phase === "active"
                    ? "bg-primary/10 text-primary"
                    : "bg-warning/15 text-warning",
              )}
            >
              {voiceCall.phase === "incoming" ? (
                <PhoneIncoming className="h-4 w-4 animate-pulse" />
              ) : (
                <Phone
                  className={cn(
                    "h-4 w-4",
                    voiceCall.phase !== "active" && "animate-pulse",
                  )}
                />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">
                {voiceCall.phase === "incoming"
                  ? "Incoming voice call"
                  : voiceCall.phase === "outgoing"
                    ? "Calling…"
                    : voiceCall.phase === "connecting"
                      ? "Connecting…"
                      : "Voice call in progress"}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {voiceCall.phase === "active"
                  ? `${formatCallTime(voiceCall.seconds)} · ${visitorName}`
                  : visitorName}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-center gap-2 px-4 py-3">
            {voiceCall.phase === "incoming" ? (
              <>
                <Button
                  size="sm"
                  variant="brand"
                  className="h-9 flex-1"
                  onClick={() => void voiceCall.acceptCall()}
                >
                  <Phone className="h-3.5 w-3.5" /> Accept
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-9 flex-1 text-destructive"
                  onClick={voiceCall.declineCall}
                >
                  <PhoneSlash className="h-3.5 w-3.5" /> Decline
                </Button>
              </>
            ) : (
              <>
                {voiceCall.phase === "active" && (
                  <Button
                    size="sm"
                    variant={voiceCall.muted ? "brand" : "outline"}
                    className="h-9 w-9 p-0"
                    onClick={voiceCall.toggleMute}
                    aria-label={
                      voiceCall.muted ? "Unmute microphone" : "Mute microphone"
                    }
                    title={voiceCall.muted ? "Unmute" : "Mute"}
                  >
                    {voiceCall.muted ? (
                      <MicrophoneSlash className="h-4 w-4" />
                    ) : (
                      <Microphone className="h-4 w-4" />
                    )}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="destructive"
                  className="h-9 flex-1"
                  onClick={voiceCall.hangup}
                >
                  <PhoneSlash className="h-3.5 w-3.5" />
                  {voiceCall.phase === "outgoing" ? "Cancel" : "End call"}
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
