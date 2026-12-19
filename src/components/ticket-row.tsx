"use client";

import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Clock, ChevronRight, Mail, MessageSquare, Phone, Globe, User as UserIcon } from "lucide-react";
import { cn, formatRelative, ticketNumber } from "@/lib/utils";
import type { Ticket } from "@/lib/db/schema";

const statusVariant: Record<string, "default" | "secondary" | "success" | "warning" | "info" | "destructive"> = {
  open: "info",
  pending: "warning",
  resolved: "success",
  closed: "secondary",
};

const priorityVariant: Record<string, "default" | "secondary" | "success" | "warning" | "destructive" | "outline"> = {
  low: "secondary",
  medium: "outline",
  high: "warning",
  urgent: "destructive",
};

const priorityDot: Record<string, string> = {
  low: "bg-muted-foreground/45",
  medium: "bg-info",
  high: "bg-warning",
  urgent: "bg-destructive",
};

const channelIcon: Record<string, React.ComponentType<{ className?: string }>> = {
  email: Mail,
  chat: MessageSquare,
  phone: Phone,
  web: Globe,
  portal: UserIcon,
};

export function StatusBadge({ status }: { status: string }) {
  return <Badge variant={statusVariant[status] ?? "secondary"} className="capitalize">{status}</Badge>;
}

export function PriorityBadge({ priority }: { priority: string }) {
  return <Badge variant={priorityVariant[priority] ?? "default"} className="capitalize">{priority}</Badge>;
}

const SLA_STYLE: Record<string, { label: string; className: string }> = {
  on_track: { label: "On track", className: "bg-success/10 text-success border-success/20" },
  at_risk: { label: "At risk", className: "bg-warning/10 text-warning border-warning/20" },
  breached: { label: "Breached", className: "bg-destructive/10 text-destructive border-destructive/20" },
  met: { label: "SLA met", className: "bg-success/10 text-success border-success/20" },
  paused: { label: "Paused", className: "bg-muted/40 text-muted-foreground border-border" },
};

export function SlaBadge({ status }: { status: string }) {
  const s = SLA_STYLE[status] ?? SLA_STYLE.on_track;
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium", s.className)}>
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
  const sla = ticket.status === "pending" ? "paused" : liveSla ?? ticket.slaStatus;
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
        {customerName ? customerName.charAt(0).toUpperCase() : ticket.number.toString().slice(-1)}
      </div>

      {/* Subject + meta */}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate text-sm font-medium text-foreground transition-colors group-hover:text-primary">{ticket.subject}</p>
          {(sla === "breached" || sla === "at_risk") && <SlaBadge status={sla} />}
        </div>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          <span className="font-mono text-[11px]">#{ticketNumber(ticket.number)}</span>
          <span className="text-muted-foreground/40">·</span>
          <span className="inline-flex items-center gap-1 capitalize">
            <ChannelIcon className="h-3 w-3" /> {ticket.channel}
          </span>
          <span className="text-muted-foreground/40">·</span>
          <span>{formatRelative(ticket.updatedAt)}</span>
          {teamName && (
            <>
              <span className="text-muted-foreground/40">·</span>
              <span>{teamName}</span>
            </>
          )}
        </p>
      </div>

      {/* Priority */}
      <div className="hidden w-20 shrink-0 items-center gap-1.5 xl:flex" title={`Priority: ${ticket.priority}`}>
        <span className={cn("h-1.5 w-1.5 rounded-full", priorityDot[ticket.priority] ?? "bg-muted-foreground/45")} />
        <span className="text-xs font-medium capitalize text-muted-foreground">{ticket.priority}</span>
      </div>

      {/* Status */}
      <div className="hidden w-24 shrink-0 md:flex">
        <StatusBadge status={ticket.status} />
      </div>

      {/* Assignee */}
      <div className="hidden w-32 shrink-0 items-center gap-2 xl:flex">
        {assigneeName ? (
          <>
            <Avatar className="h-6 w-6 shrink-0">
              <AvatarFallback className="text-[10px]">{assigneeName.charAt(0)}</AvatarFallback>
            </Avatar>
            <span className="truncate text-xs text-muted-foreground">{assigneeName}</span>
          </>
        ) : (
          <span className="truncate text-xs italic text-muted-foreground/60">Unassigned</span>
        )}
      </div>

      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/40 transition-all group-hover:translate-x-0.5 group-hover:text-muted-foreground" />
    </>
  );

  return (
    <Link
      href={`/dashboard/tickets/${ticket.id}`}
      className={cn(
        "group flex items-center gap-3 border-b border-border/70 px-4 py-3.5 transition-colors last:border-0 hover:bg-accent/50",
        selected && "bg-primary/[0.04] shadow-[inset_3px_0_0_0_hsl(var(--primary))] hover:bg-primary/[0.06]"
      )}
    >
      {rowContent}
    </Link>
  );
}