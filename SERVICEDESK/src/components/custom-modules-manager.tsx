"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import { cn, formatRelative } from "@/lib/utils";
import { ModuleIcon, MODULE_ICON_OPTIONS } from "@/components/module-icon";
import {
  MODULE_FIELD_TYPES,
  MODULE_FIELD_TYPE_LABELS,
  displayRecordValue,
} from "@/lib/custom-modules";
import type { ModuleFieldDef, ModuleFieldType } from "@/lib/db/schema";
import {
  Stack,
  Plus,
  CircleNotch,
  Pencil,
  Trash,
  FloppyDisk,
  X,
  Database,
  DotsSixVertical,
  ArrowLeft,
  FilePlus,
  GridFour,
} from "@phosphor-icons/react/ssr";

export type ModuleItem = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  icon: string;
  fields: ModuleFieldDef[];
  isActive: boolean;
  position: number;
  recordCount: number;
};

export type RecordItem = {
  id: string;
  moduleId: string;
  title: string;
  data: Record<string, unknown>;
  customerId: string | null;
  ticketId: string | null;
  customerName: string | null;
  ticketNumber: number | null;
  createdAt: string | Date;
  updatedAt: string | Date;
};

type FieldDraft = {
  key?: string;
  label: string;
  type: ModuleFieldType;
  optionsText: string;
  required: boolean;
  helpText: string;
};

type ModuleForm = {
  id?: string;
  name: string;
  description: string;
  icon: string;
  isActive: boolean;
  fields: FieldDraft[];
};

type RecordForm = {
  id?: string;
  title: string;
  data: Record<string, string | boolean>;
};

const emptyModuleForm: ModuleForm = {
  name: "",
  description: "",
  icon: "database",
  isActive: true,
  fields: [
    { label: "", type: "text", optionsText: "", required: false, helpText: "" },
  ],
};

function draftFromModule(m: ModuleItem): ModuleForm {
  return {
    id: m.id,
    name: m.name,
    description: m.description ?? "",
    icon: m.icon || "database",
    isActive: m.isActive,
    fields:
      m.fields.length > 0
        ? m.fields.map((f) => ({
            key: f.key,
            label: f.label,
            type: f.type,
            optionsText: (f.options ?? []).join(","),
            required: f.required === true,
            helpText: f.helpText ?? "",
          }))
        : [
            {
              label: "",
              type: "text",
              optionsText: "",
              required: false,
              helpText: "",
            },
          ],
  };
}

function initialRecordData(
  fields: ModuleFieldDef[],
  data?: Record<string, unknown>,
): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (const f of fields) {
    const v = data?.[f.key];
    if (f.type === "checkbox") out[f.key] = v === true;
    else out[f.key] = v === undefined || v === null ? "" : String(v);
  }
  return out;
}

export function CustomModulesManager({
  modules,
  selectedModule,
  records,
  canManageModules,
  canManageRecords,
}: {
  modules: ModuleItem[];
  selectedModule: ModuleItem | null;
  records: RecordItem[];
  canManageModules: boolean;
  canManageRecords: boolean;
}) {
  const router = useRouter();
  const [builder, setBuilder] = useState<ModuleForm | null>(null);
  const [recordForm, setRecordForm] = useState<RecordForm | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [flash, setFlash] = useState("");

  // Reset local forms whenever the selected module changes (navigation via ?module=).
  useEffect(() => {
    setRecordForm(null);
    setError("");
    setFlash("");
  }, [selectedModule?.id]);

  const activeModules = useMemo(
    () => modules.filter((m) => m.isActive || canManageModules),
    [modules, canManageModules],
  );
  const totalRecords = useMemo(
    () => modules.reduce((sum, m) => sum + m.recordCount, 0),
    [modules],
  );

  async function saveModule(e: React.FormEvent) {
    e.preventDefault();
    if (!builder || busy) return;
    setError("");
    const fields = builder.fields
      .filter((f) => f.label.trim() || f.key)
      .map((f) => ({
        ...(f.key ? { key: f.key } : {}),
        label: f.label.trim(),
        type: f.type,
        ...(f.type === "select"
          ? {
              options: f.optionsText
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
            }
          : {}),
        ...(f.helpText.trim() ? { helpText: f.helpText.trim() } : {}),
        required: f.required,
      }));
    setBusy("module");
    try {
      const body = {
        name: builder.name.trim(),
        description: builder.description.trim() || null,
        icon: builder.icon,
        isActive: builder.isActive,
        fields,
      };
      if (builder.id) {
        await api(`/api/manage/custom-modules/${builder.id}`, {
          method: "PATCH",
          body,
        });
        setFlash(`Module"${builder.name.trim()}" saved.`);
      } else {
        const res = await api<{ module: ModuleItem }>(
          "/api/manage/custom-modules",
          { method: "POST", body },
        );
        setFlash(`Module"${res.module.name}" created.`);
        setBuilder(null);
        router.push(
          `/dashboard/modules?module=${encodeURIComponent(res.module.slug)}`,
        );
        router.refresh();
        return;
      }
      setBuilder(null);
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Could not save module");
    } finally {
      setBusy("");
    }
  }

  async function deleteModule(m: ModuleItem) {
    if (busy) return;
    if (
      !window.confirm(
        `Delete module"${m.name}" and all ${m.recordCount} record(s)? This cannot be undone.`,
      )
    )
      return;
    setBusy(`del-module:${m.id}`);
    setError("");
    try {
      await api(`/api/manage/custom-modules/${m.id}`, { method: "DELETE" });
      setFlash(`Module"${m.name}" deleted.`);
      setBuilder(null);
      router.push("/dashboard/modules");
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Could not delete module");
    } finally {
      setBusy("");
    }
  }

  function openRecordForm(record?: RecordItem) {
    if (!selectedModule || !canManageRecords) return;
    setError("");
    setRecordForm({
      id: record?.id,
      title: record?.title ?? "",
      data: initialRecordData(selectedModule.fields, record?.data),
    });
  }

  async function saveRecord(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedModule || !recordForm || busy) return;
    setError("");
    const data: Record<string, unknown> = {};
    for (const f of selectedModule.fields) {
      const raw = recordForm.data[f.key];
      if (f.type === "checkbox") {
        data[f.key] = raw === true;
        continue;
      }
      if (raw === undefined || raw === "") continue;
      if (f.type === "number") {
        const n = Number(raw);
        if (!Number.isFinite(n)) {
          setError(`"${f.label}" must be a number`);
          return;
        }
        data[f.key] = n;
        continue;
      }
      data[f.key] = String(raw).trim();
    }
    setBusy("record");
    try {
      const body = { title: recordForm.title.trim(), data };
      if (recordForm.id) {
        await api(
          `/api/manage/custom-modules/${selectedModule.id}/records/${recordForm.id}`,
          { method: "PATCH", body },
        );
        setFlash("Record updated.");
      } else {
        await api(`/api/manage/custom-modules/${selectedModule.id}/records`, {
          method: "POST",
          body,
        });
        setFlash("Record added.");
      }
      setRecordForm(null);
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Could not save record");
    } finally {
      setBusy("");
    }
  }

  async function deleteRecord(record: RecordItem) {
    if (!selectedModule || busy) return;
    if (
      !window.confirm(`Delete record"${record.title}"? This cannot be undone.`)
    )
      return;
    setBusy(`del-record:${record.id}`);
    setError("");
    try {
      await api(
        `/api/manage/custom-modules/${selectedModule.id}/records/${record.id}`,
        { method: "DELETE" },
      );
      setFlash("Record deleted.");
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Could not delete record");
    } finally {
      setBusy("");
    }
  }

  function addField() {
    if (!builder) return;
    if (builder.fields.length >= 30) {
      setError("A module can have at most 30 fields.");
      return;
    }
    setBuilder({
      ...builder,
      fields: [
        ...builder.fields,
        {
          label: "",
          type: "text",
          optionsText: "",
          required: false,
          helpText: "",
        },
      ],
    });
  }

  function updateField(index: number, patch: Partial<FieldDraft>) {
    if (!builder) return;
    setBuilder({
      ...builder,
      fields: builder.fields.map((f, i) =>
        i === index ? { ...f, ...patch } : f,
      ),
    });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Custom modules"
        subtitle="Build registers that fit your industry - patients, properties, orders, shipments, assets - with typed fields, then link records to tickets and customers."
        icon={<Stack className="h-5 w-5" />}
        action={
          canManageModules && !builder ? (
            <Button
              variant="brand"
              size="sm"
              onClick={() => {
                setError("");
                setFlash("");
                setBuilder({
                  ...emptyModuleForm,
                  fields: [{ ...emptyModuleForm.fields[0]! }],
                });
              }}
            >
              <Plus className="h-4 w-4" /> New module
            </Button>
          ) : undefined
        }
      />

      {!canManageModules && (
        <p className="rounded-xl border border-border/70 bg-muted/30 px-4 py-2.5 text-xs text-muted-foreground">
          You can view and manage records where permitted. Designing module
          schemas requires the tenant-scoped{" "}
          <code className="font-mono">customize.manage</code> permission.
        </p>
      )}

      {error && (
        <p
          role="alert"
          className="rounded-xl border border-destructive/20 bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
        >
          {error}
        </p>
      )}
      {flash && !error && (
        <p
          role="status"
          className="rounded-xl border border-success/25 bg-success/10 px-4 py-2.5 text-sm text-success"
        >
          {flash}
        </p>
      )}

      {/* Module switcher */}
      {modules.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/dashboard/modules"
            className={cn(
              "inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-medium transition-colors",
              !selectedModule
                ? "border-primary/40 bg-primary/10 text-primary"
                : "border-border/70 bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            All modules{" "}
            <span className="tabular-nums opacity-70">{modules.length}</span>
          </Link>
          {activeModules.map((m) => {
            const isSelected = selectedModule?.id === m.id;
            return (
              <Link
                key={m.id}
                href={`/dashboard/modules?module=${encodeURIComponent(m.slug)}`}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-medium transition-colors",
                  isSelected
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border/70 bg-card text-muted-foreground hover:text-foreground",
                  !m.isActive && "opacity-60",
                )}
              >
                <ModuleIcon name={m.icon} className="h-3.5 w-3.5" />
                {m.name}
                <span className="tabular-nums opacity-70">{m.recordCount}</span>
                {!m.isActive && <span className="text-[10px]">(inactive)</span>}
              </Link>
            );
          })}
        </div>
      )}

      {/* Module builder */}
      {builder && (
        <Card>
          <CardHeader>
            <div className="flex items-start justify-between gap-3">
              <div>
                <CardTitle className="text-[15px]">
                  {builder.id
                    ? `Edit ${builder.name || "module"}`
                    : "New custom module"}
                </CardTitle>
                <CardDescription>
                  Define the register and its fields. Field keys stay stable
                  when you rename labels so existing records keep their values.
                </CardDescription>
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Close module builder"
                onClick={() => {
                  setBuilder(null);
                  setError("");
                }}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <form onSubmit={saveModule} className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="mod-name">Module name</Label>
                  <Input
                    id="mod-name"
                    value={builder.name}
                    onChange={(e) =>
                      setBuilder({ ...builder, name: e.target.value })
                    }
                    placeholder="e.g. Patients, Properties, Orders"
                    maxLength={100}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="mod-icon">Icon</Label>
                  <Select
                    id="mod-icon"
                    value={builder.icon}
                    onChange={(e) =>
                      setBuilder({ ...builder, icon: e.target.value })
                    }
                  >
                    {MODULE_ICON_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="mod-desc">Description</Label>
                  <Input
                    id="mod-desc"
                    value={builder.description}
                    onChange={(e) =>
                      setBuilder({ ...builder, description: e.target.value })
                    }
                    placeholder="What does this register track?"
                    maxLength={500}
                  />
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <Label>Fields</Label>
                    <p className="text-[11px] text-muted-foreground">
                      Up to 30 fields. Dropdown options are comma-separated.
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={addField}
                    disabled={builder.fields.length >= 30}
                  >
                    <Plus className="h-3.5 w-3.5" /> Add field
                  </Button>
                </div>
                <div className="space-y-2">
                  {builder.fields.map((f, i) => (
                    <div
                      key={i}
                      className="rounded-xl border border-border/70 bg-muted/20 p-3"
                    >
                      <div className="grid gap-2 sm:grid-cols-12 sm:items-end">
                        <div className="space-y-1 sm:col-span-4">
                          <Label
                            htmlFor={`f-label-${i}`}
                            className="text-[11px]"
                          >
                            Label
                          </Label>
                          <Input
                            id={`f-label-${i}`}
                            value={f.label}
                            onChange={(e) =>
                              updateField(i, { label: e.target.value })
                            }
                            placeholder={
                              f.key ? "Display label" : "e.g. Patient ID"
                            }
                            maxLength={80}
                          />
                        </div>
                        <div className="space-y-1 sm:col-span-2">
                          <Label
                            htmlFor={`f-type-${i}`}
                            className="text-[11px]"
                          >
                            Type
                          </Label>
                          <Select
                            id={`f-type-${i}`}
                            value={f.type}
                            onChange={(e) =>
                              updateField(i, {
                                type: e.target.value as ModuleFieldType,
                              })
                            }
                          >
                            {MODULE_FIELD_TYPES.map((t) => (
                              <option key={t} value={t}>
                                {MODULE_FIELD_TYPE_LABELS[t]}
                              </option>
                            ))}
                          </Select>
                        </div>
                        <div className="space-y-1 sm:col-span-4">
                          {f.type === "select" ? (
                            <>
                              <Label
                                htmlFor={`f-opt-${i}`}
                                className="text-[11px]"
                              >
                                Options (comma-separated)
                              </Label>
                              <Input
                                id={`f-opt-${i}`}
                                value={f.optionsText}
                                onChange={(e) =>
                                  updateField(i, {
                                    optionsText: e.target.value,
                                  })
                                }
                                placeholder="Scheduled, Completed, Cancelled"
                                maxLength={500}
                              />
                            </>
                          ) : (
                            <>
                              <Label
                                htmlFor={`f-help-${i}`}
                                className="text-[11px]"
                              >
                                Helper text (optional)
                              </Label>
                              <Input
                                id={`f-help-${i}`}
                                value={f.helpText}
                                onChange={(e) =>
                                  updateField(i, { helpText: e.target.value })
                                }
                                placeholder="Shown under the field"
                                maxLength={300}
                              />
                            </>
                          )}
                        </div>
                        <div className="flex items-center justify-between gap-2 sm:col-span-2">
                          <label className="flex items-center gap-1.5 text-xs">
                            <input
                              type="checkbox"
                              checked={f.required}
                              onChange={(e) =>
                                updateField(i, { required: e.target.checked })
                              }
                              className="h-3.5 w-3.5 accent-[hsl(var(--primary))]"
                            />
                            Required
                          </label>
                          <button
                            type="button"
                            aria-label={`Remove field ${f.label || i + 1}`}
                            onClick={() =>
                              setBuilder({
                                ...builder,
                                fields: builder.fields.filter(
                                  (_, idx) => idx !== i,
                                ),
                              })
                            }
                            disabled={builder.fields.length <= 1}
                            className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-40"
                          >
                            <Trash className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      {f.key && (
                        <p className="mt-1.5 flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
                          <DotsSixVertical className="h-3 w-3" /> key: {f.key}
                        </p>
                      )}
                      {f.type === "select" && (
                        <div className="mt-2 space-y-1">
                          <Label
                            htmlFor={`f-help-${i}`}
                            className="text-[11px]"
                          >
                            Helper text (optional)
                          </Label>
                          <Input
                            id={`f-help-${i}`}
                            value={f.helpText}
                            onChange={(e) =>
                              updateField(i, { helpText: e.target.value })
                            }
                            placeholder="Shown under the field"
                            maxLength={300}
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-4">
                {builder.id ? (
                  <label className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={builder.isActive}
                      onChange={(e) =>
                        setBuilder({ ...builder, isActive: e.target.checked })
                      }
                      className="h-3.5 w-3.5 accent-[hsl(var(--primary))]"
                    />
                    Active (visible to record viewers)
                  </label>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setBuilder(null);
                      setError("");
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant="brand"
                    size="sm"
                    disabled={
                      busy === "module" || builder.name.trim().length < 2
                    }
                  >
                    {busy === "module" ? (
                      <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FloppyDisk className="h-3.5 w-3.5" />
                    )}
                    {builder.id ? "Save module" : "Create module"}
                  </Button>
                </div>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* No modules yet */}
      {modules.length === 0 && !builder && (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 px-4 py-14 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-brass/35 bg-background text-brass-text">
              <Database className="h-5 w-5" weight="light" />
            </span>
            <h2 className="font-display text-[1.35rem] font-normal tracking-[-0.01em]">
              No custom modules yet
            </h2>
            <p className="max-w-md text-sm text-muted-foreground">
              Design your first register - or apply an industry pack in
              Workspace Studio to get vertical-ready modules like Patients,
              Properties or Orders.
            </p>
            <div className="mt-1 flex flex-wrap justify-center gap-2">
              {canManageModules && (
                <Button
                  variant="brand"
                  size="sm"
                  onClick={() =>
                    setBuilder({
                      ...emptyModuleForm,
                      fields: [{ ...emptyModuleForm.fields[0]! }],
                    })
                  }
                >
                  <Plus className="h-4 w-4" /> New module
                </Button>
              )}
              <Button asChild variant="outline" size="sm">
                <Link href="/dashboard/workspace">
                  <GridFour className="h-3.5 w-3.5" /> Open Workspace Studio
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* All modules overview when none selected */}
      {!selectedModule && modules.length > 0 && !builder && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {modules.map((m) => (
              <Card
                key={m.id}
                className={cn("flex flex-col", !m.isActive && "opacity-70")}
              >
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <ModuleIcon name={m.icon} className="h-5 w-5" />
                    </span>
                    <div className="flex items-center gap-1.5">
                      {!m.isActive && (
                        <Badge variant="secondary">Inactive</Badge>
                      )}
                      <Badge variant="outline" className="tabular-nums">
                        {m.recordCount} record{m.recordCount === 1 ? "" : "s"}
                      </Badge>
                    </div>
                  </div>
                  <div className="pt-1">
                    <CardTitle className="text-[15px]">{m.name}</CardTitle>
                    <CardDescription className="mt-0.5 text-xs">
                      {m.description || "No description"}
                    </CardDescription>
                  </div>
                </CardHeader>
                <CardContent className="mt-auto flex items-center justify-between gap-2 pt-0">
                  <span className="text-[11px] text-muted-foreground">
                    {m.fields.length} field{m.fields.length === 1 ? "" : "s"}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {canManageModules && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setError("");
                          setBuilder(draftFromModule(m));
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" /> Edit
                      </Button>
                    )}
                    <Button asChild size="sm" variant="outline">
                      <Link
                        href={`/dashboard/modules?module=${encodeURIComponent(m.slug)}`}
                      >
                        Open <ArrowLeft className="h-3.5 w-3.5 rotate-180" />
                      </Link>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
          <p className="text-center text-xs text-muted-foreground">
            {totalRecords} record{totalRecords === 1 ? "" : "s"} across{" "}
            {modules.length} module{modules.length === 1 ? "" : "s"}. Select a
            module to view or add records.
          </p>
        </>
      )}

      {/* Selected module + records */}
      {selectedModule && !builder && (
        <div className="space-y-4">
          <Card>
            <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-brass/35 bg-background text-brass-text">
                  <ModuleIcon name={selectedModule.icon} className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-display text-[1.35rem] font-normal tracking-[-0.01em]">
                      {selectedModule.name}
                    </h2>
                    {!selectedModule.isActive && (
                      <Badge variant="secondary">Inactive</Badge>
                    )}
                    <Badge variant="outline" className="tabular-nums">
                      {selectedModule.recordCount} record
                      {selectedModule.recordCount === 1 ? "" : "s"}
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                    {selectedModule.description || "No description"}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {canManageModules && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setError("");
                      setBuilder(draftFromModule(selectedModule));
                    }}
                  >
                    <Pencil className="h-3.5 w-3.5" /> Edit module
                  </Button>
                )}
                {canManageModules && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => void deleteModule(selectedModule)}
                    disabled={busy === `del-module:${selectedModule.id}`}
                  >
                    {busy === `del-module:${selectedModule.id}` ? (
                      <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash className="h-3.5 w-3.5" />
                    )}{" "}
                    Delete
                  </Button>
                )}
                {canManageRecords && selectedModule.isActive && !recordForm && (
                  <Button
                    size="sm"
                    variant="brand"
                    onClick={() => openRecordForm()}
                  >
                    <FilePlus className="h-3.5 w-3.5" /> Add record
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>

          {recordForm && (
            <Card>
              <CardHeader>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <CardTitle className="text-[15px]">
                      {recordForm.id
                        ? "Edit record"
                        : `Add ${selectedModule.name.replace(/s$/, "")} record`}
                    </CardTitle>
                    <CardDescription>
                      {selectedModule.name} fields - required fields are marked
                      with *.
                    </CardDescription>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Close record form"
                    onClick={() => {
                      setRecordForm(null);
                      setError("");
                    }}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                <form onSubmit={saveRecord} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="rec-title">Title / name *</Label>
                    <Input
                      id="rec-title"
                      value={recordForm.title}
                      onChange={(e) =>
                        setRecordForm({ ...recordForm, title: e.target.value })
                      }
                      placeholder={`e.g. ${selectedModule.name === "Patients" ? "Adaeze Okafor" : selectedModule.name === "Properties" ? "12 Bourdillon Road, Ikoyi" : `${selectedModule.name.replace(/s$/, "")} name`}`}
                      maxLength={300}
                      required
                    />
                  </div>
                  {selectedModule.fields.length > 0 && (
                    <div className="grid gap-4 sm:grid-cols-2">
                      {selectedModule.fields.map((f) => {
                        const value = recordForm.data[f.key];
                        const id = `rec-${f.key}`;
                        return (
                          <div
                            key={f.key}
                            className={cn(
                              "space-y-1.5",
                              (f.type === "textarea" ||
                                f.type === "checkbox") &&
                                f.type === "textarea" &&
                                "sm:col-span-2",
                            )}
                          >
                            {f.type === "checkbox" ? (
                              <label className="flex items-center gap-2 pt-6 text-sm">
                                <input
                                  id={id}
                                  type="checkbox"
                                  checked={value === true}
                                  onChange={(e) =>
                                    setRecordForm({
                                      ...recordForm,
                                      data: {
                                        ...recordForm.data,
                                        [f.key]: e.target.checked,
                                      },
                                    })
                                  }
                                  className="h-4 w-4 accent-[hsl(var(--primary))]"
                                />
                                {f.label}
                                {f.required ? " *" : ""}
                              </label>
                            ) : (
                              <>
                                <Label htmlFor={id}>
                                  {f.label}
                                  {f.required ? " *" : ""}
                                </Label>
                                {f.type === "textarea" ? (
                                  <Textarea
                                    id={id}
                                    rows={3}
                                    value={String(value ?? "")}
                                    onChange={(e) =>
                                      setRecordForm({
                                        ...recordForm,
                                        data: {
                                          ...recordForm.data,
                                          [f.key]: e.target.value,
                                        },
                                      })
                                    }
                                    maxLength={10000}
                                  />
                                ) : f.type === "select" ? (
                                  <Select
                                    id={id}
                                    value={String(value ?? "")}
                                    onChange={(e) =>
                                      setRecordForm({
                                        ...recordForm,
                                        data: {
                                          ...recordForm.data,
                                          [f.key]: e.target.value,
                                        },
                                      })
                                    }
                                  >
                                    <option value="">Select...</option>
                                    {(f.options ?? []).map((o) => (
                                      <option key={o} value={o}>
                                        {o}
                                      </option>
                                    ))}
                                  </Select>
                                ) : (
                                  <Input
                                    id={id}
                                    type={
                                      f.type === "number"
                                        ? "number"
                                        : f.type === "date"
                                          ? "date"
                                          : "text"
                                    }
                                    value={String(value ?? "")}
                                    onChange={(e) =>
                                      setRecordForm({
                                        ...recordForm,
                                        data: {
                                          ...recordForm.data,
                                          [f.key]: e.target.value,
                                        },
                                      })
                                    }
                                    maxLength={500}
                                  />
                                )}
                              </>
                            )}
                            {f.helpText && (
                              <p className="text-[11px] text-muted-foreground">
                                {f.helpText}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <div className="flex justify-end gap-2 border-t border-border/60 pt-4">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setRecordForm(null);
                        setError("");
                      }}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      variant="brand"
                      size="sm"
                      disabled={busy === "record" || !recordForm.title.trim()}
                    >
                      {busy === "record" ? (
                        <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <FloppyDisk className="h-3.5 w-3.5" />
                      )}
                      {recordForm.id ? "Save record" : "Add record"}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          {records.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center gap-2 px-4 py-12 text-center">
                <Database className="h-8 w-8 text-muted-foreground/60" />
                <h3 className="text-sm font-semibold">
                  No records in {selectedModule.name} yet
                </h3>
                <p className="max-w-sm text-xs text-muted-foreground">
                  {canManageRecords && selectedModule.isActive
                    ? "Add the first record to start using this register."
                    : "Records added by your team will appear here."}
                </p>
                {canManageRecords && selectedModule.isActive && !recordForm && (
                  <Button
                    variant="brand"
                    size="sm"
                    className="mt-2"
                    onClick={() => openRecordForm()}
                  >
                    <FilePlus className="h-3.5 w-3.5" /> Add record
                  </Button>
                )}
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-2.5">
              {records.map((record) => (
                <Card key={record.id}>
                  <CardContent className="p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="break-words text-sm font-semibold tracking-tight">
                          {record.title}
                        </h3>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                          <span suppressHydrationWarning>
                            Updated {formatRelative(record.updatedAt)}
                          </span>
                          {record.customerName && (
                            <Badge variant="secondary" size="sm">
                              {record.customerName}
                            </Badge>
                          )}
                          {record.ticketNumber !== null && (
                            <Badge variant="info" size="sm">
                              Ticket #{record.ticketNumber}
                            </Badge>
                          )}
                        </div>
                      </div>
                      {canManageRecords && (
                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2"
                            onClick={() => openRecordForm(record)}
                          >
                            <Pencil className="h-3.5 w-3.5" /> Edit
                          </Button>
                          <button
                            type="button"
                            aria-label={`Delete record ${record.title}`}
                            onClick={() => void deleteRecord(record)}
                            disabled={busy === `del-record:${record.id}`}
                            className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                          >
                            {busy === `del-record:${record.id}` ? (
                              <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                    {selectedModule.fields.length > 0 && (
                      <dl className="mt-3 grid gap-x-6 gap-y-2 border-t border-border/50 pt-3 sm:grid-cols-2 lg:grid-cols-3">
                        {selectedModule.fields.map((f) => (
                          <div key={f.key} className="min-w-0">
                            <dt className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                              {f.label}
                            </dt>
                            <dd className="mt-0.5 break-words text-[13px]">
                              {displayRecordValue(f, record.data?.[f.key])}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
