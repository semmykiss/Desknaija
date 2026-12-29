"use client";

import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import {
  Clock,
  CaretRight,
  Envelope,
  Chat,
  Phone,
  Globe,
  User as UserIcon,
  FacebookLogo,
  InstagramLogo,
  TwitterLogo,
} from "@phosphor-icons/react/ssr";
import { cn, formatRelative, ticketNumber } from "@/lib/utils";
import {
  statusLabelOf,
  statusStageOf,
  statusVariantForStage,
  useStatusCatalogue,
} from "@/components/status-catalogue";
import type { Ticket } from "@/lib/db/schema";

const priorityDot: Record<string, string> = {
  low: "bg-muted-foreground/45",
  medium: "bg-primary",
  high: "bg-status-pending",
  urgent: "bg-status-breached",
};

const statusText: Record<string, string> = {
  open: "text-status-open",
  pending: "text-status-pending",
  resolved: "text-status-resolved",
  closed: "text-muted-foreground",
};

const channelIcon: Record<
  string,
  React.ComponentType<{ className?: string }>
> = {
  email: Envelope,
  chat: Chat,
  phone: Phone,
  whatsapp: Chat,
  web: Globe,
  portal: UserIcon,
  facebook: FacebookLogo,
  instagram: InstagramLogo,
  x: TwitterLogo,
  sms: Chat,
};

export function StatusBadge({ status }: { status: string }) {
  const statuses = useStatusCatalogue();
  const stage = statusStageOf(statuses, status);
  return (
    <Badge variant={statusVariantForStage(stage)}>
      {statusLabelOf(statuses, status)}
    </Badge>
  );
}

const SLA_STYLE: Record<string, { label: string; className: string }> = {
  on_track: {
    label: "On track",
    className:
      "bg-status-resolved-soft text-status-resolved border-status-resolved/25",
  },
  at_risk: {
    label: "At risk",
    className:
      "bg-status-pending-soft text-status-pending border-status-pending/25",
  },
  breached: {
    label: "Breached",
    className:
      "bg-status-breached-soft text-status-breached border-status-breached/25",
  },
  met: {
    label: "SLA met",
    className:
      "bg-status-resolved-soft text-status-resolved border-status-resolved/25",
  },
  paused: {
    label: "Paused",
    className: "bg-muted text-muted-foreground border-border",
  },
};

export function SlaBadge({ status }: { status: string }) {
  const s = SLA_STYLE[status] ?? SLA_STYLE.on_track;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold",
        s.className,
      )}
    >
      <Clock className="h-2.5 w-2.5" /> {s.label}
    </span>
  );
}

export function TicketRow({
  ticket,
  customerName,
  assigneeName,
  teamName,
  liveSla,
  selected,
  onToggle,
}: {
  ticket: Ticket;
  customerName: string | null;
  assigneeName?: string | null;
  teamName?: string | null;
  liveSla?: string;
  selected?: boolean;
  onToggle?: (id: string) => void;
}) {
  const statuses = useStatusCatalogue();
  const statusStage = statusStageOf(statuses, ticket.status);
  const sla =
    statusStage === "pending" ? "paused" : (liveSla ?? ticket.slaStatus);
  const ChannelIcon = channelIcon[ticket.channel] ?? Globe;

  const rowContent = (
    <>
      {onToggle && (
        <input
          type="checkbox"
          checked={!!selected}
          onClick={(e) => e.stopPropagation()}
          onChange={() => onToggle(ticket.id)}
          className="h-4 w-4 shrink-0 cursor-pointer rounded border-input accent-primary"
          aria-label={`Select ticket ${ticket.number}`}
        />
      )}

      {/* Customer avatar */}
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/[0.08] text-sm font-semibold text-primary ring-1 ring-inset ring-primary/10">
        {customerName
          ? customerName.charAt(0).toUpperCase()
          : ticket.number.toString().slice(-1)}
      </div>

      {/* Subject + meta */}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-foreground transition-colors group-hover:text-primary">
          {ticket.subject}
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          <span className="font-mono text-[11px]">
            {ticketNumber(ticket.number)}
          </span>
          <span className="text-muted-foreground/40">·</span>
          <span className="inline-flex items-center gap-1 capitalize">
            <ChannelIcon className="h-3 w-3" /> {ticket.channel}
          </span>
          <span className="text-muted-foreground/40">·</span>
          <span suppressHydrationWarning>
            {formatRelative(ticket.updatedAt)}
          </span>
          {teamName && (
            <>
              <span className="text-muted-foreground/40">·</span>
              <span>{teamName}</span>
            </>
          )}
        </p>
      </div>

      {/* Priority - quiet dot + label */}
      <div
        className="hidden w-20 shrink-0 items-center gap-1.5 xl:flex"
        title={`Priority: ${ticket.priority}`}
      >
        <span
          className={cn(
            "h-1.5 w-1.5 rounded-full",
            priorityDot[ticket.priority] ?? "bg-muted-foreground/45",
          )}
        />
        <span className="text-xs capitalize text-muted-foreground/80">
          {ticket.priority}
        </span>
      </div>

      {/* Status - plain text in the status colour */}
      <div className="hidden w-24 shrink-0 md:block">
        <span
          className={cn(
            "text-xs font-semibold capitalize",
            statusText[statusStage === "open" ? "open" : statusStage] ??
              "text-muted-foreground",
          )}
        >
          {statusLabelOf(statuses, ticket.status)}
        </span>
      </div>

      {/* Assignee - plain name, no avatar */}
      <div className="hidden w-32 shrink-0 xl:block">
        {assigneeName ? (
          <span className="block truncate text-xs text-muted-foreground/80">
            {assigneeName}
          </span>
        ) : (
          <span className="block truncate text-xs italic text-muted-foreground/50">
            Unassigned
          </span>
        )}
      </div>

      <CaretRight className="h-4 w-4 shrink-0 text-muted-foreground/40 transition-all group-hover:translate-x-0.5 group-hover:text-muted-foreground" />
    </>
  );

  return (
    <Link
      href={`/dashboard/tickets/${ticket.id}`}
      className={cn(
        "group flex items-center gap-3 border-b border-divider px-4 py-3.5 transition-colors last:border-0 hover:bg-accent/60",
        selected &&
          "bg-primary/[0.04] shadow-[inset_3px_0_0_0_hsl(var(--primary))] hover:bg-primary/[0.06]",
      )}
    >
      {rowContent}
    </Link>
  );
}
