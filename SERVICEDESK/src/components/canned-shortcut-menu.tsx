"use client";

import { MessageSquareQuote } from "lucide-react";
import { cn } from "@/lib/utils";
import type { CannedShortcutItem } from "@/lib/canned-shortcuts";

/** Floating suggestion panel for `/` canned-reply shortcuts. */
export function CannedShortcutMenu({
  items,
  activeIndex,
  onPick,
  onHover,
  className,
}: {
  items: CannedShortcutItem[];
  activeIndex: number;
  onPick: (item: CannedShortcutItem) => void;
  onHover?: (index: number) => void;
  className?: string;
}) {
  if (items.length === 0) return null;
  return (
    <div
      role="listbox"
      aria-label="Canned replies"
      className={cn(
        "absolute bottom-full z-30 mb-2 w-full overflow-hidden rounded-lg border border-border bg-card shadow-lg",
        className,
      )}
    >
      <p className="border-b border-border/60 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        Canned replies
      </p>
      <ul className="max-h-56 overflow-y-auto py-1">
        {items.map((item, index) => (
          <li key={item.id}>
            <button
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              onMouseEnter={() => onHover?.(index)}
              onMouseDown={(e) => {
                // Keep focus in the composer while picking with the mouse.
                e.preventDefault();
                onPick(item);
              }}
              className={cn(
                "flex w-full items-start gap-2 px-3 py-2 text-left text-xs transition-colors",
                index === activeIndex
                  ? "bg-primary/10 text-foreground"
                  : "text-muted-foreground hover:bg-muted",
              )}
            >
              <MessageSquareQuote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="truncate font-medium text-foreground">
                    {item.title}
                  </span>
                  {item.shortcut && (
                    <code className="shrink-0 rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
                      {item.shortcut.startsWith("/")
                        ? item.shortcut
                        : `/${item.shortcut}`}
                    </code>
                  )}
                </span>
                <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                  {item.body.split("\n")[0]}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
