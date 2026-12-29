"use client";

import { useMemo, useState } from "react";
import {
  ACCESS_MODULES,
  moduleSupportsManage,
  type ModuleAccessLevel,
  type ModuleSelection,
} from "@/lib/authz/modules";
import { cn } from "@/lib/utils";
import {
  BookOpen,
  Briefcase,
  Buildings,
  ChartBar,
  ChatCircleDots,
  ChatTeardropText,
  CheckCircle,
  ClipboardText,
  CreditCard,
  Database,
  Eye,
  Gear,
  GitBranch,
  Lightning,
  MagnifyingGlass,
  PaintBrush,
  Phone,
  Plugs,
  Sparkle,
  SquaresFour,
  Stack,
  Ticket,
  Timer,
  Users,
  UsersThree,
  X,
} from "@phosphor-icons/react/ssr";

const MODULE_ICONS: Record<string, any> = {
  tickets: Ticket,
  live_chat: ChatCircleDots,
  supervisor_monitor: Eye,
  call_center: Phone,
  customers: UsersThree,
  companies: Briefcase,
  web_forms: ClipboardText,
  custom_modules: SquaresFour,
  knowledge: BookOpen,
  canned_replies: ChatTeardropText,
  analytics: ChartBar,
  automations: Lightning,
  workflows: GitBranch,
  approvals: CheckCircle,
  sla: Timer,
  agents_teams: Users,
  organisation: Buildings,
  workspace: PaintBrush,
  settings: Gear,
  integrations: Plugs,
  data: Database,
  billing: CreditCard,
  ai_copilot: Sparkle,
};

const CATEGORY_ICONS: Record<string, any> = {
  Support: ChatCircleDots,
  Customers: UsersThree,
  Content: BookOpen,
  Operations: Lightning,
  Insights: ChartBar,
  People: Users,
  Administration: Gear,
};

/**
 * Job-description-friendly module picker.
 *
 * Each module can be off, view-only or manage (where the module supports
 * management actions). The output is the normalized selection stored on the
 * agent's access profile / invitation.
 */
export function ModuleAccessPicker({
  value,
  onChange,
  disabled = false,
}: {
  value: ModuleSelection[];
  onChange: (next: ModuleSelection[]) => void;
  disabled?: boolean;
}) {
  const [query, setQuery] = useState("");
  const byKey = useMemo(
    () => new Map(value.map((m) => [m.key, m.level])),
    [value],
  );
  const groups = useMemo(() => {
    const map = new Map<string, typeof ACCESS_MODULES>();
    for (const mod of ACCESS_MODULES) {
      const list = map.get(mod.category) ?? [];
      list.push(mod);
      map.set(mod.category, list);
    }
    return [...map.entries()];
  }, []);

  const normalizedQuery = query.trim().toLowerCase();
  const visibleGroups = useMemo(() => {
    if (!normalizedQuery) return groups;
    return groups
      .map(([category, modules]) => {
        const matches = modules.filter((mod) =>
          `${mod.label} ${mod.description} ${category}`
            .toLowerCase()
            .includes(normalizedQuery),
        );
        return [category, matches] as [string, typeof ACCESS_MODULES];
      })
      .filter(([, modules]) => modules.length > 0);
  }, [groups, normalizedQuery]);

  function setLevel(key: string, level: ModuleAccessLevel | "none") {
    if (disabled) return;
    const rest = value.filter((m) => m.key !== key);
    if (level === "none") {
      onChange(rest);
    } else {
      onChange([...rest, { key, level }]);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <MagnifyingGlass
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search modules..."
            aria-label="Search modules"
            disabled={disabled}
            className="h-9 w-full rounded-lg border border-input bg-card pl-9 pr-8 text-sm text-foreground shadow-xs outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground/65 hover:border-foreground/25 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 disabled:opacity-60"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear module search"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          <span className="font-semibold tabular-nums text-foreground">
            {value.length}
          </span>{" "}
          module{value.length === 1 ? "" : "s"} active
        </p>
      </div>

      {visibleGroups.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border bg-muted/20 px-4 py-10 text-center">
          <MagnifyingGlass className="h-5 w-5 text-muted-foreground/70" />
          <p className="text-sm font-medium text-foreground">
            No modules match &ldquo;{query.trim()}&rdquo;
          </p>
          <p className="text-xs text-muted-foreground">
            Try a broader term like &ldquo;tickets&rdquo; or
            &ldquo;reports&rdquo;.
          </p>
        </div>
      ) : (
        visibleGroups.map(([category, modules]) => {
          const CategoryIcon = CATEGORY_ICONS[category] ?? Stack;
          const activeInCategory = modules.filter((mod) =>
            byKey.has(mod.key),
          ).length;
          return (
            <section key={category} className="space-y-2.5">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                  <CategoryIcon className="h-3.5 w-3.5" weight="duotone" />
                </span>
                <h4 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  {category}
                </h4>
                <span className="h-px flex-1 bg-divider" />
                <span className="tabular-nums text-[10.5px] font-medium text-muted-foreground">
                  {activeInCategory}/{modules.length} active
                </span>
              </div>

              <div className="grid items-start gap-2.5 md:grid-cols-2">
                {modules.map((mod) => {
                  const selected = byKey.get(mod.key);
                  const canManage = moduleSupportsManage(mod);
                  const Icon = MODULE_ICONS[mod.key] ?? Stack;
                  return (
                    <div
                      key={mod.key}
                      className={cn(
                        "group flex flex-col gap-3 rounded-xl border p-3.5 transition-all",
                        selected
                          ? "border-primary/35 bg-primary/[0.035] shadow-[0_0_0_1px_hsl(var(--primary)/0.06)]"
                          : "border-border bg-card hover:border-primary/25 hover:shadow-xs",
                        disabled && "opacity-70",
                      )}
                    >
                      <div className="flex items-start gap-3">
                        <span
                          className={cn(
                            "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors",
                            selected
                              ? "bg-primary text-primary-foreground"
                              : "bg-muted text-muted-foreground group-hover:bg-primary/10 group-hover:text-primary",
                          )}
                        >
                          <Icon className="h-[18px] w-[18px]" weight="duotone" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="text-sm font-semibold leading-tight text-foreground">
                              {mod.label}
                            </p>
                            {selected && (
                              <span
                                className={cn(
                                  "rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-[0.05em]",
                                  selected === "manage"
                                    ? "bg-primary text-primary-foreground"
                                    : "bg-primary/10 text-primary",
                                )}
                              >
                                {selected}
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                            {mod.description}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={cn(
                            "text-[10.5px] font-medium",
                            selected ? "text-primary" : "text-muted-foreground",
                          )}
                        >
                          {selected === "manage"
                            ? "Full management"
                            : selected === "view"
                              ? "Read-only access"
                              : "No access"}
                        </span>
                        <div
                          className="inline-flex shrink-0 rounded-lg border border-border bg-muted/50 p-0.5"
                          role="group"
                          aria-label={`${mod.label} access`}
                        >
                          <button
                            type="button"
                            disabled={disabled}
                            aria-pressed={selected === undefined}
                            onClick={() => setLevel(mod.key, "none")}
                            className={cn(
                              "rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50",
                              selected === undefined
                                ? "bg-card text-foreground shadow-xs"
                                : "text-muted-foreground hover:text-foreground",
                            )}
                          >
                            Off
                          </button>
                          <button
                            type="button"
                            disabled={disabled}
                            aria-pressed={selected === "view"}
                            onClick={() => setLevel(mod.key, "view")}
                            className={cn(
                              "rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50",
                              selected === "view"
                                ? "bg-primary text-primary-foreground shadow-xs"
                                : "text-muted-foreground hover:text-foreground",
                            )}
                          >
                            View
                          </button>
                          {canManage && (
                            <button
                              type="button"
                              disabled={disabled}
                              aria-pressed={selected === "manage"}
                              onClick={() => setLevel(mod.key, "manage")}
                              className={cn(
                                "rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50",
                                selected === "manage"
                                  ? "bg-primary text-primary-foreground shadow-xs"
                                  : "text-muted-foreground hover:text-foreground",
                              )}
                            >
                              Manage
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}
