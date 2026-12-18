"use client";

import { useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { Layers, Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";

export type SharedQueue = {
  id: string;
  name: string;
  description: string | null;
  departmentId: string | null;
  filters: Record<string, string>;
  isActive: boolean;
};

const FILTER_KEYS = ["status", "priority", "type", "tag", "assigneeId", "channel", "sort"] as const;

function stripFilters(filters: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of FILTER_KEYS) {
    const v = filters[k];
    if (v && v !== "all") out[k] = v;
  }
  return out;
}

export function SharedQueues({
  queues,
  departments,
  currentFilters,
  activeQueueId,
}: {
  queues: SharedQueue[];
  departments: { id: string; name: string }[];
  currentFilters: Record<string, string>;
  activeQueueId: string | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [show, setShow] = useState(false);
  const [name, setName] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function create() {
    if (!name.trim()) return;
    setBusy(true);
    setError("");
    try {
      await api("/api/manage/queues", {
        method: "POST",
        body: {
          name: name.trim(),
          filters: stripFilters(currentFilters),
          departmentId: departmentId || null,
        },
      });
      setName("");
      setDepartmentId("");
      setShow(false);
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Could not create queue");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (!confirm("Delete this shared queue?")) return;
    setBusy(true);
    try {
      await api(`/api/manage/queues/${id}`, { method: "DELETE" });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const active = queues.filter((q) => q.isActive !== false);

  return (
    <div>
      <div className="mb-2 flex items-center justify-between px-3">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Shared queues</p>
        <button onClick={() => setShow((s) => !s)} className="text-muted-foreground hover:text-primary" title="Save current filters as a shared queue">
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>
      {show && (
        <div className="mb-2 space-y-1.5 px-3">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Queue name"
            className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
          />
          <select
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
            className="h-8 w-full rounded-md border border-input bg-background px-1.5 text-xs"
          >
            <option value="">Tenant-wide</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
          <p className="text-[10px] text-muted-foreground">Saves the filters currently applied.</p>
          {error && <p className="text-[11px] text-destructive">{error}</p>}
          <button
            onClick={create}
            disabled={busy || !name.trim()}
            className="w-full rounded-md bg-primary py-1.5 text-xs font-medium text-white disabled:opacity-50"
          >
            Create queue
          </button>
        </div>
      )}
      {active.length === 0 && !show && <p className="px-3 text-xs text-muted-foreground">None yet — use + to share filters.</p>}
      <div className="space-y-0.5">
        {active.map((q) => {
          const isActive = activeQueueId === q.id;
          return (
            <div key={q.id} className="group flex items-center">
              <button
                onClick={() => router.push(`${pathname}?queueId=${q.id}`)}
                className={cn(
                  "flex flex-1 items-center gap-2 rounded-lg px-3 py-1.5 text-left text-sm transition-all",
                  isActive ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-slate-100 hover:text-foreground"
                )}
                title={q.description ?? undefined}
              >
                <Layers className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{q.name}</span>
              </button>
              <button
                onClick={() => remove(q.id)}
                disabled={busy}
                className="p-1 text-muted-foreground opacity-0 transition hover:text-rose-600 group-hover:opacity-100"
                title="Delete queue"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
