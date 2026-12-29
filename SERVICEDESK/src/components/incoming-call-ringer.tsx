"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  Phone,
  PhoneIncoming,
  PhoneSlash,
} from "@phosphor-icons/react/ssr";
import { Button } from "@/components/ui/button";
import { startRingtone } from "@/lib/ringtone";

type RingSignal = {
  action?: string;
  callId?: string;
  conversationId?: string;
  visitorName?: string;
  from?: string;
  targetUserId?: string;
};

type IncomingCall = {
  callId: string;
  conversationId: string;
  visitorName: string;
};

/**
 * Dashboard-wide incoming call ringer.
 *
 * Listens on the tenant-wide call stream so a visitor's voice call rings on
 * every agent's screen, regardless of which page they are on. Accepting opens
 * the conversation with `?call=…&accept=1`, where ChatWindow joins the call.
 */
export function IncomingCallRinger({ userId }: { userId: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  const [incoming, setIncoming] = useState<IncomingCall | null>(null);
  const incomingRef = useRef<IncomingCall | null>(null);
  incomingRef.current = incoming;
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;

  const stopRingtone = useRef<() => void>(() => {});

  // Ringing tone via Web Audio (no asset required; best-effort if autoplay is blocked).
  const startRingtoneRef = useRef(startRingtone);

  useEffect(() => {
    if (!incoming) {
      stopRingtone.current();
      stopRingtone.current = () => {};
      return;
    }
    stopRingtone.current = startRingtoneRef.current();
    return () => {
      stopRingtone.current();
      stopRingtone.current = () => {};
    };
  }, [incoming]);

  useEffect(() => {
    let es: EventSource | null = null;
    let reconnect: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    // Last replayable event id seen on this stream. On reconnect we resume
    // from it (?after=) so invites missed during a brief disconnect are
    // replayed by the server instead of being lost forever.
    let lastId = 0;

    const connect = () => {
      if (cancelled) return;
      es = new EventSource(
        lastId > 0
          ? `/api/chat/calls/stream?after=${lastId}`
          : "/api/chat/calls/stream",
      );
      es.addEventListener("call", (e) => {
        if (cancelled) return;
        const msg = e as MessageEvent;
        const eventId = Number(msg.lastEventId);
        if (Number.isFinite(eventId) && eventId > lastId) lastId = eventId;
        let sig: RingSignal;
        try {
          sig = JSON.parse(msg.data) as RingSignal;
        } catch {
          return;
        }
        if (!sig.callId) return;

        if (sig.action === "invite") {
          if (sig.from !== "visitor") return;
          if (!sig.conversationId) return;
          // Round-robin routing targets one agent at a time.
          if (sig.targetUserId && sig.targetUserId !== userIdRef.current)
            return;
          // If this agent already has that conversation open, ChatWindow shows
          // its own incoming-call dialog.
          if (pathnameRef.current === `/dashboard/chat/${sig.conversationId}`)
            return;
          const current = incomingRef.current;
          if (current && current.callId === sig.callId) return;
          // Warm the conversation route so Accept joins the call immediately.
          router.prefetch(`/dashboard/chat/${sig.conversationId}`);
          setIncoming({
            callId: sig.callId,
            conversationId: sig.conversationId,
            visitorName: sig.visitorName || "Website visitor",
          });
          return;
        }

        if (
          sig.action === "accept" ||
          sig.action === "decline" ||
          sig.action === "end" ||
          sig.action === "claimed"
        ) {
          const current = incomingRef.current;
          if (current && current.callId === sig.callId) {
            setIncoming(null);
          }
        }
      });
      es.onerror = () => {
        es?.close();
        es = null;
        if (!cancelled) reconnect = setTimeout(connect, 3000);
      };
    };

    connect();
    return () => {
      cancelled = true;
      es?.close();
      if (reconnect) clearTimeout(reconnect);
    };
  }, [router]);

  function accept() {
    const call = incoming;
    if (!call) return;
    setIncoming(null);
    router.push(
      `/dashboard/chat/${call.conversationId}?call=${encodeURIComponent(call.callId)}&accept=1`,
    );
  }

  function decline() {
    const call = incoming;
    if (!call) return;
    setIncoming(null);
    fetch(`/api/chat/conversations/${call.conversationId}/call`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "decline",
        callId: call.callId,
        reason: "declined",
      }),
    }).catch(() => {});
  }

  if (!incoming) return null;

  return (
    <div
      role="alertdialog"
      aria-label="Incoming voice call"
      className="fixed bottom-6 right-6 z-[70] w-80 overflow-hidden rounded-2xl border border-border/80 bg-card shadow-[var(--shadow-xl)] animate-scale-in"
    >
      <div className="flex items-center gap-3 border-b border-border/70 bg-success/10 px-4 py-3">
        <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-success/15 text-success">
          <span className="absolute inset-0 animate-ping rounded-full bg-success/20" />
          <PhoneIncoming className="relative h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-success">
            Incoming voice call
          </p>
          <p className="truncate text-sm font-semibold text-foreground">
            {incoming.visitorName}
          </p>
          <p className="truncate text-[11px] text-muted-foreground">
            Live chat · free internet call
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2 px-4 py-3">
        <Button
          size="sm"
          variant="brand"
          className="h-9 flex-1"
          onClick={accept}
        >
          <Phone className="h-3.5 w-3.5" /> Accept
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="h-9 flex-1 text-destructive"
          onClick={decline}
        >
          <PhoneSlash className="h-3.5 w-3.5" /> Decline
        </Button>
      </div>
    </div>
  );
}
