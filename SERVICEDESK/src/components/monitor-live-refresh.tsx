"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";

/**
 * Silent monitor live refresh.
 *
 * Connects to a dedicated read-only monitor SSE stream and refreshes the
 * current server-rendered view via GET when a monitored update arrives. It
 * never sends presence, typing, read-state or reply signals, so agents and
 * customers are not alerted.
 */
export function MonitorLiveRefresh({
  streamUrl,
  events,
  className,
}: {
  streamUrl: string;
  /** Event names that trigger a refresh. */
  events: string[];
  className?: string;
}) {
  const router = useRouter();
  const [state, setState] = useState<"connecting" | "live" | "reconnecting">(
    "connecting",
  );
  const eventsKey = events.join("|");
  const refreshTimer = useRef<number | null>(null);

  useEffect(() => {
    if (typeof EventSource === "undefined") {
      setState("reconnecting");
      return;
    }
    let source: EventSource | null = null;
    let closed = false;
    const names = eventsKey.split("|").filter(Boolean);

    const scheduleRefresh = () => {
      if (refreshTimer.current !== null) return;
      refreshTimer.current = window.setTimeout(() => {
        refreshTimer.current = null;
        router.refresh();
      }, 350);
    };

    try {
      source = new EventSource(streamUrl);
    } catch {
      setState("reconnecting");
      return () => undefined;
    }

    source.onopen = () => {
      if (!closed) setState("live");
    };
    source.onerror = () => {
      // EventSource reconnects automatically; the server-rendered view stays
      // usable and no client-side mutation is attempted.
      if (!closed) setState("reconnecting");
    };
    source.addEventListener("ready", () => {
      if (!closed) setState("live");
    });
    for (const name of names) {
      source.addEventListener(name, scheduleRefresh);
    }

    return () => {
      closed = true;
      if (refreshTimer.current !== null) {
        window.clearTimeout(refreshTimer.current);
        refreshTimer.current = null;
      }
      source?.close();
    };
  }, [streamUrl, eventsKey, router]);

  const label =
    state === "live"
      ? "Live read-only feed"
      : state === "connecting"
        ? "Connecting read-only feed"
        : "Read-only feed reconnecting";

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-muted-foreground",
        className,
      )}
      title="Observation only. No typing, presence or read signals are sent."
    >
      <span
        aria-hidden="true"
        className={cn(
          "h-1.5 w-1.5 rounded-full",
          state === "live"
            ? "bg-status-resolved"
            : state === "connecting"
              ? "bg-status-pending"
              : "bg-muted-foreground/60",
        )}
      />
      {label}
    </span>
  );
}
