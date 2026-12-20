"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Clock, ArrowRight, Trash2 } from "lucide-react";
import { portalHref } from "@/lib/portal-shared";
import { readRecentTickets, removeRecentTicket, type RecentPortalTicket } from "@/lib/portal-client";
import { formatRelative, ticketNumber } from "@/lib/utils";

/** Lists tickets this browser recently created/viewed (stored per workspace). */
export function PortalRecentTickets({ tenantSlug }: { tenantSlug: string }) {
  const [items, setItems] = useState<RecentPortalTicket[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setItems(readRecentTickets(tenantSlug));
    setReady(true);
  }, [tenantSlug]);

  if (!ready || items.length === 0) return null;

  return (
    <ul className="space-y-2">
      {items.map((t) => (
        <li key={t.id} className="group flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm transition-colors hover:border-primary/40">
          <Clock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <Link
            href={portalHref(`/portal/tickets/${t.id}?token=${encodeURIComponent(t.token)}`, tenantSlug)}
            className="flex min-w-0 flex-1 items-center gap-2"
          >
            <span className="shrink-0 font-mono text-xs text-muted-foreground">{ticketNumber(t.number)}</span>
            <span className="min-w-0 flex-1 truncate font-medium">{t.subject}</span>
            <span className="hidden shrink-0 text-[11px] text-muted-foreground sm:inline">{formatRelative(t.at)}</span>
            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover:text-primary" />
          </Link>
          <button
            type="button"
            aria-label={`Remove ${ticketNumber(t.number)} from recent requests`}
            title="Remove from this device"
            onClick={() => setItems(removeRecentTicket(tenantSlug, t.id))}
            className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </li>
      ))}
    </ul>
  );
}
