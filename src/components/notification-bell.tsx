"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Bell, CheckCheck, Ticket, UserPlus, MessageSquare, Star, AlertTriangle, Zap } from "lucide-react";
import { api } from "@/lib/api-client";
import { cn, formatRelative } from "@/lib/utils";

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
  reply: MessageSquare,
  customer_reply: MessageSquare,
  csat: Star,
  sla: AlertTriangle,
  automation: Zap,
};

export function NotificationBell() {
  const [items, setItems] = useState<Notification[]>([]);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<{ items: Notification[]; unread: number }>("/api/notifications");
      setItems(data.items ?? []);
    } catch {
      // unauthenticated or offline — ignore silently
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

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const unread = items.filter((n) => !n.read).length;

  async function markAll() {
    await api("/api/notifications", { method: "PATCH", body: {} }).catch(() => {});
    setItems((prev) => prev.map((n) => ({ ...n, read: true })));
  }

  async function openItem(n: Notification) {
    if (!n.read) {
      api("/api/notifications", { method: "PATCH", body: { id: n.id } }).catch(() => {});
      setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
    }
    setOpen(false);
  }

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        className="relative inline-flex h-10 w-10 items-center justify-center rounded-md hover:bg-slate-100"
        aria-label="Notifications"
      >
        <Bell className="h-4 w-4" />
        {unread > 0 && (
          <span className="absolute right-1.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-none text-white">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 top-12 z-50 w-[22rem] overflow-hidden rounded-xl border bg-white shadow-xl">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <p className="text-sm font-semibold">Notifications</p>
            <button onClick={markAll} disabled={unread === 0} className="inline-flex items-center gap-1 text-xs text-primary hover:underline disabled:opacity-40">
              <CheckCheck className="h-3.5 w-3.5" /> Mark all read
            </button>
          </div>
          <div className="max-h-96 overflow-y-auto">
            {items.length === 0 ? (
              <p className="p-6 text-center text-sm text-muted-foreground">You're all caught up.</p>
            ) : (
              items.map((n) => {
                const Icon = TYPE_ICON[n.type] ?? Bell;
                const inner = (
                  <div className={cn("flex gap-3 px-4 py-3 transition hover:bg-slate-50", !n.read && "bg-indigo-50/50")}>
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white shadow-sm">
                      <Icon className="h-4 w-4 text-primary" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className={cn("truncate text-sm", !n.read ? "font-semibold" : "font-medium text-slate-600")}>{n.title}</p>
                      {n.body && <p className="truncate text-xs text-muted-foreground">{n.body}</p>}
                      <p className="mt-0.5 text-[11px] text-muted-foreground">{formatRelative(n.createdAt)}</p>
                    </div>
                    {!n.read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" />}
                  </div>
                );
                return n.link ? (
                  <Link key={n.id} href={n.link} onClick={() => openItem(n)} className="block border-b last:border-b-0">
                    {inner}
                  </Link>
                ) : (
                  <button key={n.id} onClick={() => openItem(n)} className="block w-full border-b text-left last:border-b-0">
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
