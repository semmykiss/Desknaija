"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import {
  ArrowElbowDownRight,
  CircleNotch,
  List as MenuIcon,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  Trash,
  X,
} from "@phosphor-icons/react/ssr";
import type {
  DepartmentOption,
  IvrRouteView,
  MenuRow,
} from "./types";

type RouteType = IvrRouteView["type"];

type RouteDraft = {
  key: string;
  type: RouteType;
  target: string;
  label: string;
};

type FallbackDraft = {
  type: RouteType;
  target: string;
  label: string;
};

const ROUTE_TYPES: { value: RouteType; label: string }[] = [
  { value: "ticket", label: "Create ticket" },
  { value: "department", label: "Route to department" },
  { value: "menu", label: "Go to sub-menu" },
  { value: "forward", label: "Forward to number / SIP URI" },
  { value: "client", label: "Ring browser softphone" },
  { value: "voicemail", label: "Take voicemail" },
  { value: "hangup", label: "Hang up" },
];

const DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

function routeTypeLabel(type: RouteType): string {
  return ROUTE_TYPES.find((r) => r.value === type)?.label ?? type;
}

function defaultRoutes(): RouteDraft[] {
  return [
    { key: "1", type: "ticket", target: "", label: "Speak to support" },
  ];
}

function needsTarget(type: RouteType): boolean {
  return type === "department" || type === "menu" || type === "forward";
}

function summarizeRoute(route: IvrRouteView): string {
  const label = route.label ? ` (${route.label})` : "";
  if (route.type === "ticket") return `Create ticket${label}`;
  if (route.type === "hangup") return `Hang up${label}`;
  if (route.type === "voicemail") return `Voicemail${label}`;
  if (route.type === "client") return `Browser softphone${label}`;
  if (route.type === "forward") return `Forward to ${route.target ?? "?"}${label}`;
  if (route.type === "department")
    return `Department ${route.target ?? "?"}${label}`;
  return `Sub-menu ${route.target ?? "?"}${label}`;
}

export function IvrPanel({
  menus,
  departments,
  canManage,
}: {
  menus: MenuRow[];
  departments: DepartmentOption[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [greeting, setGreeting] = useState("");
  const [routes, setRoutes] = useState<RouteDraft[]>(defaultRoutes);
  const [fallback, setFallback] = useState<FallbackDraft>({
    type: "hangup",
    target: "",
    label: "",
  });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function resetForm() {
    setEditingId(null);
    setName("");
    setGreeting("");
    setRoutes(defaultRoutes());
    setFallback({ type: "hangup", target: "", label: "" });
  }

  function openCreate() {
    resetForm();
    setError("");
    setNotice("");
    setFormOpen(true);
  }

  function openEdit(m: MenuRow) {
    setEditingId(m.id);
    setName(m.name);
    setGreeting(m.greeting);
    const drafts: RouteDraft[] = Object.entries(m.routes ?? {})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, r]) => ({
        key,
        type: r.type,
        target: r.target ?? "",
        label: r.label ?? "",
      }));
    setRoutes(
      drafts.length
        ? drafts
        : [{ key: "1", type: "ticket", target: "", label: "" }],
    );
    setFallback({
      type: m.fallback?.type ?? "hangup",
      target: m.fallback?.target ?? "",
      label: m.fallback?.label ?? "",
    });
    setError("");
    setNotice("");
    setFormOpen(true);
  }

  function closeForm() {
    setFormOpen(false);
    resetForm();
  }

  function addRoute() {
    const used = new Set(routes.map((r) => r.key));
    const nextKey = DIGITS.find((d) => !used.has(d));
    if (!nextKey) {
      setError("All ten digit keys are already in use.");
      return;
    }
    setError("");
    setRoutes((list) => [
      ...list,
      { key: nextKey, type: "ticket", target: "", label: "" },
    ]);
  }

  function updateRoute(index: number, patch: Partial<RouteDraft>) {
    setRoutes((list) =>
      list.map((r, i) => (i === index ? { ...r, ...patch } : r)),
    );
  }

  function removeRoute(index: number) {
    setRoutes((list) => list.filter((_, i) => i !== index));
  }

  function buildRoute(route: RouteDraft | FallbackDraft): IvrRouteView {
    const label = route.label.trim();
    const out: IvrRouteView = {
      type: route.type,
      ...(label ? { label } : {}),
    };
    if (needsTarget(route.type)) {
      const target = route.target.trim();
      if (!target) {
        throw new Error(
          `Choose a target for "${routeTypeLabel(route.type)}" or change the route type.`,
        );
      }
      out.target = target;
    }
    return out;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy("save");
    setError("");
    setNotice("");
    try {
      const routeMap: Record<string, IvrRouteView> = {};
      const seen = new Set<string>();
      for (const r of routes) {
        if (!/^\d$/.test(r.key)) throw new Error("Route keys must be one digit (0-9)");
        if (seen.has(r.key))
          throw new Error(`Digit ${r.key} is used by more than one route`);
        seen.add(r.key);
        routeMap[r.key] = buildRoute(r);
      }
      const fallbackRoute = buildRoute(fallback);
      const payload = {
        name,
        greeting,
        routes: routeMap,
        fallback: fallbackRoute,
      };
      await api(
        editingId
          ? `/api/manage/calls/ivr/${editingId}`
          : "/api/manage/calls/ivr",
        { method: editingId ? "PATCH" : "POST", body: payload },
      );
      setNotice(editingId ? "IVR menu updated." : "IVR menu created.");
      closeForm();
      router.refresh();
    } catch (err: any) {
      setError(err?.message ?? "Could not save IVR menu");
    } finally {
      setBusy("");
    }
  }

  async function toggle(m: MenuRow) {
    setBusy(`toggle-${m.id}`);
    setError("");
    setNotice("");
    try {
      await api(`/api/manage/calls/ivr/${m.id}`, {
        method: "PATCH",
        body: { status: m.status === "disabled" ? "active" : "disabled" },
      });
      setNotice(m.status === "disabled" ? "Menu enabled." : "Menu disabled.");
      router.refresh();
    } catch (err: any) {
      setError(err?.message ?? "Could not update IVR menu");
    } finally {
      setBusy("");
    }
  }

  function TargetControl({
    type,
    value,
    onChange,
    idPrefix,
  }: {
    type: RouteType;
    value: string;
    onChange: (value: string) => void;
    idPrefix: string;
  }) {
    if (type === "department") {
      return (
        <select
          id={`${idPrefix}-target`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm"
        >
          <option value="">Select a department</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      );
    }
    if (type === "menu") {
      return (
        <select
          id={`${idPrefix}-target`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm"
        >
          <option value="">Select a menu</option>
          {menus
            .filter((m) => m.id !== editingId)
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.status === "disabled" ? " (disabled)" : ""}
              </option>
            ))}
        </select>
      );
    }
    return (
      <Input
        id={`${idPrefix}-target`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="+2348012345678 or sip:agent@your-provider.ng"
      />
    );
  }

  return (
    <div className="space-y-4">
      <Card className="!pt-0">
        <CardContent className="!pt-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <MenuIcon className="h-4 w-4" />
              </span>
              <div>
                <p className="text-sm font-semibold">IVR menus</p>
                <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted-foreground">
                  Build phone menus with a visual editor. Each key can open a
                  ticket, route to a department, jump to a sub-menu, forward to
                  a Nigerian number or SIP address, ring browser softphones,
                  take a transcribed voicemail, or hang up. Forward targets can
                  be local numbers such as 08012345678. For voicemail, the
                  spoken label is played as the greeting before recording.
                </p>
              </div>
            </div>
            {canManage && (
              <Button
                size="sm"
                variant="brand"
                className="shrink-0"
                onClick={openCreate}
              >
                <Plus className="mr-1 h-3.5 w-3.5" /> New menu
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-lg bg-destructive/10 px-4 py-2.5 text-sm text-destructive">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg bg-success/10 px-4 py-2.5 text-sm text-success">
          {notice}
        </div>
      )}

      {formOpen && canManage && (
        <Card className="!pt-0">
          <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
            <div>
              <CardTitle className="text-base">
                {editingId ? "Edit IVR menu" : "New IVR menu"}
              </CardTitle>
              <CardDescription>
                The greeting is played before the caller presses a digit.
              </CardDescription>
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={closeForm}
              aria-label="Close menu form"
            >
              <X className="h-4 w-4" />
            </Button>
          </CardHeader>
          <CardContent>
            <form onSubmit={submit} className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="menu-name">Menu name</Label>
                  <Input
                    id="menu-name"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Main menu"
                  />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="menu-greeting">Greeting</Label>
                  <textarea
                    id="menu-greeting"
                    required
                    value={greeting}
                    onChange={(e) => setGreeting(e.target.value)}
                    placeholder="Welcome to DeskNaija. Press 1 for support, press 2 for sales."
                    rows={2}
                    className="w-full rounded-lg border border-input bg-secondary/40 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Keypress routes
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={addRoute}
                    disabled={routes.length >= 10}
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" /> Add route
                  </Button>
                </div>
                {routes.length === 0 && (
                  <p className="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
                    No keypress routes yet. Every caller will use the fallback
                    below.
                  </p>
                )}
                <div className="space-y-2.5">
                  {routes.map((route, index) => (
                    <div
                      key={index}
                      className="space-y-2.5 rounded-lg border bg-muted/30 p-3"
                    >
                      <div className="grid gap-2 sm:grid-cols-12">
                        <div className="space-y-1 sm:col-span-2">
                          <Label htmlFor={`route-${index}-key`}>Key</Label>
                          <select
                            id={`route-${index}-key`}
                            value={route.key}
                            onChange={(e) =>
                              updateRoute(index, { key: e.target.value })
                            }
                            className="h-9 w-full rounded-lg border border-input bg-background px-2 text-sm"
                          >
                            {DIGITS.map((d) => (
                              <option
                                key={d}
                                value={d}
                                disabled={
                                  d !== route.key &&
                                  routes.some((r) => r.key === d)
                                }
                              >
                                {d}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-1 sm:col-span-5">
                          <Label htmlFor={`route-${index}-type`}>Action</Label>
                          <select
                            id={`route-${index}-type`}
                            value={route.type}
                            onChange={(e) =>
                              updateRoute(index, {
                                type: e.target.value as RouteType,
                              })
                            }
                            className="h-9 w-full rounded-lg border border-input bg-background px-2 text-sm"
                          >
                            {ROUTE_TYPES.map((t) => (
                              <option key={t.value} value={t.value}>
                                {t.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-1 sm:col-span-4">
                          <Label htmlFor={`route-${index}-label`}>
                            Spoken label (optional)
                          </Label>
                          <Input
                            id={`route-${index}-label`}
                            value={route.label}
                            onChange={(e) =>
                              updateRoute(index, { label: e.target.value })
                            }
                            placeholder="e.g. Speak to support"
                          />
                        </div>
                        <div className="flex items-end sm:col-span-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-9 w-9 px-0 text-muted-foreground hover:text-destructive"
                            onClick={() => removeRoute(index)}
                            aria-label={`Remove route ${route.key}`}
                          >
                            <Trash className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                      {needsTarget(route.type) && (
                        <div className="flex items-start gap-2 sm:pl-2">
                          <ArrowElbowDownRight className="mt-2.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          <div className="min-w-0 flex-1 space-y-1">
                            <Label htmlFor={`route-${index}-target`}>
                              {route.type === "forward"
                                ? "Forward target"
                                : "Target"}
                            </Label>
                            <TargetControl
                              type={route.type}
                              value={route.target}
                              onChange={(value) =>
                                updateRoute(index, { target: value })
                              }
                              idPrefix={`route-${index}`}
                            />
                            {route.type === "forward" && (
                              <p className="text-[11px] text-muted-foreground">
                                Local numbers like 08012345678 are converted to
                                +234. SIP URIs must start with sip: or sips:.
                              </p>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5 rounded-lg border bg-muted/30 p-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Fallback (no matching key or timeout)
                </p>
                <div className="grid gap-2 sm:grid-cols-12">
                  <div className="space-y-1 sm:col-span-5">
                    <Label htmlFor="fallback-type">Action</Label>
                    <select
                      id="fallback-type"
                      value={fallback.type}
                      onChange={(e) =>
                        setFallback({
                          ...fallback,
                          type: e.target.value as RouteType,
                        })
                      }
                      className="h-9 w-full rounded-lg border border-input bg-background px-2 text-sm"
                    >
                      {ROUTE_TYPES.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1 sm:col-span-7">
                    <Label htmlFor="fallback-label">Spoken label (optional)</Label>
                    <Input
                      id="fallback-label"
                      value={fallback.label}
                      onChange={(e) =>
                        setFallback({ ...fallback, label: e.target.value })
                      }
                      placeholder="e.g. Please try again later"
                    />
                  </div>
                  {needsTarget(fallback.type) && (
                    <div className="space-y-1 sm:col-span-12">
                      <Label htmlFor="fallback-target">
                        {fallback.type === "forward" ? "Forward target" : "Target"}
                      </Label>
                      <TargetControl
                        type={fallback.type}
                        value={fallback.target}
                        onChange={(value) =>
                          setFallback({ ...fallback, target: value })
                        }
                        idPrefix="fallback"
                      />
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Button type="submit" variant="brand" disabled={busy === "save"}>
                  {busy === "save" ? (
                    <CircleNotch className="h-4 w-4 animate-spin" />
                  ) : editingId ? (
                    "Save changes"
                  ) : (
                    "Create menu"
                  )}
                </Button>
                <Button type="button" variant="outline" onClick={closeForm}>
                  Cancel
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <div className="space-y-2">
        {menus.length === 0 && (
          <Card className="!pt-0">
            <CardContent className="!pt-10 !pb-10 text-center">
              <MenuIcon className="mx-auto h-6 w-6 text-muted-foreground" />
              <p className="mt-2 text-sm font-medium">No IVR menus yet</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Create a menu to greet callers and route them to tickets,
                departments, sub-menus or forward targets.
              </p>
            </CardContent>
          </Card>
        )}
        {menus.map((m) => (
          <div key={m.id} className="rounded-xl border bg-card px-4 py-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate text-sm font-medium">{m.name}</p>
                  <Badge
                    variant={m.status === "active" ? "success" : "secondary"}
                    size="sm"
                  >
                    {m.status}
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Greeting: {m.greeting}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {canManage && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openEdit(m)}
                    >
                      <Pencil className="mr-1 h-3.5 w-3.5" /> Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => toggle(m)}
                      disabled={busy === `toggle-${m.id}`}
                      title={
                        m.status === "active" ? "Disable menu" : "Enable menu"
                      }
                    >
                      {busy === `toggle-${m.id}` ? (
                        <CircleNotch className="h-4 w-4 animate-spin" />
                      ) : m.status === "active" ? (
                        <PauseCircle className="h-4 w-4" />
                      ) : (
                        <PlayCircle className="h-4 w-4" />
                      )}
                    </Button>
                  </>
                )}
              </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {Object.entries(m.routes ?? {})
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([key, route]) => (
                  <Badge key={key} variant="outline" size="sm" className="font-normal">
                    <span className="font-semibold">{key}</span>{" "}
                    {summarizeRoute(route)}
                  </Badge>
                ))}
              <Badge variant="secondary" size="sm" className="font-normal">
                Fallback: {summarizeRoute(m.fallback ?? { type: "hangup" })}
              </Badge>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
