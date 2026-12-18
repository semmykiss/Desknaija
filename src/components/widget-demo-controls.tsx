"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { RotateCcw, MessageSquare, ExternalLink, Eye, WifiOff, Star, UserCheck } from "lucide-react";

const SESSION_KEY = "desknaija_chat_session";

function readSessionId(): string {
  if (typeof window === "undefined") return "(loading…)";
  try {
    return window.localStorage.getItem(SESSION_KEY) || "(not created yet — open the widget)";
  } catch {
    return "(unavailable)";
  }
}

export function WidgetDemoControls() {
  const [sessionId, setSessionId] = useState<string>("(loading…)");

  useEffect(() => {
    setSessionId(readSessionId());
  }, []);

  function refreshSession() {
    setSessionId(readSessionId());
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

  function openWidget() {
    const api = (window as unknown as { DeskNaijaChat?: { open: () => void } }).DeskNaijaChat;
    if (api?.open) api.open();
    refreshSession();
  }

  return (
    <div className="rounded-2xl border border-border bg-card p-6 shadow-sm">
      <div className="flex items-center gap-2">
        <UserCheck className="h-4 w-4 text-primary" />
        <h2 className="text-sm font-semibold text-foreground">Test controls</h2>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">Drive the widget from here. These actions run in your browser.</p>

      <div className="mt-4 flex flex-wrap gap-2">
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
          <Eye className="h-3.5 w-3.5" /> Refresh session ID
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
          <ExternalLink className="h-3.5 w-3.5" /> Agent inbox
        </Link>
      </div>

      <div className="mt-4 rounded-xl border border-border bg-muted/40 p-3">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70">Current visitor session</p>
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