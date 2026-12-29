"use client";

import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api-client";
import { cn, ticketNumber } from "@/lib/utils";
import {
  CircleNotch,
  MagnifyingGlass,
  Ticket,
  X,
} from "@phosphor-icons/react/ssr";

export type TicketPickerOption = {
  id: string;
  number: number | null;
  subject: string;
  customerName?: string | null;
};

type TicketSearchResponse = {
  tickets: Array<{
    ticket: { id: string; number: number; subject: string };
    customerName?: string | null;
  }>;
};

function ticketLabel(t: TicketPickerOption): string {
  return t.number !== null ? ticketNumber(t.number) : "Ticket";
}

export function TicketSearchPicker({
  selected,
  initialTickets,
  onSelect,
  onClear,
}: {
  selected: TicketPickerOption | null;
  initialTickets: TicketPickerOption[];
  onSelect: (ticket: TicketPickerOption) => void;
  onClear: () => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState<TicketPickerOption[]>([]);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  useEffect(() => {
    const q = query.trim();
    setError("");
    if (!q) {
      setLoading(false);
      setResults(initialTickets.slice(0, 10));
      return;
    }
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(() => {
      api<TicketSearchResponse>(
        `/api/tickets?search=${encodeURIComponent(q)}&limit=25`,
      )
        .then((res) => {
          if (cancelled) return;
          setResults(
            (res.tickets ?? []).map((row) => ({
              id: row.ticket.id,
              number: row.ticket.number,
              subject: row.ticket.subject,
              customerName: row.customerName ?? null,
            })),
          );
        })
        .catch((e: unknown) => {
          if (cancelled) return;
          setResults([]);
          setError(
            e instanceof Error ? e.message : "Could not search tickets.",
          );
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, initialTickets]);

  const trimmedQuery = query.trim();

  return (
    <div ref={containerRef} className="relative">
      {selected && (
        <div className="mb-2 flex items-start justify-between gap-2 rounded-md border border-primary/25 bg-primary/5 px-3 py-2">
          <div className="flex min-w-0 items-start gap-2">
            <Ticket className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <div className="min-w-0">
              <p className="text-xs font-medium leading-snug text-foreground">
                <span className="font-mono tabular-nums text-primary">
                  {ticketLabel(selected)}
                </span>{" "}
                <span className="break-words">{selected.subject}</span>
              </p>
              {selected.customerName && (
                <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                  {selected.customerName}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              onClear();
              setQuery("");
            }}
            aria-label="Remove linked ticket"
            className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-primary/10 hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="relative">
        <MagnifyingGlass className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          id="task-ticket-search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          placeholder={
            selected
              ? "Search to change ticket (#ID, subject or customer)…"
              : "Search by ticket ID, subject or customer…"
          }
          aria-label="Search tickets"
          aria-expanded={open}
          role="combobox"
          autoComplete="off"
          className="h-9 pl-9 text-xs"
        />
      </div>
      <p className="mt-1 text-[11px] text-muted-foreground">
        Type a ticket number like #1042, a ticket ID, subject or customer name.
      </p>

      {open && (
        <div
          role="listbox"
          aria-label="Ticket search results"
          className="mt-1.5 max-h-56 overflow-y-auto rounded-md border border-border bg-card p-1 shadow-md"
        >
          {loading ? (
            <p className="flex items-center gap-1.5 px-2 py-2 text-xs text-muted-foreground">
              <CircleNotch className="h-3.5 w-3.5 animate-spin" /> Searching
              tickets…
            </p>
          ) : error ? (
            <p className="px-2 py-2 text-xs text-destructive">{error}</p>
          ) : results.length === 0 ? (
            <p className="px-2 py-2 text-xs text-muted-foreground">
              {trimmedQuery
                ? `No tickets match “${trimmedQuery}”.`
                : "No tickets available to link."}
            </p>
          ) : (
            <>
              {!trimmedQuery && initialTickets.length > 10 && (
                <p className="px-2 pb-1 pt-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
                  Recent tickets — type to search all
                </p>
              )}
              {results.map((ticket) => (
                <button
                  key={ticket.id}
                  type="button"
                  role="option"
                  aria-selected={selected?.id === ticket.id}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onSelect(ticket);
                    setQuery("");
                    setOpen(false);
                  }}
                  className={cn(
                    "flex w-full items-start gap-2 rounded px-2 py-1.5 text-left transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none",
                    selected?.id === ticket.id && "bg-primary/5",
                  )}
                >
                  <span className="mt-0.5 shrink-0 font-mono text-[11px] font-medium tabular-nums text-primary">
                    {ticketLabel(ticket)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs text-foreground">
                      {ticket.subject}
                    </span>
                    {ticket.customerName && (
                      <span className="block truncate text-[10.5px] text-muted-foreground">
                        {ticket.customerName}
                      </span>
                    )}
                  </span>
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
