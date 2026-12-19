"use client";

import { useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { Bookmark, Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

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
        <button
          type="button"
          onClick={() => setShow((s) => !s)}
          className={cn(
            "inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
            show && "bg-muted text-foreground"
          )}
          title="Save current filters as a view"
          aria-label="Save current filters as a view"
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
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void save(); } }}
            placeholder="View name"
            className="h-8 px-2.5 text-xs"
          />
          <Button size="sm" onClick={save} disabled={busy || !name.trim()} className="w-full text-xs">
            Save current view
          </Button>
        </div>
      )}
      {views.length === 0 && !show && <p className="px-3 py-1 text-xs text-muted-foreground">None yet — use + to save filters.</p>}
      <div className="space-y-0.5">
        {views.map((v) => {
          const qs = toQuery(v.filters);
          return (
            <div key={v.id} className="group flex items-center">
              <button
                type="button"
                onClick={() => router.push(`${pathname}${qs}`)}
                className={cn("flex flex-1 items-center gap-2 rounded-lg px-3 py-1.5 text-left text-[13px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground")}
              >
                <Bookmark className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{v.name}</span>
              </button>
              <button
                type="button"
                onClick={() => remove(v.id)}
                disabled={busy}
                className="mr-1 rounded-md p-1 text-muted-foreground opacity-0 transition hover:bg-destructive/10 hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
                title="Delete view"
                aria-label={`Delete view ${v.name}`}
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
