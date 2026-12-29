"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { TicketRow } from "@/components/ticket-row";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { EmptyState } from "@/components/empty-state";
import { api } from "@/lib/api-client";
import {
  CircleNotch,
  X,
  CaretLeft,
  CaretRight,
  MagnifyingGlassMinus,
  Check,
} from "@phosphor-icons/react/ssr";
import { cn } from "@/lib/utils";
import type { Ticket } from "@/lib/db/schema";

const PAGE_SIZE = 15;

type Row = {
  ticket: Ticket;
  customerName: string | null;
  customerEmail?: string | null;
  assigneeName?: string | null;
  teamName?: string | null;
  liveSla?: string;
};

export function TicketList({
  rows,
  agents,
  teams,
  tagNames,
}: {
  rows: Row[];
  agents: { id: string; name: string }[];
  teams: { id: string; name: string }[];
  tagNames: string[];
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>([]);
  const [action, setAction] = useState("assign");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [page, setPage] = useState(1);

  // Pagination
  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedRows = useMemo(
    () => rows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [rows, safePage],
  );
  const pageIds = useMemo(() => pagedRows.map((r) => r.ticket.id), [pagedRows]);
  const allSelected =
    pageIds.length > 0 && pageIds.every((id) => selected.includes(id));
  const rangeStart = rows.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * PAGE_SIZE, rows.length);

  // Reset to page 1 and drop selections for tickets no longer in the list
  // whenever the underlying row set changes (new filter/queue).
  useEffect(() => {
    setPage(1);
    const visible = new Set(rows.map((r) => r.ticket.id));
    setSelected((prev) => {
      const next = prev.filter((id) => visible.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [rows]);

  function toggle(id: string) {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  async function applyBulk() {
    if (!selected.length) return;
    if ((action === "assign" || action === "team") && !value) {
      setMessage("Choose who or which team to apply this to.");
      return;
    }
    if (action === "add_tag" && !value.trim()) {
      setMessage("Enter a tag name.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const res = await api<{ updated: number }>("/api/tickets/bulk", {
        method: "POST",
        body: { ids: selected, action, value: value || null },
      });
      setMessage(
        `${res.updated} ticket${res.updated === 1 ? "" : "s"} updated.`,
      );
      setSelected([]);
      setValue("");
      router.refresh();
    } catch (e: any) {
      setMessage(e.message ?? "Bulk update failed.");
    } finally {
      setBusy(false);
    }
  }

  const valueControl = () => {
    if (action === "assign") {
      return (
        <Select
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="h-9 w-44"
        >
          <option value="">Assign to…</option>
          <option value="unassigned">Unassigned</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </Select>
      );
    }
    if (action === "team") {
      return (
        <Select
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="h-9 w-44"
        >
          <option value="">Move to team…</option>
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </Select>
      );
    }
    if (action === "status") {
      return (
        <Select
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="h-9 w-36"
        >
          <option value="">Set status…</option>
          <option value="open">Open</option>
          <option value="pending">Pending</option>
          <option value="resolved">Resolved</option>
          <option value="closed">Closed</option>
        </Select>
      );
    }
    if (action === "priority") {
      return (
        <Select
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="h-9 w-36"
        >
          <option value="">Set priority…</option>
          <option value="low">Low</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
          <option value="urgent">Urgent</option>
        </Select>
      );
    }
    if (action === "type") {
      return (
        <Select
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="h-9 w-44"
        >
          <option value="">Set type…</option>
          <option value="question">Question</option>
          <option value="incident">Incident</option>
          <option value="problem">Problem</option>
          <option value="feature">Feature request</option>
        </Select>
      );
    }
    return (
      <Input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void applyBulk();
          }
        }}
        list="existing-tags"
        placeholder="Tag name"
        aria-label="Tag name"
        className="h-9 w-40"
      />
    );
  };

  const pageNumbers = useMemo(() => {
    if (totalPages <= 7)
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    const set = new Set<number>([
      1,
      totalPages,
      safePage,
      safePage - 1,
      safePage + 1,
    ]);
    return [...set]
      .filter((n) => n >= 1 && n <= totalPages)
      .sort((a, b) => a - b);
  }, [totalPages, safePage]);

  return (
    <div>
      <div
        className={cn(
          "flex flex-wrap items-center gap-2 border-b px-4 py-2.5 transition-colors",
          selected.length > 0 ? "bg-primary/[0.045]" : "bg-muted/40",
        )}
      >
        <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-muted-foreground">
          <input
            type="checkbox"
            checked={allSelected}
            onChange={(e) =>
              setSelected(
                e.target.checked
                  ? [...new Set([...selected, ...pageIds])]
                  : selected.filter((id) => !pageIds.includes(id)),
              )
            }
            className="h-4 w-4 rounded border-input accent-primary"
          />
          {selected.length ? (
            <span className="inline-flex items-center gap-1.5 text-primary">
              <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground tabular-nums">
                {selected.length}
              </span>
              selected
            </span>
          ) : (
            "Select page"
          )}
        </label>
        {selected.length > 0 && (
          <>
            <span className="mx-1 h-4 w-px bg-border" />
            <Select
              value={action}
              onChange={(e) => {
                setAction(e.target.value);
                setValue("");
              }}
              aria-label="Bulk action"
              className="h-9 w-40"
            >
              <option value="assign">Assign</option>
              <option value="team">Move to team</option>
              <option value="status">Change status</option>
              <option value="priority">Change priority</option>
              <option value="type">Change type</option>
              <option value="add_tag">Add tag</option>
            </Select>
            {valueControl()}
            <Button
              size="sm"
              variant="brand"
              className="h-9"
              onClick={applyBulk}
              disabled={busy}
            >
              {busy ? (
                <CircleNotch className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}{" "}
              Apply
            </Button>
            <button
              type="button"
              onClick={() => {
                setSelected([]);
                setMessage("");
              }}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" /> Clear
            </button>
            {message && (
              <span
                role="status"
                aria-live="polite"
                className="text-xs text-muted-foreground"
              >
                {message}
              </span>
            )}
          </>
        )}
        {selected.length === 0 && message && (
          <span
            role="status"
            aria-live="polite"
            className="text-xs text-muted-foreground"
          >
            {message}
          </span>
        )}
      </div>
      <datalist id="existing-tags">
        {tagNames.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>

      {rows.length === 0 ? (
        <EmptyState
          icon={<MagnifyingGlassMinus className="h-6 w-6" />}
          title="No matching tickets"
          description="No tickets match this view. Try another queue or clear the filters."
        />
      ) : (
        <>
          <div className="divide-y">
            {pagedRows.map((row) => (
              <TicketRow
                key={row.ticket.id}
                ticket={row.ticket}
                customerName={row.customerName}
                assigneeName={row.assigneeName}
                teamName={row.teamName}
                liveSla={row.liveSla}
                selected={selected.includes(row.ticket.id)}
                onToggle={toggle}
              />
            ))}
          </div>

          {/* Pagination footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-divider bg-muted/35 px-4 py-3">
            <p className="text-xs text-muted-foreground">
              Showing{" "}
              <span className="font-medium text-foreground">{rangeStart}</span>-
              <span className="font-medium text-foreground">{rangeEnd}</span> of
              {""}
              <span className="font-medium text-foreground">
                {rows.length}
              </span>{" "}
              tickets
            </p>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="sm"
                className="h-8 w-8 p-0"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={safePage <= 1}
                aria-label="Previous page"
              >
                <CaretLeft className="h-4 w-4" />
              </Button>
              <div className="flex items-center gap-0.5">
                {pageNumbers.map((n, i) => {
                  const prev = pageNumbers[i - 1];
                  const gap = prev !== undefined && n - prev > 1;
                  return (
                    <span key={n} className="flex items-center gap-0.5">
                      {gap && (
                        <span className="px-1 text-xs text-muted-foreground">
                          …
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setPage(n)}
                        aria-label={`Page ${n}`}
                        aria-current={n === safePage ? "page" : undefined}
                        className={cn(
                          "inline-flex h-8 min-w-8 items-center justify-center rounded-lg px-2 text-xs font-medium tabular-nums transition-colors",
                          n === safePage
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:bg-muted hover:text-foreground",
                        )}
                      >
                        {n}
                      </button>
                    </span>
                  );
                })}
              </div>
              <Button
                variant="outline"
                size="sm"
                className="h-8 w-8 p-0"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage >= totalPages}
                aria-label="Next page"
              >
                <CaretRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
