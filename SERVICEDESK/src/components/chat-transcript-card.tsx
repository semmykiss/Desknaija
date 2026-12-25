"use client";

import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Headset,
  Lock,
  MessageSquare,
  User,
} from "lucide-react";
import { cn, formatDateTime, formatRelative } from "@/lib/utils";
import {
  parseChatTranscript,
  type ChatTranscriptEntry,
} from "@/lib/chat-transcript";

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function TurnRow({
  entry,
  fallbackAt,
}: {
  entry: ChatTranscriptEntry;
  fallbackAt: Date | string;
}) {
  const at = entry.at ?? fallbackAt;
  const isAgent = entry.role === "agent";
  const isSystem = entry.role === "system";
  const isCustomer = entry.role === "customer";

  if (isSystem) {
    return (
      <div className="flex flex-col items-center gap-1 text-center">
        <span className="rounded border border-border/70 bg-muted/60 px-3 py-1 text-[11px] text-muted-foreground">
          {entry.body}
        </span>
        <span
          suppressHydrationWarning
          className="text-[10px] tabular-nums text-muted-foreground/70"
          title={formatDateTime(at)}
        >
          {formatRelative(at)}
        </span>
      </div>
    );
  }

  return (
    <div
      className={cn("flex items-end gap-2.5", isAgent && "flex-row-reverse")}
    >
      <div
        className={cn(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ring-1 ring-inset",
          isAgent
            ? "bg-primary/15 text-primary ring-primary/20"
            : isCustomer
              ? "bg-muted text-foreground/70 ring-border"
              : "bg-muted text-muted-foreground ring-border",
        )}
        aria-hidden="true"
      >
        {isAgent ? (
          <Headset className="h-3.5 w-3.5" />
        ) : isCustomer ? (
          <User className="h-3.5 w-3.5" />
        ) : (
          initialsOf(entry.name)
        )}
      </div>

      <div
        className={cn(
          "flex min-w-0 max-w-[86%] flex-col gap-1 sm:max-w-[78%]",
          isAgent && "items-end",
        )}
      >
        <div
          className={cn(
            "flex flex-wrap items-center gap-1.5 text-xs",
            isAgent && "justify-end",
          )}
        >
          <span
            className={cn(
              "font-semibold",
              isAgent ? "text-primary" : "text-foreground",
            )}
          >
            {entry.name}
          </span>
          <span
            className={cn(
              "rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide",
              isAgent
                ? "bg-primary/15 text-primary"
                : isCustomer
                  ? "bg-muted text-muted-foreground"
                  : "bg-muted text-muted-foreground",
            )}
          >
            {isAgent ? "Agent" : isCustomer ? "Customer" : "Participant"}
          </span>
          <span
            suppressHydrationWarning
            className="tabular-nums text-[10px] text-muted-foreground"
            title={formatDateTime(at)}
          >
            {formatRelative(at)}
          </span>
        </div>
        <div
          className={cn(
            "max-w-full whitespace-pre-wrap break-words px-3.5 py-2.5 text-sm leading-relaxed",
            isAgent
              ? "rounded-2xl rounded-br-md border border-primary/20 bg-primary/10 text-foreground"
              : "rounded-2xl rounded-bl-md border border-border/70 bg-card text-foreground/90",
          )}
        >
          {entry.body}
        </div>
      </div>
    </div>
  );
}

const COLLAPSED_HEIGHT = 320;

/**
 * Renders a converted live-chat transcript as a conversation thread so agents
 * can scan who said what without parsing a wall of"Name: text" lines.
 * Long transcripts start collapsed and can be expanded or collapsed in place.
 */
export function ChatTranscriptCard({
  body,
  fallbackAt,
}: {
  body: string;
  fallbackAt: Date | string;
}) {
  const entries = parseChatTranscript(body);
  const turnCount = entries.filter((e) => e.role !== "system").length;
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const measure = () =>
      setOverflowing(el.scrollHeight > COLLAPSED_HEIGHT + 4);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [body]);

  const collapsed = overflowing && !expanded;

  return (
    <div className="overflow-hidden rounded-2xl border border-border/70 bg-card">
      <div className="flex flex-wrap items-center gap-2.5 border-b border-border/60 bg-muted/25 px-4 py-3">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <MessageSquare className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold leading-tight">
            Live chat transcript
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {turnCount} {turnCount === 1 ? "message" : "messages"} from the
            conversation
          </p>
        </div>
        <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-warning">
          <Lock className="h-2.5 w-2.5" /> Internal note
        </span>
      </div>

      <div className="bg-muted/15">
        <div
          className={cn(
            "relative px-4 py-4 sm:px-5",
            collapsed && "overflow-hidden",
          )}
          style={collapsed ? { maxHeight: COLLAPSED_HEIGHT } : undefined}
        >
          <div ref={contentRef}>
            {entries.length ? (
              <div className="flex flex-col gap-4">
                {entries.map((entry, index) => (
                  <TurnRow
                    key={`${entry.at ?? "legacy"}-${index}`}
                    entry={entry}
                    fallbackAt={fallbackAt}
                  />
                ))}
              </div>
            ) : (
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground/85">
                {body}
              </p>
            )}
          </div>
          {collapsed && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-card via-card/80 to-transparent"
            />
          )}
        </div>

        {overflowing && (
          <div className="border-t border-border/60 bg-card/60 px-4 py-2 text-center sm:px-5">
            <button
              type="button"
              onClick={() => setExpanded((value) => !value)}
              aria-expanded={expanded}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold text-primary transition-colors hover:bg-primary/10"
            >
              {expanded ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" /> Collapse transcript
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" /> Show all{" "}
                  {entries.length} messages
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
