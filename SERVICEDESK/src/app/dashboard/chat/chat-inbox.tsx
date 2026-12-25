"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Search, MessageSquare, Ticket, Zap } from "lucide-react";
import { AvailabilityMenu } from "@/components/availability-menu";

type Conversation = {
  conversation: { id: string; status: string; ticketId: string | null; visitorId: string; assigneeId: string | null; subject: string | null };
  visitorName: string | null;
  visitorEmail: string | null;
  visitorSession: string | null;
  assigneeName: string | null;
  ticketNumber: number | null;
};

const STATUS_VARIANT: Record<string, "default" | "secondary" | "success" | "warning" | "destructive" | "outline" | "ghost"> = {
  open: "default",
  pending: "secondary",
  resolved: "success",
  closed: "outline",
};

const STATUS_TABS: { key: string; label: string }[] = [
  { key: "open", label: "Open" },
  { key: "pending", label: "Pending" },
  { key: "resolved", label: "Resolved" },
  { key: "closed", label: "Closed" },
  { key: "all", label: "All" },
];

export function ChatInbox() {
  const searchParams = useSearchParams();
  const status = searchParams.get("status") ?? "open";
  const search = searchParams.get("search") ?? "";

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchInput, setSearchInput] = useState(search);
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams();
    if (status !== "all") params.set("status", status);
    if (search) params.set("search", search);
    params.set("limit", "100");

    fetch(`/api/chat/conversations?${params.toString()}`)
      .then((r) => r.json())
      .then((data: { conversations: Conversation[]; unreadCount?: number }) => {
        setConversations(data?.conversations ?? []);
        setUnreadCount(data?.unreadCount ?? 0);
      })
      .catch(() => setConversations([]))
      .finally(() => setLoading(false));
  }, [status, search]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Live Chat"
        subtitle={
          unreadCount > 0
            ? `${unreadCount} open conversation${unreadCount === 1 ? "" : "s"} need attention`
            : "Real-time conversations with your visitors."
        }
        action={
          <div className="flex items-center gap-2">
            <AvailabilityMenu />
            <Button variant="outline" size="sm" className="h-9 gap-1.5 px-3 text-xs" asChild>
              <Link href="/dashboard/chat/triggers">
                <Zap className="h-3.5 w-3.5" /> Triggers
              </Link>
            </Button>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    const p = new URLSearchParams();
                    if (status !== "open") p.set("status", status);
                    if (searchInput.trim()) p.set("search", searchInput.trim());
                    window.location.href = `/dashboard/chat?${p.toString()}`;
                  }
                }}
                placeholder="Search visitors…"
                className="h-9 w-56 rounded-lg border border-input bg-secondary/50 pl-9 pr-3 text-sm placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>
          </div>
        }
      />

      {/* Status tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {STATUS_TABS.map((tab) => {
          const active = status === tab.key;
          const href = tab.key === "open" ? "/dashboard/chat" : `/dashboard/chat?status=${tab.key}${search ? `&search=${encodeURIComponent(search)}` : ""}`;
          return (
            <Link
              key={tab.key}
              href={href}
              className={cn(
                "shrink-0 rounded-full px-4 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
                active
                  ? "bg-primary/10 text-primary shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.15)]"
                  : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
            >
              {tab.label}
            </Link>
          );
        })}
      </div>

      <div className="grid gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
        {/* Left: conversation list */}
        <Card className="shadow-sm overflow-hidden flex flex-col h-[calc(100vh-13rem)]">
          <div className="flex items-center justify-between border-b border-border bg-secondary/40 px-4 py-3">
            <h3 className="text-sm font-semibold">Conversations</h3>
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
              {conversations.length}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto p-2">
            {loading ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                <p className="mt-3 text-xs text-muted-foreground">Loading…</p>
              </div>
            ) : conversations.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-secondary">
                  <MessageSquare className="h-6 w-6 text-muted-foreground/60" />
                </div>
                <p className="mt-3 text-sm font-medium">No conversations</p>
                <p className="mt-1 text-xs text-muted-foreground">All caught up — no chats here.</p>
              </div>
            ) : (
              <div className="space-y-1">
                {conversations.map((c) => (
                  <Link
                    key={c.conversation.id}
                    href={`/dashboard/chat/${c.conversation.id}`}
                    className="group flex items-center gap-3 rounded-xl px-3 py-3 transition-colors hover:bg-accent/60"
                  >
                    <div className="relative shrink-0">
                      <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
                        {c.visitorName ? c.visitorName.charAt(0).toUpperCase() : "V"}
                      </div>
                      <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-success ring-2 ring-card" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{c.visitorName ?? "Unknown visitor"}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {c.visitorEmail ?? c.visitorSession ?? "Chat session"}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <Badge variant={STATUS_VARIANT[c.conversation.status] ?? "outline"} className="h-5 px-1.5 text-[10px]">
                        {c.conversation.status}
                      </Badge>
                      {c.ticketNumber && (
                        <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
                          <Ticket className="h-3 w-3" /> #{c.ticketNumber}
                        </span>
                      )}
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </Card>

        {/* Right: empty state — detail page lives at /dashboard/chat/[id] */}
        <Card className="hidden h-[calc(100vh-13rem)] items-center justify-center shadow-sm lg:flex">
          <div className="text-center">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-secondary">
              <MessageSquare className="h-8 w-8 text-muted-foreground/50" />
            </div>
            <p className="mt-4 text-sm font-medium">Select a conversation</p>
            <p className="mt-1 max-w-xs text-xs text-muted-foreground">
              Pick a chat from the list to start messaging the visitor.
            </p>
          </div>
        </Card>
      </div>
    </div>
  );
}