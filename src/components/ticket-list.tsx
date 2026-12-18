"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { TicketRow } from "@/components/ticket-row";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api-client";
import { Loader2, X, ChevronLeft, ChevronRight } from "lucide-react";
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
    [rows, safePage]
  );
  const pageIds = useMemo(() => pagedRows.map((r) => r.ticket.id), [pagedRows]);
  const allSelected = pageIds.length > 0 && pageIds.every((id) => selected.includes(id));
  const rangeStart = rows.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * PAGE_SIZE, rows.length);

  // Reset to page 1 whenever the underlying row set changes (new filter/queue)
  useEffect(() => {
    setPage(1);
  }, [rows]);

  function toggle(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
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
      setMessage(`${res.updated} ticket${res.updated === 1 ? "" : "s"} updated.`);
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
        <Select value={value} onChange={(e) => setValue(e.target.value)} className="h-9 w-44">
          <option value="">Assign to…</option>
          <option value="unassigned">Unassigned</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </Select>
      );
    }
    if (action === "team") {
      return (
        <Select value={value} onChange={(e) => setValue(e.target.value)} className="h-9 w-44">
          <option value="">Move to team…</option>
          {teams.map((t) => (
            <option key={t.id} value={t.id}>{t.name}</option>
          ))}
        </Select>
      );
    }
    if (action === "status") {
      return (
        <Select value={value} onChange={(e) => setValue(e.target.value)} className="h-9 w-36">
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
        <Select value={value} onChange={(e) => setValue(e.target.value)} className="h-9 w-36">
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
        <Select value={value} onChange={(e) => setValue(e.target.value)} className="h-9 w-44">
          <option value="">Set type…</option>
          <option value="question">Question</option>
          <option value="incident">Incident</option>
          <option value="problem">Problem</option>
          <option value="feature">Feature request</option>
        </Select>
      );
    }
    return (
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        list="existing-tags"
        placeholder="Tag name"
        className="h-9 w-40 rounded-md border border-input bg-background px-3 text-sm"
      />
    );
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-4 py-2.5">
        <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <input
            type="checkbox"
            checked={allSelected}
            onChange={(e) =>
              setSelected(e.target.checked ? [...new Set([...selected, ...pageIds])] : selected.filter((id) => !pageIds.includes(id)))
            }
            className="h-4 w-4 rounded border-input accent-primary"
          />
          {selected.length ? `${selected.length} selected` : "Select page"}
        </label>
        {selected.length > 0 && (
          <>
            <span className="text-muted-foreground/50">|</span>
            <Select value={action} onChange={(e) => { setAction(e.target.value); setValue(""); }} className="h-9 w-40">
              <option value="assign">Assign</option>
              <option value="team">Move to team</option>
              <option value="status">Change status</option>
              <option value="priority">Change priority</option>
              <option value="type">Change type</option>
              <option value="add_tag">Add tag</option>
            </Select>
            {valueControl()}
            <Button size="sm" variant="brand" className="h-9" onClick={applyBulk} disabled={busy}>
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Apply
            </Button>
            <button onClick={() => setSelected([])} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
              <X className="h-3.5 w-3.5" /> Clear
            </button>
            {message && <span className="text-xs text-muted-foreground">{message}</span>}
          </>
        )}
      </div>
      <datalist id="existing-tags">
        {tagNames.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>

      {rows.length === 0 ? (
        <div className="p-14 text-center text-sm text-muted-foreground">
          No tickets match this view. Try another queue or clear the filters.
        </div>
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
          <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-muted/40 px-4 py-3">
            <p className="text-xs text-muted-foreground">
              Showing <span className="font-medium text-foreground">{rangeStart}</span>–
              <span className="font-medium text-foreground">{rangeEnd}</span> of{" "}
              <span className="font-medium text-foreground">{rows.length}</span> tickets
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
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="px-3 text-xs font-medium text-muted-foreground">
                Page {safePage} of {totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                className="h-8 w-8 p-0"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage >= totalPages}
                aria-label="Next page"
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
