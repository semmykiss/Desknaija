"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Bell,
  Checks,
  Ticket,
  UserPlus,
  Chat,
  Star,
  Warning,
  Lightning,
  ListChecks,
  X,
} from "@phosphor-icons/react/ssr";
import { api } from "@/lib/api-client";
import { cn, formatRelative } from "@/lib/utils";
import { playNotificationTone } from "@/lib/ringtone";

type Notification = {
  id: string;
  title: string;
  body: string | null;
  type: string;
  read: boolean;
  link: string | null;
  createdAt: string;
};

const TYPE_ICON: Record<string, any> = {
  ticket: Ticket,
  assignment: UserPlus,
  reply: Chat,
  customer_reply: Chat,
  chat: Chat,
  csat: Star,
  sla: Warning,
  automation: Lightning,
  task: ListChecks,
};

type ToastNotification = {
  title: string;
  body: string | null;
  type: string;
  link: string | null;
};

export function NotificationBell({
  buttonClassName,
}: {
  buttonClassName?: string;
}) {
  const router = useRouter();
  const [items, setItems] = useState<Notification[]>([]);
  const [open, setOpen] = useState(false);
  const [toast, setToast] = useState<ToastNotification | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<{ items: Notification[]; unread: number }>(
        "/api/notifications",
      );
      setItems(data.items ?? []);
    } catch {
      // unauthenticated or offline - ignore silently
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 30000);
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);

  const showToast = useCallback((next: ToastNotification) => {
    setToast(next);
    playNotificationTone();
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 8000);
  }, []);

  // Live notifications keep the bell and a clickable toast in sync even when
  // the user is on another dashboard page. Polling above remains as fallback.
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const source = new EventSource("/api/notifications/stream");
    source.addEventListener("notification", (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data) as ToastNotification;
        if (!data?.title) return;
        showToast(data);
        void load();
      } catch {
        /* ignore malformed event */
      }
    });
    return () => {
      source.close();
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, [load, showToast]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node))
        setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const unread = items.filter((n) => !n.read).length;

  async function markAll() {
    setItems([]);
    await api("/api/notifications", { method: "DELETE" }).catch(() => {});
  }

  async function openItem(n: Notification) {
    setItems((prev) => prev.filter((x) => x.id !== n.id));
    if (!n.read) {
      api("/api/notifications", { method: "PATCH", body: { id: n.id } }).catch(
        () => {},
      );
    }
    setOpen(false);
  }

  return (
    <div className="relative" ref={ref}>
      {toast && (
        <div
          role="alert"
          className="fixed right-4 top-16 z-[70] w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-border bg-card shadow-[var(--shadow-xl)] animate-scale-in"
        >
          <div className="flex items-start gap-3 p-3.5">
            <span
              className={cn(
                "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset",
                "bg-primary/10 text-primary ring-primary/15",
              )}
            >
              {(() => {
                const Icon = TYPE_ICON[toast.type] ?? Bell;
                return <Icon className="h-4 w-4" />;
              })()}
            </span>
            <button
              type="button"
              className="min-w-0 flex-1 text-left"
              onClick={() => {
                setToast(null);
                if (toast.link) router.push(toast.link);
              }}
            >
              <p className="truncate text-sm font-semibold text-foreground">
                {toast.title}
              </p>
              {toast.body && (
                <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                  {toast.body}
                </p>
              )}
              {toast.link && (
                <p className="mt-1 text-[11px] font-medium text-primary">
                  Open
                </p>
              )}
            </button>
            <button
              type="button"
              aria-label="Dismiss notification"
              onClick={() => setToast(null)}
              className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "relative inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
          open && "bg-accent text-foreground",
          buttonClassName,
        )}
        aria-label={
          unread > 0 ? `Notifications, ${unread} unread` : "Notifications"
        }
        aria-haspopup="true"
        aria-expanded={open}
      >
        <Bell className="h-[18px] w-[18px]" />
        {unread > 0 && (
          <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold leading-none text-primary-foreground ring-2 ring-[hsl(var(--surface))]">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 top-11 z-50 w-[min(23rem,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border border-border/80 bg-card shadow-[var(--shadow-xl)] animate-scale-in">
          <div className="flex items-center justify-between gap-2 border-b border-border/70 px-4 py-3">
            <div className="flex items-center gap-2">
              <p className="text-sm font-semibold">Notifications</p>
              {unread > 0 && (
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                  {unread} new
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={markAll}
              disabled={items.length === 0}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-primary transition-colors hover:bg-primary/10 disabled:opacity-40"
            >
              <Checks className="h-3.5 w-3.5" /> Clear all
            </button>
          </div>
          <div className="scrollbar-thin max-h-[24rem] overflow-y-auto">
            {items.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  <Bell className="h-4 w-4" />
                </span>
                <p className="text-sm font-medium">You&apos;re all caught up</p>
                <p className="text-xs text-muted-foreground">
                  New assignments, replies and SLA alerts appear here.
                </p>
              </div>
            ) : (
              items.map((n) => {
                const Icon = TYPE_ICON[n.type] ?? Bell;
                const inner = (
                  <div
                    className={cn(
                      "relative flex gap-3 px-4 py-3 transition-colors hover:bg-muted/50",
                      !n.read && "bg-primary/[0.04]",
                    )}
                  >
                    {!n.read && (
                      <span className="absolute inset-y-3 left-0 w-[3px] rounded-r-full bg-primary" />
                    )}
                    <div
                      className={cn(
                        "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset",
                        n.read
                          ? "bg-muted text-muted-foreground ring-border"
                          : "bg-primary/10 text-primary ring-primary/15",
                      )}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p
                        className={cn(
                          "truncate text-sm",
                          !n.read
                            ? "font-semibold text-foreground"
                            : "font-medium text-foreground/80",
                        )}
                      >
                        {n.title}
                      </p>
                      {n.body && (
                        <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                          {n.body}
                        </p>
                      )}
                      <p
                        suppressHydrationWarning
                        className="mt-1 text-[11px] text-muted-foreground/80"
                      >
                        {formatRelative(n.createdAt)}
                      </p>
                    </div>
                    {!n.read && (
                      <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-primary" />
                    )}
                  </div>
                );
                return n.link ? (
                  <Link
                    key={n.id}
                    href={n.link}
                    onClick={() => openItem(n)}
                    className="block border-b border-border/60 last:border-b-0"
                  >
                    {inner}
                  </Link>
                ) : (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => openItem(n)}
                    className="block w-full border-b border-border/60 text-left last:border-b-0"
                  >
                    {inner}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
