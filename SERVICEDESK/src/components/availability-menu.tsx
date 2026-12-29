"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import {
  CaretDown,
  CircleNotch,
} from "@phosphor-icons/react/ssr";
import {
  AGENT_AVAILABILITY,
  type AgentAvailability,
} from "@/lib/chat-engagement";

const DOT: Record<string, string> = {
  online: "bg-success",
  away: "bg-warning",
  busy: "bg-destructive",
  in_meeting: "bg-primary",
  focus: "bg-muted-foreground",
};

const ORDER: AgentAvailability[] = [
  "online",
  "away",
  "busy",
  "in_meeting",
  "focus",
];

/**
 * Agent availability switcher for the live chat console.
 * Online = available for new chats (widget counts the team as online);
 * every other state routes the widget to offline messaging.
 */
export function AvailabilityMenu({
  initial = "online",
  compact = false,
}: {
  initial?: string;
  compact?: boolean;
}) {
  const [availability, setAvailability] = useState<string>(initial);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    api<{ availability: string }>("/api/chat/availability")
      .then((d) => {
        if (!cancelled && d?.availability) setAvailability(d.availability);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node))
        setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function choose(next: AgentAvailability) {
    setOpen(false);
    if (next === availability || busy) return;
    setBusy(true);
    setError("");
    try {
      const d = await api<{ availability: string }>("/api/chat/availability", {
        method: "PATCH",
        body: { availability: next },
      });
      setAvailability(d.availability ?? next);
    } catch (e: any) {
      setError(e?.message ?? "Could not update availability");
    } finally {
      setBusy(false);
    }
  }

  const meta =
    AGENT_AVAILABILITY[(availability as AgentAvailability) ?? "online"] ??
    AGENT_AVAILABILITY.online;
  const online = availability === "online";

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "inline-flex h-9 items-center gap-2 rounded-lg border border-input bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
          compact && "h-8 px-2.5",
        )}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Your live chat availability"
      >
        {busy ? (
          <CircleNotch className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
        ) : (
          <span
            className={cn(
              "h-2.5 w-2.5 rounded",
              DOT[availability] ?? "bg-border",
            )}
          />
        )}
        <span>{meta.label}</span>
        <CaretDown className="h-3.5 w-3.5 text-muted-foreground" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 z-50 mt-1.5 w-60 overflow-hidden rounded-xl border border-border bg-card p-1 shadow-lg"
        >
          <p className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Set availability
          </p>
          {ORDER.map((key) => (
            <button
              key={key}
              type="button"
              role="menuitemradio"
              aria-checked={availability === key}
              onClick={() => choose(key)}
              className={cn(
                "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:bg-muted/60",
                availability === key
                  ? "bg-primary/5 font-semibold text-foreground"
                  : "text-muted-foreground",
              )}
            >
              <span
                className={cn("h-2.5 w-2.5 shrink-0 rounded-full", DOT[key])}
              />
              <span className="flex-1">
                <span className="block text-foreground">
                  {AGENT_AVAILABILITY[key].label}
                </span>
                <span className="block text-[10px] text-muted-foreground">
                  {AGENT_AVAILABILITY[key].online
                    ? "New chats & incoming calls"
                    : "No new chats or call rings"}
                </span>
              </span>
              {availability === key && (
                <span className="text-[10px] text-primary">Active</span>
              )}
            </button>
          ))}
          {error && (
            <p className="px-2.5 py-1.5 text-[10px] text-destructive">
              {error}
            </p>
          )}
          <p className="border-t border-border px-2.5 py-2 text-[10px] text-muted-foreground">
            {online
              ? "You're counted as online for the chat widget."
              : "Visitors can still leave offline messages."}
          </p>
        </div>
      )}
    </div>
  );
}
