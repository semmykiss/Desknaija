"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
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
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import { cn, formatRelative } from "@/lib/utils";
import {
  WarningCircle,
  ArrowUp,
  ArrowDown,
  Check,
  ArrowSquareOut,
  FileText,
  CircleNotch,
  Plus,
  FloppyDisk,
  Trash,
} from "@phosphor-icons/react/ssr";

export type WebFormFieldDraft = {
  key: string;
  label: string;
  type: string;
  required: boolean;
  placeholder: string;
  helpText: string;
  optionsText: string;
};

export type WebFormSettingsDraft = {
  title: string;
  description: string;
  submitLabel: string;
  successMessage: string;
  redirectUrl: string;
  defaultPriority: string;
  defaultType: string;
  defaultDepartmentId: string;
  tagsText: string;
};

export type WebFormRecord = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  isActive: boolean;
  submissionCount: number;
  fields: Array<{
    key: string;
    label: string;
    type: string;
    required?: boolean;
    placeholder?: string;
    helpText?: string;
    options?: string[];
  }>;
  settings: {
    title?: string;
    description?: string;
    submitLabel?: string;
    successMessage?: string;
    redirectUrl?: string;
    defaultPriority?: string;
    defaultType?: string;
    defaultDepartmentId?: string;
    tags?: string[];
  };
  updatedAt: string;
};

const FIELD_TYPES = [
  { value: "text", label: "Short text" },
  { value: "email", label: "Email" },
  { value: "tel", label: "Phone" },
  { value: "textarea", label: "Long text" },
  { value: "select", label: "Dropdown" },
  { value: "checkbox", label: "Checkbox" },
];

const PRIORITIES = ["low", "medium", "high", "urgent"];

function emptyField(): WebFormFieldDraft {
  return {
    key: "",
    label: "",
    type: "text",
    required: false,
    placeholder: "",
    helpText: "",
    optionsText: "",
  };
}

function draftFromForm(form?: WebFormRecord) {
  const fields: WebFormFieldDraft[] = form
    ? form.fields.map((f) => ({
        key: f.key,
        label: f.label,
        type: f.type,
        required: !!f.required,
        placeholder: f.placeholder ?? "",
        helpText: f.helpText ?? "",
        optionsText: (f.options ?? []).join(","),
      }))
    : [
        {
          key: "name",
          label: "Your name",
          type: "text",
          required: true,
          placeholder: "",
          helpText: "",
          optionsText: "",
        },
        {
          key: "email",
          label: "Email address",
          type: "email",
          required: true,
          placeholder: "",
          helpText: "",
          optionsText: "",
        },
        {
          key: "subject",
          label: "Subject",
          type: "text",
          required: true,
          placeholder: "",
          helpText: "",
          optionsText: "",
        },
        {
          key: "message",
          label: "How can we help?",
          type: "textarea",
          required: true,
          placeholder: "",
          helpText: "",
          optionsText: "",
        },
      ];
  const s = form?.settings ?? {};
  return {
    name: form?.name ?? "",
    slug: form?.slug ?? "",
    description: form?.description ?? "",
    isActive: form?.isActive ?? true,
    fields,
    settings: {
      title: s.title ?? "",
      description: s.description ?? "",
      submitLabel: s.submitLabel ?? "",
      successMessage: s.successMessage ?? "",
      redirectUrl: s.redirectUrl ?? "",
      defaultPriority: s.defaultPriority ?? "medium",
      defaultType: s.defaultType ?? "",
      defaultDepartmentId: s.defaultDepartmentId ?? "",
      tagsText: (s.tags ?? []).join(","),
    } as WebFormSettingsDraft,
  };
}

function payloadOf(draft: ReturnType<typeof draftFromForm>) {
  const settings: Record<string, unknown> = {
    title: draft.settings.title.trim() || undefined,
    description: draft.settings.description.trim() || undefined,
    submitLabel: draft.settings.submitLabel.trim() || undefined,
    successMessage: draft.settings.successMessage.trim() || undefined,
    redirectUrl: draft.settings.redirectUrl.trim() || undefined,
    defaultPriority: draft.settings.defaultPriority || undefined,
    defaultType: draft.settings.defaultType || undefined,
    defaultDepartmentId: draft.settings.defaultDepartmentId || undefined,
    tags: draft.settings.tagsText
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean),
  };
  return {
    name: draft.name.trim(),
    slug: draft.slug.trim() || undefined,
    description: draft.description.trim() || null,
    isActive: draft.isActive,
    fields: draft.fields.map((f) => ({
      key: f.key.trim() || undefined,
      label: f.label.trim(),
      type: f.type,
      required: f.required,
      placeholder: f.placeholder.trim() || undefined,
      helpText: f.helpText.trim() || undefined,
      options:
        f.type === "select"
          ? f.optionsText
              .split(",")
              .map((o) => o.trim())
              .filter(Boolean)
          : undefined,
    })),
    settings,
  };
}

export function WebFormsManager({
  forms,
  departments,
  ticketTypes,
  tenantSlug,
  canManage,
}: {
  forms: WebFormRecord[];
  departments: { id: string; name: string }[];
  ticketTypes: { slug: string; name: string }[];
  tenantSlug: string;
  canManage: boolean;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(
    forms[0]?.id ?? "new",
  );
  const selected =
    selectedId === "new" ? undefined : forms.find((f) => f.id === selectedId);

  return (
    <div className="grid gap-5 xl:grid-cols-[300px_minmax(0,1fr)]">
      <aside className="space-y-3">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <FileText className="h-4 w-4" /> Your forms
            </CardTitle>
            <CardDescription>
              Public intake forms that create contacts and tickets.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-1.5">
            {forms.length === 0 && (
              <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                No forms yet. Create your first intake form.
              </p>
            )}
            {forms.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setSelectedId(f.id)}
                className={cn(
                  "flex w-full items-start justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors",
                  selectedId === f.id
                    ? "border-primary/40 bg-primary/5"
                    : "border-transparent hover:border-border hover:bg-muted/40",
                )}
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">
                    {f.name}
                  </span>
                  <span className="block truncate font-mono text-[11px] text-muted-foreground">
                    /forms/{f.slug}
                  </span>
                  <span className="block text-[11px] text-muted-foreground">
                    {f.submissionCount} submission
                    {f.submissionCount === 1 ? "" : "s"}
                  </span>
                </span>
                {!f.isActive && (
                  <Badge variant="secondary" className="shrink-0 text-[10px]">
                    Off
                  </Badge>
                )}
              </button>
            ))}
            {canManage && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2 w-full gap-1.5 text-xs"
                onClick={() => setSelectedId("new")}
              >
                <Plus className="h-3.5 w-3.5" /> New form
              </Button>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="space-y-1.5 p-4 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">How intake works</p>
            <p>
              Each submission finds or creates a contact by email, opens a
              ticket in the configured queue and is recorded in the audit log.
            </p>
            <Link
              href="/dashboard/tickets"
              className="inline-block font-medium text-primary hover:underline"
            >
              View tickets →
            </Link>
          </CardContent>
        </Card>
      </aside>

      <WebFormEditor
        key={selected?.id ?? "new"}
        form={selected}
        departments={departments}
        ticketTypes={ticketTypes}
        tenantSlug={tenantSlug}
        canManage={canManage}
        onCreated={(id) => setSelectedId(id)}
      />
    </div>
  );
}

function WebFormEditor({
  form,
  departments,
  ticketTypes,
  tenantSlug,
  canManage,
  onCreated,
}: {
  form?: WebFormRecord;
  departments: { id: string; name: string }[];
  ticketTypes: { slug: string; name: string }[];
  tenantSlug: string;
  canManage: boolean;
  onCreated: (id: string) => void;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState(() => draftFromForm(form));
  const [busy, setBusy] = useState("");
  const [flash, setFlash] = useState<{ ok: boolean; message: string } | null>(
    null,
  );

  function patch(part: Partial<typeof draft>) {
    setDraft((d) => ({ ...d, ...part }));
    setFlash(null);
  }
  function patchSettings(part: Partial<WebFormSettingsDraft>) {
    setDraft((d) => ({ ...d, settings: { ...d.settings, ...part } }));
    setFlash(null);
  }
  function patchField(i: number, part: Partial<WebFormFieldDraft>) {
    setDraft((d) => ({
      ...d,
      fields: d.fields.map((f, idx) => (idx === i ? { ...f, ...part } : f)),
    }));
    setFlash(null);
  }
  function moveField(i: number, dir: -1 | 1) {
    const j = i + dir;
    setDraft((d) => {
      if (j < 0 || j >= d.fields.length) return d;
      const next = d.fields.slice();
      [next[i], next[j]] = [next[j], next[i]];
      return { ...d, fields: next };
    });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!canManage || busy) return;
    setBusy("save");
    setFlash(null);
    try {
      const body = payloadOf(draft);
      if (form) {
        const res = await api<{ form: { id: string; slug: string } }>(
          `/api/manage/forms/${form.id}`,
          { method: "PATCH", body },
        );
        setFlash({ ok: true, message: "Form saved." });
        if (res.form?.slug && res.form.slug !== draft.slug)
          patch({ slug: res.form.slug });
      } else {
        const res = await api<{ form: { id: string; slug: string } }>(
          "/api/manage/forms",
          { method: "POST", body },
        );
        setFlash({ ok: true, message: "Form created." });
        onCreated(res.form.id);
      }
      router.refresh();
    } catch (err: any) {
      setFlash({ ok: false, message: err?.message ?? "Could not save form" });
    } finally {
      setBusy("");
    }
  }

  async function remove() {
    if (!form || !canManage || busy) return;
    if (
      !window.confirm(
        `Delete form"${form.name}"? Its public link will stop working.`,
      )
    )
      return;
    setBusy("delete");
    setFlash(null);
    try {
      await api(`/api/manage/forms/${form.id}`, { method: "DELETE" });
      router.refresh();
    } catch (err: any) {
      setFlash({ ok: false, message: err?.message ?? "Could not delete form" });
      setBusy("");
    }
  }

  const publicPath = form
    ? `/forms/${draft.slug || form.slug}?tenant=${encodeURIComponent(tenantSlug)}`
    : "";

  return (
    <div className="space-y-5">
      {form && (
        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 space-y-0">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                {form.name}
                {draft.isActive ? (
                  <Badge variant="success">Live</Badge>
                ) : (
                  <Badge variant="secondary">Draft</Badge>
                )}
              </CardTitle>
              <CardDescription suppressHydrationWarning>
                {form.submissionCount} submission
                {form.submissionCount === 1 ? "" : "s"} • updated{" "}
                {formatRelative(new Date(form.updatedAt))}
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5 text-xs"
                asChild
              >
                <Link href={publicPath} target="_blank" rel="noreferrer">
                  <ArrowSquareOut className="h-3.5 w-3.5" /> Open public form
                </Link>
              </Button>
              {canManage && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="gap-1.5 text-xs text-destructive hover:text-destructive"
                  disabled={busy === "delete"}
                  onClick={() => void remove()}
                >
                  {busy === "delete" ? (
                    <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash className="h-3.5 w-3.5" />
                  )}{" "}
                  Delete
                </Button>
              )}
            </div>
          </CardHeader>
        </Card>
      )}

      <form onSubmit={save} className="space-y-5">
        {flash && (
          <div
            role="status"
            className={
              flash.ok
                ? "rounded-xl border border-success/30 bg-success/10 px-4 py-2.5 text-sm text-success"
                : "flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
            }
          >
            {!flash.ok && <WarningCircle className="h-4 w-4 shrink-0" />}{" "}
            {flash.message}
          </div>
        )}

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Basics</CardTitle>
            <CardDescription>
              Name, public URL slug and when the form is available.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="wf-name">Form name</Label>
              <Input
                id="wf-name"
                value={draft.name}
                onChange={(e) => patch({ name: e.target.value })}
                placeholder="Support request"
                required
                minLength={2}
                maxLength={150}
                disabled={!canManage}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wf-slug">URL slug</Label>
              <Input
                id="wf-slug"
                value={draft.slug}
                onChange={(e) => patch({ slug: e.target.value })}
                placeholder="support-request"
                maxLength={120}
                disabled={!canManage}
                className="font-mono text-xs"
              />
              <p className="text-[11px] text-muted-foreground">
                Public link: <code>/forms/{draft.slug || "auto"}</code>?tenant=
                {tenantSlug}
              </p>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="wf-description">Internal description</Label>
              <Input
                id="wf-description"
                value={draft.description}
                onChange={(e) => patch({ description: e.target.value })}
                maxLength={500}
                disabled={!canManage}
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={draft.isActive}
                onChange={(e) => patch({ isActive: e.target.checked })}
                disabled={!canManage}
              />
              Form is active and accepting submissions
            </label>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle className="text-base">Fields</CardTitle>
              <CardDescription>
                Include a name, email and subject field so contacts and tickets
                are created automatically.
              </CardDescription>
            </div>
            {canManage && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1.5 text-xs"
                onClick={() =>
                  patch({ fields: [...draft.fields, emptyField()] })
                }
              >
                <Plus className="h-3.5 w-3.5" /> Add field
              </Button>
            )}
          </CardHeader>
          <CardContent className="space-y-3">
            {draft.fields.map((f, i) => (
              <div
                key={i}
                className="space-y-2 rounded-xl border border-border/70 bg-muted/15 p-3"
              >
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-[9rem] flex-1 space-y-1">
                    <Label
                      htmlFor={`wf-f-label-${i}`}
                      className="text-[11px] text-muted-foreground"
                    >
                      Label
                    </Label>
                    <Input
                      id={`wf-f-label-${i}`}
                      value={f.label}
                      onChange={(e) => patchField(i, { label: e.target.value })}
                      placeholder="Your name"
                      maxLength={120}
                      disabled={!canManage}
                      className="h-9"
                    />
                  </div>
                  <div className="w-32 space-y-1">
                    <Label
                      htmlFor={`wf-f-key-${i}`}
                      className="text-[11px] text-muted-foreground"
                    >
                      Key
                    </Label>
                    <Input
                      id={`wf-f-key-${i}`}
                      value={f.key}
                      onChange={(e) => patchField(i, { key: e.target.value })}
                      placeholder="auto"
                      maxLength={60}
                      disabled={!canManage}
                      className="h-9 font-mono text-xs"
                    />
                  </div>
                  <div className="w-36 space-y-1">
                    <Label
                      htmlFor={`wf-f-type-${i}`}
                      className="text-[11px] text-muted-foreground"
                    >
                      Type
                    </Label>
                    <Select
                      id={`wf-f-type-${i}`}
                      value={f.type}
                      onChange={(e) => patchField(i, { type: e.target.value })}
                      disabled={!canManage}
                      className="h-9"
                    >
                      {FIELD_TYPES.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <label className="inline-flex h-9 items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={f.required}
                      onChange={(e) =>
                        patchField(i, { required: e.target.checked })
                      }
                      disabled={!canManage}
                    />
                    Required
                  </label>
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => moveField(i, -1)}
                      disabled={!canManage || i === 0}
                      className="rounded-md p-1.5 text-muted-foreground hover:bg-muted disabled:opacity-30"
                      aria-label="Move field up"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveField(i, 1)}
                      disabled={!canManage || i === draft.fields.length - 1}
                      className="rounded-md p-1.5 text-muted-foreground hover:bg-muted disabled:opacity-30"
                      aria-label="Move field down"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        patch({
                          fields: draft.fields.filter((_, idx) => idx !== i),
                        })
                      }
                      disabled={!canManage}
                      className="rounded-md p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-30"
                      aria-label="Remove field"
                    >
                      <Trash className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input
                    value={f.placeholder}
                    onChange={(e) =>
                      patchField(i, { placeholder: e.target.value })
                    }
                    placeholder="Placeholder (optional)"
                    maxLength={160}
                    disabled={!canManage}
                    className="h-9 text-xs"
                    aria-label={`${f.label || `Field ${i + 1}`} placeholder`}
                  />
                  <Input
                    value={f.helpText}
                    onChange={(e) =>
                      patchField(i, { helpText: e.target.value })
                    }
                    placeholder="Helper text (optional)"
                    maxLength={300}
                    disabled={!canManage}
                    className="h-9 text-xs"
                    aria-label={`${f.label || `Field ${i + 1}`} help text`}
                  />
                </div>
                {f.type === "select" && (
                  <Input
                    value={f.optionsText}
                    onChange={(e) =>
                      patchField(i, { optionsText: e.target.value })
                    }
                    placeholder="Choices separated by commas, e.g. Sales, Billing, Technical"
                    disabled={!canManage}
                    className="h-9 text-xs"
                    aria-label={`${f.label || `Field ${i + 1}`} options`}
                  />
                )}
              </div>
            ))}
            {draft.fields.length === 0 && (
              <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
                Add at least one field.
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Display &amp; routing</CardTitle>
            <CardDescription>
              What visitors see, and where submissions land.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="wf-s-title">Page heading (optional)</Label>
              <Input
                id="wf-s-title"
                value={draft.settings.title}
                onChange={(e) => patchSettings({ title: e.target.value })}
                placeholder={draft.name || "Form name"}
                maxLength={160}
                disabled={!canManage}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wf-s-submit">
                Submit button label (optional)
              </Label>
              <Input
                id="wf-s-submit"
                value={draft.settings.submitLabel}
                onChange={(e) => patchSettings({ submitLabel: e.target.value })}
                placeholder="Submit"
                maxLength={80}
                disabled={!canManage}
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="wf-s-desc">Public description</Label>
              <Textarea
                id="wf-s-desc"
                value={draft.settings.description}
                onChange={(e) => patchSettings({ description: e.target.value })}
                rows={2}
                maxLength={2000}
                disabled={!canManage}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wf-s-success">Success message</Label>
              <Input
                id="wf-s-success"
                value={draft.settings.successMessage}
                onChange={(e) =>
                  patchSettings({ successMessage: e.target.value })
                }
                placeholder="Thanks! We'll get back to you shortly."
                maxLength={500}
                disabled={!canManage}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wf-s-redirect">
                Redirect URL after submit (optional)
              </Label>
              <Input
                id="wf-s-redirect"
                value={draft.settings.redirectUrl}
                onChange={(e) => patchSettings({ redirectUrl: e.target.value })}
                placeholder="/portal or https://..."
                maxLength={500}
                disabled={!canManage}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wf-s-priority">Default priority</Label>
              <Select
                id="wf-s-priority"
                value={draft.settings.defaultPriority}
                onChange={(e) =>
                  patchSettings({ defaultPriority: e.target.value })
                }
                disabled={!canManage}
              >
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {p[0].toUpperCase() + p.slice(1)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wf-s-type">Default ticket type</Label>
              <Select
                id="wf-s-type"
                value={draft.settings.defaultType}
                onChange={(e) => patchSettings({ defaultType: e.target.value })}
                disabled={!canManage}
              >
                <option value="">Workspace default</option>
                {ticketTypes.map((t) => (
                  <option key={t.slug} value={t.slug}>
                    {t.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wf-s-dept">Department</Label>
              <Select
                id="wf-s-dept"
                value={draft.settings.defaultDepartmentId}
                onChange={(e) =>
                  patchSettings({ defaultDepartmentId: e.target.value })
                }
                disabled={!canManage}
              >
                <option value="">Unassigned department</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wf-s-tags">Tags (comma separated)</Label>
              <Input
                id="wf-s-tags"
                value={draft.settings.tagsText}
                onChange={(e) => patchSettings({ tagsText: e.target.value })}
                placeholder="website, intake"
                disabled={!canManage}
              />
            </div>
          </CardContent>
        </Card>

        {canManage && (
          <div className="flex items-center justify-end gap-2">
            {flash?.ok && (
              <span className="inline-flex items-center gap-1 text-xs text-success">
                <Check className="h-3.5 w-3.5" /> {flash.message}
              </span>
            )}
            <Button
              type="submit"
              variant="brand"
              disabled={busy === "save" || !draft.name.trim()}
            >
              {busy === "save" ? (
                <CircleNotch className="h-4 w-4 animate-spin" />
              ) : (
                <FloppyDisk className="h-4 w-4" />
              )}{" "}
              {form ? "Save form" : "Create form"}
            </Button>
          </div>
        )}
        {!canManage && (
          <p className="text-xs text-muted-foreground">
            You have read-only access to web forms. Ask an administrator for the
            form.manage permission to make changes.
          </p>
        )}
      </form>
    </div>
  );
}
