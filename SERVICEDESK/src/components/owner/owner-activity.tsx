"use client";

import { useMemo, useState } from "react";
import {
  Pulse,
  Funnel,
  MagnifyingGlass,
  ShieldCheck,
  UserGear,
} from "@phosphor-icons/react/ssr";
import type { PlatformAuditView } from "@/lib/services/platform";
import { cn } from "@/lib/utils";
import {
  OwnerCard,
  OwnerPageHeader,
  actionLabel,
  formatDateTime,
  timeAgo,
} from "@/components/owner/owner-ui";

function categoryOf(
  action: string,
): "tenant" | "license" | "owner" | "auth" | "other" {
  if (action.startsWith("platform.tenant") || action.startsWith("tenant."))
    return "tenant";
  if (action.includes("license")) return "license";
  if (action.includes("owner")) return "owner";
  if (action.includes("login") || action.includes("auth")) return "auth";
  return "other";
}

const CATEGORIES = [
  { key: "all", label: "Everything" },
  { key: "tenant", label: "Tenants" },
  { key: "license", label: "Licenses" },
  { key: "owner", label: "Owners" },
  { key: "auth", label: "Sign-ins" },
] as const;

const CATEGORY_STYLES: Record<string, string> = {
  tenant: "border-border bg-muted/60 text-foreground",
  license: "border-primary/25 bg-primary-soft text-primary",
  owner:
    "border-status-resolved/25 bg-status-resolved-soft text-status-resolved",
  auth: "border-status-pending/25 bg-status-pending-soft text-status-pending",
  other: "border-border bg-muted/60 text-foreground",
};

export function OwnerActivity({ audit }: { audit: PlatformAuditView[] }) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string>("all");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return audit.filter((a) => {
      if (category !== "all" && categoryOf(a.action) !== category) return false;
      if (!q) return true;
      const hay =
        `${a.action} ${a.actorName ?? ""} ${a.entityType} ${JSON.stringify(a.details)}`.toLowerCase();
      return hay.includes(q);
    });
  }, [audit, search, category]);

  return (
    <div>
      <OwnerPageHeader
        eyebrow="Audit trail"
        title="Operator activity"
        description="Every platform action - sign-ins, workspace provisioning, license changes and owner management - recorded with actor and details."
      />

      <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1.5 rounded-xl border border-border bg-muted/60 p-1">
          {CATEGORIES.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => setCategory(c.key)}
              className={cn(
                "rounded-lg px-3 py-1.5 text-xs font-medium transition",
                category === c.key
                  ? "bg-muted/60 text-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-primary",
              )}
            >
              {c.label}
            </button>
          ))}
        </div>
        <div className="relative w-full lg:max-w-xs">
          <MagnifyingGlass className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search actions, actors, details…"
            className="h-10 w-full rounded-xl border border-border bg-muted/60 pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground/70 outline-none transition focus:border-ring focus:ring-2 focus:ring-ring/30"
          />
        </div>
      </div>

      <OwnerCard className="overflow-hidden">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-16 text-center text-sm text-muted-foreground">
            <Funnel className="h-5 w-5 text-muted-foreground/70" />
            {audit.length === 0
              ? "No platform activity yet."
              : "No events match that filter."}
          </div>
        ) : (
          <ul className="divide-y divide-divider">
            {filtered.map((a) => {
              const cat = categoryOf(a.action);
              const details = Object.entries(a.details);
              return (
                <li
                  key={a.id}
                  className="px-5 py-4 transition hover:bg-accent sm:px-6"
                >
                  <div className="flex flex-wrap items-start gap-3">
                    <span
                      className={cn(
                        "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border",
                        CATEGORY_STYLES[cat],
                      )}
                    >
                      {cat === "auth" ? (
                        <ShieldCheck className="h-3.5 w-3.5" />
                      ) : cat === "owner" ? (
                        <UserGear className="h-3.5 w-3.5" />
                      ) : (
                        <Pulse className="h-3.5 w-3.5" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <p className="text-sm font-medium capitalize text-foreground">
                          {actionLabel(a.action)}
                        </p>
                        <code className="rounded-md bg-muted/60 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                          {a.action}
                        </code>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">
                          {a.actorName ?? "System"}
                        </span>
                        <span className="mx-1.5 text-muted-foreground/70">
                          ·
                        </span>
                        {a.entityType}
                        {a.entityId && (
                          <span className="ml-1 font-mono text-[10px] text-muted-foreground/70">
                            {a.entityId.slice(0, 8)}
                          </span>
                        )}
                      </p>
                      {details.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {details.slice(0, 8).map(([k, v]) => (
                            <span
                              key={k}
                              className="max-w-full truncate rounded-lg border border-border bg-muted/60 px-2 py-0.5 text-[10px] text-muted-foreground"
                            >
                              <span className="text-muted-foreground">
                                {k}:
                              </span>
                              {""}
                              <span className="font-mono text-foreground">
                                {typeof v === "object"
                                  ? JSON.stringify(v)
                                  : String(v)}
                              </span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-[11px] text-muted-foreground">
                        {timeAgo(a.createdAt)}
                      </p>
                      <p className="mt-0.5 text-[10px] text-muted-foreground/70">
                        {formatDateTime(a.createdAt)}
                      </p>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </OwnerCard>

      <p className="mt-3 px-1 text-[11px] text-muted-foreground">
        Showing {filtered.length} of the latest {audit.length} platform events.
        License changes are also written to the affected workspace&apos;s own
        audit log.
      </p>
    </div>
  );
}
