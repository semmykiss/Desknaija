"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Clock,
  ArrowRight,
  Trash,
} from "@phosphor-icons/react/ssr";
import { Card, CardContent } from "@/components/ui/card";
import { portalHref } from "@/lib/portal-shared";
import {
  readRecentTickets,
  removeRecentTicket,
  type RecentPortalTicket,
} from "@/lib/portal-client";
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
    <Card className="overflow-hidden">
      <CardContent className="p-5">
        <p className="mb-3 flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
          <Clock className="h-3.5 w-3.5 text-brass-text" /> Recent on this device
        </p>
        <ul className="space-y-1.5">
          {items.map((t) => (
            <li
              key={t.id}
              className="group flex items-center gap-2 rounded-xl border border-border/60 bg-background/60 px-2.5 py-2 text-sm transition-all hover:border-primary/40 hover:bg-card hover:"
            >
              <Link
                href={portalHref(
                  `/portal/tickets/${t.id}?token=${encodeURIComponent(t.token)}`,
                  tenantSlug,
                )}
                className="flex min-w-0 flex-1 items-center gap-2"
              >
                <span className="shrink-0 rounded-md border border-border/70 bg-muted px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
                  {ticketNumber(t.number)}
                </span>
                <span className="min-w-0 flex-1 truncate font-medium">
                  {t.subject}
                </span>
                <span
                  suppressHydrationWarning
                  className="hidden shrink-0 text-[11px] text-muted-foreground sm:inline"
                >
                  {formatRelative(t.at)}
                </span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
              </Link>
              <button
                type="button"
                aria-label={`Remove ${ticketNumber(t.number)} from recent requests`}
                title="Remove from this device"
                onClick={() => setItems(removeRecentTicket(tenantSlug, t.id))}
                className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
