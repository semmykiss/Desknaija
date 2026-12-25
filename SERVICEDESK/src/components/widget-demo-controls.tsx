"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  RotateCcw,
  MessageSquare,
  WifiOff,
  Star,
  UserCheck,
  Copy,
  Check,
  Radar,
  Inbox,
  Phone,
} from "lucide-react";

const SESSION_KEY = "desknaija_chat_session";

function readSessionId(): string {
  if (typeof window === "undefined") return "(loading)";
  try {
    return (
      window.localStorage.getItem(SESSION_KEY) ||
      "(not created yet - open the widget)"
    );
  } catch {
    return "(unavailable)";
  }
}

function useAgentPresence() {
  const [online, setOnline] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    async function poll() {
      try {
        const res = await fetch("/api/chat/widget/status");
        if (!res.ok) return;
        const data = (await res.json()) as { agentsOnline?: number };
        if (alive && typeof data.agentsOnline === "number")
          setOnline(data.agentsOnline);
      } catch {
        /* ignore */
      }
    }
    poll();
    const t = window.setInterval(poll, 15000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, []);
  return online;
}

export function OpenWidgetButton({ className }: { className?: string }) {
  function open() {
    const api = (window as unknown as { DeskNaijaChat?: { open: () => void } })
      .DeskNaijaChat;
    if (api?.open) api.open();
  }
  return (
    <button
      type="button"
      onClick={open}
      className={
        className ??
        "inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
      }
    >
      <MessageSquare className="h-4 w-4" /> Open chat
    </button>
  );
}

export function WidgetDemoControls() {
  const [sessionId, setSessionId] = useState<string>("(loading)");
  const [copied, setCopied] = useState(false);
  const agentsOnline = useAgentPresence();

  useEffect(() => {
    setSessionId(readSessionId());
  }, []);

  const refreshSession = useCallback(() => {
    setSessionId(readSessionId());
  }, []);

  function openWidget() {
    const api = (window as unknown as { DeskNaijaChat?: { open: () => void } })
      .DeskNaijaChat;
    if (api?.open) api.open();
    refreshSession();
  }

  function startVoiceCall() {
    const api = (
      window as unknown as {
        DeskNaijaChat?: { call?: () => void; open: () => void };
      }
    ).DeskNaijaChat;
    if (api?.call) api.call();
    else api?.open?.();
    refreshSession();
  }

  function resetSession() {
    try {
      window.localStorage.removeItem(SESSION_KEY);
      window.localStorage.removeItem("dc_visitor_name");
      window.localStorage.removeItem("dc_visitor_email");
      window.localStorage.removeItem("dc_prechat_skipped");
      window.sessionStorage.removeItem("dc_pageviews");
      window.sessionStorage.removeItem("dc_landing");
    } catch {
      /* ignore */
    }
    window.location.reload();
  }

  async function copySession() {
    try {
      await navigator.clipboard.writeText(sessionId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* ignore */
    }
  }

  return (
    <div className="rounded-xl border border-border bg-card p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">
            Test controls
          </h2>
          <p className="text-xs text-muted-foreground">
            These actions run in your browser against the loaded widget.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded border border-border px-2.5 py-1 text-xs text-muted-foreground">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              agentsOnline !== null && agentsOnline > 0
                ? "bg-success"
                : "bg-muted-foreground/50"
            }`}
          />
          {agentsOnline === null
            ? "Checking agents"
            : agentsOnline > 0
              ? `${agentsOnline} agent${agentsOnline === 1 ? "" : "s"} online`
              : "All agents offline"}
        </span>
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <button
          onClick={openWidget}
          className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
        >
          <MessageSquare className="h-3.5 w-3.5" /> Open widget
        </button>
        <button
          onClick={startVoiceCall}
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3.5 text-xs font-medium transition-colors hover:bg-muted/50"
        >
          <Phone className="h-3.5 w-3.5" /> Start voice call
        </button>
        <button
          onClick={refreshSession}
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3.5 text-xs font-medium transition-colors hover:bg-muted/50"
        >
          <Radar className="h-3.5 w-3.5" /> Refresh session ID
        </button>
        <button
          onClick={resetSession}
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3.5 text-xs font-medium transition-colors hover:bg-muted/50"
        >
          <RotateCcw className="h-3.5 w-3.5" /> Reset to a fresh visitor
        </button>
        <Link
          href="/dashboard/chat"
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3.5 text-xs font-medium transition-colors hover:bg-muted/50"
        >
          <Inbox className="h-3.5 w-3.5" /> Agent inbox
        </Link>
      </div>

      <div className="mt-4 rounded-lg border border-border bg-muted/40 p-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium text-muted-foreground">
            Current visitor session
          </p>
          <button
            onClick={copySession}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {copied ? (
              <Check className="h-3 w-3 text-success" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
        <p className="mt-1 break-all font-mono text-xs text-primary">
          {sessionId}
        </p>
      </div>

      <div className="mt-5 grid gap-2 text-xs sm:grid-cols-2">
        <Tip
          icon={<WifiOff className="h-3.5 w-3.5 text-warning" />}
          title="Offline mode"
        >
          Set all agents to Away/Offline in Agents, then reload. The widget
          shows the offline message.
        </Tip>
        <Tip icon={<Star className="h-3.5 w-3.5 text-warning" />} title="CSAT">
          Reply as an agent, then click Resolve. The visitor gets a star rating
          prompt.
        </Tip>
        <Tip
          icon={<UserCheck className="h-3.5 w-3.5 text-primary" />}
          title="Pre-chat form"
        >
          Reset to a fresh visitor to see the name and email step first.
        </Tip>
        <Tip
          icon={<Phone className="h-3.5 w-3.5 text-primary" />}
          title="Voice call"
        >
          Click Start voice call, then accept the call in the agent chat window.
        </Tip>
        <Tip
          icon={<MessageSquare className="h-3.5 w-3.5 text-primary" />}
          title="Visitor context"
        >
          After chatting, open the conversation in the agent inbox to see the
          visitor page, referrer and device.
        </Tip>
      </div>
    </div>
  );
}

function Tip({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex gap-2 rounded-lg border border-border bg-muted/40 p-2.5 text-muted-foreground">
      <span className="mt-0.5 shrink-0">{icon}</span>
      <span>
        <strong className="font-medium text-foreground">{title}:</strong>{" "}
        {children}
      </span>
    </div>
  );
}
