"use client";

import { useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { Bookmark, Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";

type SavedView = { id: string; name: string; filters: Record<string, string> };

function toQuery(filters: Record<string, string>): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) {
    if (v && v !== "all") params.set(k, v);
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export function SavedViews({ views, currentFilters }: { views: SavedView[]; currentFilters: Record<string, string> }) {
  const router = useRouter();
  const pathname = usePathname();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);

  async function save() {
    if (!name.trim()) return;
    setBusy(true);
    try {
      await api("/api/manage/saved-views", { method: "POST", body: { name: name.trim(), filters: currentFilters } });
      setName("");
      setShow(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    try {
      await api(`/api/manage/saved-views/${id}`, { method: "DELETE" });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="mb-2 flex items-center justify-between px-3">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Saved views</p>
        <button onClick={() => setShow((s) => !s)} className="text-muted-foreground hover:text-primary" title="Save current filters as a view">
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>
      {show && (
        <div className="mb-2 space-y-1.5 px-3">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="View name"
            className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
          />
          <button onClick={save} disabled={busy || !name.trim()} className="w-full rounded-md bg-primary py-1.5 text-xs font-medium text-white disabled:opacity-50">
            Save current view
          </button>
        </div>
      )}
      {views.length === 0 && !show && <p className="px-3 text-xs text-muted-foreground">None yet — use + to save filters.</p>}
      <div className="space-y-0.5">
        {views.map((v) => {
          const qs = toQuery(v.filters);
          return (
            <div key={v.id} className="group flex items-center">
              <button
                onClick={() => router.push(`${pathname}${qs}`)}
                className={cn("flex flex-1 items-center gap-2 rounded-lg px-3 py-1.5 text-left text-sm text-muted-foreground hover:bg-slate-100 hover:text-foreground")}
              >
                <Bookmark className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{v.name}</span>
              </button>
              <button onClick={() => remove(v.id)} disabled={busy} className="p-1 text-muted-foreground opacity-0 transition hover:text-rose-600 group-hover:opacity-100" title="Delete view">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
