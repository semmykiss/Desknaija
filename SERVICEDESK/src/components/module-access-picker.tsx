"use client";

import { useMemo } from "react";
import {
  ACCESS_MODULES,
  moduleSupportsManage,
  type ModuleAccessLevel,
  type ModuleSelection,
} from "@/lib/authz/modules";
import { cn } from "@/lib/utils";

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

  function setLevel(key: string, level: ModuleAccessLevel | "none") {
    const rest = value.filter((m) => m.key !== key);
    if (level === "none") {
      onChange(rest);
    } else {
      onChange([...rest, { key, level }]);
    }
  }

  return (
    <div className="space-y-3">
      {groups.map(([category, modules]) => (
        <fieldset key={category} className="space-y-2">
          <legend className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            {category}
          </legend>
          <div className="space-y-2">
            {modules.map((mod) => {
              const selected = byKey.get(mod.key);
              const canManage = moduleSupportsManage(mod);
              return (
                <div
                  key={mod.key}
                  className={cn(
                    "flex flex-col gap-2 rounded-lg border p-3 transition-colors sm:flex-row sm:items-center sm:justify-between",
                    selected
                      ? "border-primary/30 bg-primary/[0.04]"
                      : "border-border bg-card",
                  )}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">
                      {mod.label}
                    </p>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {mod.description}
                    </p>
                  </div>
                  <div
                    className="inline-flex w-fit shrink-0 overflow-hidden rounded-md border border-input bg-muted/60 p-0.5"
                    role="group"
                    aria-label={`${mod.label} access`}
                  >
                    <button
                      type="button"
                      disabled={disabled}
                      aria-pressed={selected === undefined}
                      onClick={() => setLevel(mod.key, "none")}
                      className={cn(
                        "rounded px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50",
                        selected === undefined
                          ? "bg-card text-foreground shadow-sm"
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
                        "rounded px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50",
                        selected === "view"
                          ? "bg-card text-foreground shadow-sm"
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
                          "rounded px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50",
                          selected === "manage"
                            ? "bg-card text-foreground shadow-sm"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        Manage
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </fieldset>
      ))}
    </div>
  );
}
