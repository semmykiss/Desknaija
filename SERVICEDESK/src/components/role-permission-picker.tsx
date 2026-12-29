"use client";

import { useMemo, useState } from "react";
import {
  Anchor,
  BookOpen,
  Briefcase,
  Buildings,
  CaretDown,
  ChartBar,
  ChatCircleDots,
  ChatTeardropText,
  Check,
  CheckCircle,
  ClockCounterClockwise,
  CreditCard,
  Database,
  Eye,
  Gear,
  GitBranch,
  Globe,
  IdentificationCard,
  Key,
  Lightning,
  LinkSimple,
  ListChecks,
  MagnifyingGlass,
  Phone,
  Plugs,
  ShieldCheck,
  Sparkle,
  SquaresFour,
  Ticket,
  Timer,
  TreeStructure,
  X,
} from "@phosphor-icons/react/ssr";
import { cn } from "@/lib/utils";

export type PermissionCatalogueItem = {
  code: string;
  category: string;
  description: string;
};

type CategoryMeta = {
  label: string;
  icon: any;
};

/**
 * Human-friendly labels and icons for the raw permission categories exposed
 * by the RBAC catalogue. Unknown categories fall back to a title-cased key.
 */
const CATEGORY_META: Record<string, CategoryMeta> = {
  platform: { label: "Platform", icon: Globe },
  tickets: { label: "Tickets", icon: Ticket },
  chat: { label: "Live chat", icon: ChatCircleDots },
  monitor: { label: "Supervisor monitor", icon: Eye },
  channels: { label: "Channels", icon: Plugs },
  calls: { label: "Calls", icon: Phone },
  webhooks: { label: "Webhooks", icon: LinkSimple },
  api: { label: "API keys", icon: Key },
  identity: { label: "Identity & SCIM", icon: IdentificationCard },
  data: { label: "Data & imports", icon: Database },
  customers: { label: "Customers & companies", icon: Briefcase },
  reports: { label: "Reports & analytics", icon: ChartBar },
  audit: { label: "Audit trail", icon: ClockCounterClockwise },
  knowledge: { label: "Knowledge base", icon: BookOpen },
  canned: { label: "Canned replies", icon: ChatTeardropText },
  macros: { label: "Macros", icon: Lightning },
  sla: { label: "SLA policies", icon: Timer },
  automations: { label: "Automations", icon: Lightning },
  workflows: { label: "Workflows", icon: GitBranch },
  approvals: { label: "Approvals", icon: CheckCircle },
  tasks: { label: "Tasks", icon: ListChecks },
  taxonomy: { label: "Ticket taxonomy", icon: TreeStructure },
  customization: { label: "Custom modules", icon: SquaresFour },
  organisation: { label: "Organisation & roles", icon: Buildings },
  settings: { label: "Workspace settings", icon: Gear },
  billing: { label: "Billing & plan", icon: CreditCard },
  ai: { label: "AI Copilot", icon: Sparkle },
  anchor: { label: "Additional", icon: Anchor },
};

function humanizeCategory(category: string) {
  return category
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

export function RolePermissionPicker({
  catalogue,
  value,
  onChange,
  disabled = false,
}: {
  catalogue: PermissionCatalogueItem[];
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  const selected = useMemo(() => new Set(value), [value]);
  const normalizedQuery = query.trim().toLowerCase();

  const categories = useMemo(() => {
    const map = new Map<string, PermissionCatalogueItem[]>();
    for (const perm of catalogue) {
      const list = map.get(perm.category) ?? [];
      list.push(perm);
      map.set(perm.category, list);
    }
    return [...map.entries()];
  }, [catalogue]);

  const visibleCategories = useMemo(() => {
    if (!normalizedQuery) return categories;
    return categories
      .map(([category, perms]) => {
        const meta = CATEGORY_META[category];
        const label = (meta?.label ?? humanizeCategory(category)).toLowerCase();
        const matches = perms.filter(
          (perm) =>
            perm.code.toLowerCase().includes(normalizedQuery) ||
            perm.description.toLowerCase().includes(normalizedQuery) ||
            label.includes(normalizedQuery),
        );
        return [category, matches] as [string, PermissionCatalogueItem[]];
      })
      .filter(([, perms]) => perms.length > 0);
  }, [categories, normalizedQuery]);

  const visibleCodes = useMemo(
    () => visibleCategories.flatMap(([, perms]) => perms.map((p) => p.code)),
    [visibleCategories],
  );
  const allVisibleSelected =
    visibleCodes.length > 0 && visibleCodes.every((code) => selected.has(code));

  function commit(next: Set<string>) {
    onChange([...next]);
  }

  function togglePermission(code: string) {
    if (disabled) return;
    const next = new Set(selected);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    commit(next);
  }

  function toggleCategory(perms: PermissionCatalogueItem[]) {
    if (disabled) return;
    const next = new Set(selected);
    const allSelected = perms.every((p) => selected.has(p.code));
    for (const perm of perms) {
      if (allSelected) next.delete(perm.code);
      else next.add(perm.code);
    }
    commit(next);
  }

  function toggleAllVisible() {
    if (disabled || visibleCodes.length === 0) return;
    const next = new Set(selected);
    for (const code of visibleCodes) {
      if (allVisibleSelected) next.delete(code);
      else next.add(code);
    }
    commit(next);
  }

  function toggleCollapse(category: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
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
            placeholder="Search permissions..."
            aria-label="Search permissions"
            className="h-9 w-full rounded-lg border border-input bg-card pl-9 pr-8 text-sm text-foreground shadow-xs outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground/65 hover:border-foreground/25 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear permission search"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <div className="flex items-center justify-between gap-2 sm:justify-end">
          <span className="text-xs text-muted-foreground">
            <span className="font-semibold tabular-nums text-foreground">
              {value.length}
            </span>{" "}
            of {catalogue.length} selected
          </span>
          {!disabled && (
            <button
              type="button"
              onClick={toggleAllVisible}
              disabled={visibleCodes.length === 0}
              className="rounded-md border border-input bg-card px-2.5 py-1.5 text-[11px] font-medium text-foreground shadow-xs transition-colors hover:border-primary/40 hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
            >
              {allVisibleSelected ? "Clear shown" : "Select shown"}
            </button>
          )}
        </div>
      </div>

      {visibleCategories.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border bg-muted/20 px-4 py-10 text-center">
          <MagnifyingGlass className="h-5 w-5 text-muted-foreground/70" />
          <p className="text-sm font-medium text-foreground">
            No permissions match &ldquo;{query.trim()}&rdquo;
          </p>
          <p className="text-xs text-muted-foreground">
            Try a permission code or a keyword like &ldquo;ticket&rdquo; or
            &ldquo;report&rdquo;.
          </p>
        </div>
      ) : (
        <div className="columns-1 gap-3 md:columns-2">
          {visibleCategories.map(([category, perms]) => {
            const meta = CATEGORY_META[category];
            const Icon = meta?.icon ?? ShieldCheck;
            const label = meta?.label ?? humanizeCategory(category);
            const selectedCount = perms.filter((p) =>
              selected.has(p.code),
            ).length;
            const allSelected =
              perms.length > 0 && selectedCount === perms.length;
            const isCollapsed =
              !normalizedQuery && collapsed.has(category);

            return (
              <section
                key={category}
                className={cn(
                  "mb-3 break-inside-avoid overflow-hidden rounded-xl border bg-card shadow-xs transition-colors",
                  selectedCount > 0 ? "border-primary/25" : "border-border",
                )}
              >
                <div className="flex items-center justify-between gap-2 border-b border-divider/70 bg-muted/30 px-3 py-2">
                  <button
                    type="button"
                    onClick={() => toggleCollapse(category)}
                    aria-expanded={!isCollapsed}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                      <Icon className="h-3.5 w-3.5" weight="duotone" />
                    </span>
                    <span className="truncate text-xs font-semibold text-foreground">
                      {label}
                    </span>
                    <span
                      className={cn(
                        "shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ring-1",
                        selectedCount > 0
                          ? "bg-primary/10 text-primary ring-primary/20"
                          : "bg-card text-muted-foreground ring-border",
                      )}
                    >
                      {selectedCount}/{perms.length}
                    </span>
                  </button>
                  <div className="flex shrink-0 items-center gap-0.5">
                    {!disabled && (
                      <button
                        type="button"
                        onClick={() => toggleCategory(perms)}
                        className="rounded px-1.5 py-1 text-[10.5px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      >
                        {allSelected ? "None" : "All"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => toggleCollapse(category)}
                      aria-label={
                        isCollapsed
                          ? `Show ${label} permissions`
                          : `Hide ${label} permissions`
                      }
                      className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      <CaretDown
                        className={cn(
                          "h-3.5 w-3.5 transition-transform",
                          isCollapsed && "-rotate-90",
                        )}
                      />
                    </button>
                  </div>
                </div>

                {!isCollapsed && (
                  <div className="space-y-1 p-2">
                    {perms.map((perm) => {
                      const checked = selected.has(perm.code);
                      return (
                        <button
                          key={perm.code}
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          disabled={disabled}
                          onClick={() => togglePermission(perm.code)}
                          className={cn(
                            "group flex w-full items-start gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35",
                            checked
                              ? "border-primary/25 bg-primary/[0.045]"
                              : "border-transparent hover:border-border hover:bg-muted/40",
                            disabled && "cursor-not-allowed opacity-60",
                          )}
                        >
                          <span
                            className={cn(
                              "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors",
                              checked
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-input bg-card group-hover:border-primary/50",
                            )}
                          >
                            {checked && (
                              <Check className="h-3 w-3" weight="bold" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block break-all font-mono text-[11.5px] font-medium leading-snug text-foreground">
                              {perm.code}
                            </span>
                            <span className="mt-0.5 block text-[11.5px] leading-snug text-muted-foreground">
                              {perm.description}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
