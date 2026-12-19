"use client";

import { useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { Layers, Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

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
        <button
          type="button"
          onClick={() => setShow((s) => !s)}
          className={cn(
            "inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
            show && "bg-muted text-foreground"
          )}
          title="Save current filters as a shared queue"
          aria-label="Save current filters as a shared queue"
          aria-expanded={show}
        >
          <Plus className={cn("h-3.5 w-3.5 transition-transform", show && "rotate-45")} />
        </button>
      </div>
      {show && (
        <div className="mb-2 space-y-2 px-3">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Queue name"
            className="h-8 px-2.5 text-xs"
          />
          <Select
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
            className="h-8 px-2.5 pr-8 text-xs"
            aria-label="Queue department"
          >
            <option value="">Tenant-wide</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </Select>
          <p className="text-[10px] leading-relaxed text-muted-foreground">Saves the filters currently applied.</p>
          {error && <p className="text-[11px] text-destructive">{error}</p>}
          <Button size="sm" onClick={create} disabled={busy || !name.trim()} className="w-full text-xs">
            Create queue
          </Button>
        </div>
      )}
      {active.length === 0 && !show && <p className="px-3 py-1 text-xs text-muted-foreground">None yet — use + to share filters.</p>}
      <div className="space-y-0.5">
        {active.map((q) => {
          const isActive = activeQueueId === q.id;
          return (
            <div key={q.id} className="group flex items-center">
              <button
                type="button"
                onClick={() => router.push(`${pathname}?queueId=${q.id}`)}
                className={cn(
                  "flex flex-1 items-center gap-2 rounded-lg px-3 py-1.5 text-left text-[13px] transition-all",
                  isActive
                    ? "bg-primary/10 font-medium text-primary shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.18)]"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                )}
                title={q.description ?? undefined}
              >
                <Layers className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{q.name}</span>
              </button>
              <button
                type="button"
                onClick={() => remove(q.id)}
                disabled={busy}
                className="mr-1 rounded-md p-1 text-muted-foreground opacity-0 transition hover:bg-destructive/10 hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
                title="Delete queue"
                aria-label={`Delete queue ${q.name}`}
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
