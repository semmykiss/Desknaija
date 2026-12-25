"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  RotateCcw,
  MessageSquare,
  ExternalLink,
  WifiOff,
  Star,
  UserCheck,
  Copy,
  Check,
  Radar,
  Inbox,
} from "lucide-react";

const SESSION_KEY = "desknaija_chat_session";

function readSessionId(): string {
  if (typeof window === "undefined") return "(loading…)";
  try {
    return window.localStorage.getItem(SESSION_KEY) || "(not created yet — open the widget)";
  } catch {
    return "(unavailable)";
  }
}

/** Live count of agents online for the demo tenant, via the widget's own status endpoint. */
function useAgentPresence() {
  const [online, setOnline] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    async function poll() {
      try {
        const res = await fetch("/api/chat/widget/status");
        if (!res.ok) return;
        const data = (await res.json()) as { agentsOnline?: number };
        if (alive && typeof data.agentsOnline === "number") setOnline(data.agentsOnline);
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

/** Hero CTA: opens the real embedded widget bubble. */
export function OpenWidgetButton({ className }: { className?: string }) {
  function open() {
    const api = (window as unknown as { DeskNaijaChat?: { open: () => void } }).DeskNaijaChat;
    if (api?.open) api.open();
  }
  return (
    <button
      type="button"
      onClick={open}
      className={
        className ??
        "gradient-brand inline-flex h-11 items-center gap-2 rounded-xl px-5 text-sm font-semibold text-white shadow-lg shadow-primary/25 transition hover:brightness-110"
      }
    >
      <MessageSquare className="h-4 w-4" /> Open the chat bubble
    </button>
  );
}

export function WidgetDemoControls() {
  const [sessionId, setSessionId] = useState<string>("(loading…)");
  const [copied, setCopied] = useState(false);
  const agentsOnline = useAgentPresence();

  useEffect(() => {
    setSessionId(readSessionId());
  }, []);

  const refreshSession = useCallback(() => {
    setSessionId(readSessionId());
  }, []);

  function openWidget() {
    const api = (window as unknown as { DeskNaijaChat?: { open: () => void } }).DeskNaijaChat;
    if (api?.open) api.open();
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
    <div className="surface-panel p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">
            <UserCheck className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-foreground">Test controls</h2>
            <p className="text-xs text-muted-foreground">Drive the widget from here — these actions run in your browser.</p>
          </div>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold ring-1 ring-inset ${
            agentsOnline === null
              ? "bg-muted text-muted-foreground ring-border"
              : agentsOnline > 0
                ? "bg-success/10 text-success ring-success/20"
                : "bg-warning/10 text-warning ring-warning/20"
          }`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${agentsOnline !== null && agentsOnline > 0 ? "bg-success" : "bg-warning"}`} />
          {agentsOnline === null ? "Checking agents…" : agentsOnline > 0 ? `${agentsOnline} agent${agentsOnline === 1 ? "" : "s"} online` : "All agents offline"}
        </span>
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <button
          onClick={openWidget}
          className="gradient-brand inline-flex h-9 items-center gap-2 rounded-lg px-3.5 text-xs font-semibold text-white shadow-md shadow-primary/25 transition hover:brightness-110"
        >
          <MessageSquare className="h-3.5 w-3.5" /> Open widget
        </button>
        <button
          onClick={refreshSession}
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3.5 text-xs font-semibold text-foreground/80 transition hover:bg-muted/40"
        >
          <Radar className="h-3.5 w-3.5" /> Refresh session ID
        </button>
        <button
          onClick={resetSession}
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3.5 text-xs font-semibold text-foreground/80 transition hover:bg-muted/40"
        >
          <RotateCcw className="h-3.5 w-3.5" /> Reset to a fresh visitor
        </button>
        <Link
          href="/dashboard/chat"
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3.5 text-xs font-semibold text-foreground/80 transition hover:bg-muted/40"
        >
          <Inbox className="h-3.5 w-3.5" /> Agent inbox
        </Link>
      </div>

      <div className="mt-4 rounded-xl border border-border bg-muted/40 p-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70">Current visitor session</p>
          <button
            onClick={copySession}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground transition hover:bg-muted hover:text-foreground"
          >
            {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
        <p className="mt-1 break-all font-mono text-xs text-primary">{sessionId}</p>
      </div>

      <div className="mt-4 grid gap-2 text-xs sm:grid-cols-2">
        <Tip icon={<WifiOff className="h-3.5 w-3.5 text-warning" />} title="Test offline mode">
          Set all agents to <em>Away/Offline</em> in Agents &amp; Teams, then reload — the widget shows the offline banner.
        </Tip>
        <Tip icon={<Star className="h-3.5 w-3.5 text-warning" />} title="Test CSAT">
          Reply as an agent, then click <em>Resolve</em>. The widget prompts for a star rating.
        </Tip>
        <Tip icon={<UserCheck className="h-3.5 w-3.5 text-primary" />} title="Test pre-chat form">
          Reset to a fresh visitor — you&apos;ll see the name/email welcome screen first.
        </Tip>
        <Tip icon={<MessageSquare className="h-3.5 w-3.5 text-primary" />} title="Test visitor context">
          Chat, then open the conversation in the agent inbox to see your page, referrer &amp; device.
        </Tip>
      </div>
    </div>
  );
}

function Tip({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-2 rounded-xl border border-border bg-muted/40 p-2.5 text-muted-foreground">
      <span className="mt-0.5 shrink-0">{icon}</span>
      <span>
        <strong className="font-semibold text-foreground">{title}:</strong> {children}
      </span>
    </div>
  );
}
