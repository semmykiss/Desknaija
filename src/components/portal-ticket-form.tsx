"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { storeRecentTicket } from "@/lib/portal-client";
import { Loader2, Paperclip, Send, Upload, X } from "lucide-react";

export type PortalServiceOption = { id: string; name: string; slug: string; departmentId?: string | null };

export type PortalTicketTypeOption = {
  slug: string;
  name: string;
  description?: string | null;
  departmentId?: string | null;
};

export type PortalCustomFieldOption = {
  slug: string;
  name: string;
  fieldType: "text" | "textarea" | "number" | "date" | "select" | "multiselect" | "checkbox";
  options: Array<{ value: string; label?: string } | string>;
  isRequired: boolean;
  departmentId: string | null;
  helpText?: string | null;
};

const BASE_TYPES: PortalTicketTypeOption[] = [
  { slug: "question", name: "Question" },
  { slug: "incident", name: "Something is broken" },
  { slug: "problem", name: "Ongoing problem" },
  { slug: "feature", name: "Feature request" },
];

function normalizeOptions(field: PortalCustomFieldOption) {
  return field.options.map((o) => (typeof o === "string" ? { value: o, label: o } : { value: o.value, label: o.label ?? o.value }));
}

export function PortalTicketForm({
  tenantSlug,
  services = [],
  initialServiceId,
  defaultDepartmentId = null,
  ticketTypes = [],
  customFields = [],
  attachmentsEnabled = false,
  maxAttachmentMb = 10,
}: {
  tenantSlug: string;
  services?: PortalServiceOption[];
  initialServiceId?: string;
  defaultDepartmentId?: string | null;
  ticketTypes?: PortalTicketTypeOption[];
  customFields?: PortalCustomFieldOption[];
  attachmentsEnabled?: boolean;
  maxAttachmentMb?: number;
}) {
  const router = useRouter();
  const baseTypes = ticketTypes.length ? ticketTypes : BASE_TYPES;
  const initialDept =
    (initialServiceId ? services.find((s) => s.id === initialServiceId)?.departmentId : null) ?? defaultDepartmentId ?? null;
  const initialTypes = baseTypes.filter((t) => !t.departmentId || t.departmentId === initialDept);
  const [form, setForm] = useState({
    name: "",
    email: "",
    subject: "",
    body: "",
    type: initialTypes[0]?.slug ?? baseTypes[0]?.slug ?? "question",
    serviceId: initialServiceId ?? "",
  });
  const [customValues, setCustomValues] = useState<Record<string, unknown>>({});
  const [files, setFiles] = useState<File[]>([]);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const selectedDepartmentId =
    (form.serviceId ? services.find((s) => s.id === form.serviceId)?.departmentId : null) ?? defaultDepartmentId ?? null;
  const applicableTypes = baseTypes.filter((t) => !t.departmentId || t.departmentId === selectedDepartmentId);
  const typeOptions = applicableTypes.length ? applicableTypes : BASE_TYPES;
  const effectiveType = typeOptions.some((t) => t.slug === form.type) ? form.type : typeOptions[0]?.slug ?? "question";
  const applicableFields = customFields.filter((f) => !f.departmentId || f.departmentId === selectedDepartmentId);

  function handleServiceChange(serviceId: string) {
    const dept = (serviceId ? services.find((s) => s.id === serviceId)?.departmentId : null) ?? defaultDepartmentId ?? null;
    const nextTypes = baseTypes.filter((t) => !t.departmentId || t.departmentId === dept);
    setForm((f) => ({
      ...f,
      serviceId,
      type: nextTypes.some((t) => t.slug === f.type) ? f.type : nextTypes[0]?.slug ?? "question",
    }));
  }

  function setValue(slug: string, value: unknown) {
    setCustomValues((prev) => ({ ...prev, [slug]: value }));
  }

  function handleFiles(list: FileList | null) {
    setFiles(list ? Array.from(list) : []);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (files.length > 5) {
      setError("You can attach up to 5 files at once.");
      return;
    }
    if (files.some((f) => f.size > maxAttachmentMb * 1024 * 1024)) {
      setError(`Each file must be ${maxAttachmentMb} MB or smaller.`);
      return;
    }
    setLoading(true);
    const payloadCustomFields: Record<string, unknown> = {};
    for (const field of applicableFields) {
      const value = customValues[field.slug];
      if (value === undefined || value === "" || value === null) continue;
      if (Array.isArray(value) && value.length === 0) continue;
      payloadCustomFields[field.slug] = value;
    }
    for (const field of applicableFields) {
      if (!field.isRequired) continue;
      const value = payloadCustomFields[field.slug];
      if (value === undefined || value === null || value === "") {
        setError(`Please complete "${field.name}".`);
        setLoading(false);
        return;
      }
    }
    const payload: Record<string, unknown> = {
      name: form.name,
      email: form.email,
      subject: form.subject,
      body: form.body,
      type: effectiveType,
      tenant: tenantSlug,
    };
    if (form.serviceId) payload.serviceId = form.serviceId;
    if (Object.keys(payloadCustomFields).length > 0) payload.customFields = payloadCustomFields;

    try {
      let res: Response;
      if (files.length > 0) {
        const fd = new FormData();
        for (const [key, value] of Object.entries(payload)) {
          if (value === undefined || value === null) continue;
          fd.append(key, typeof value === "string" ? value : JSON.stringify(value));
        }
        for (const file of files) fd.append("attachments", file, file.name);
        res = await fetch("/api/portal/tickets", { method: "POST", body: fd });
      } else {
        res = await fetch("/api/portal/tickets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      }
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not submit your request.");
        return;
      }
      if (data.ticket?.id) {
        storeRecentTicket(tenantSlug, {
          id: data.ticket.id,
          number: data.ticket.number,
          subject: data.ticket.subject,
          token: data.ticket.portalToken,
        });
      }
      const baseUrl: string = data.trackingUrl ?? `/portal?tenant=${encodeURIComponent(tenantSlug)}`;
      router.push(baseUrl);
      router.refresh();
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="p-name">Your name</Label>
          <Input id="p-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Chidi Okafor" required maxLength={200} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="p-email">Email</Label>
          <Input id="p-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="you@email.com" required maxLength={320} />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-[1fr_11rem]">
        <div className="space-y-2">
          <Label htmlFor="p-subject">Subject</Label>
          <Input id="p-subject" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder="How can we help?" required maxLength={300} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="p-type">Type of request</Label>
          <Select id="p-type" value={effectiveType} onChange={(e) => setForm({ ...form, type: e.target.value })}>
            {typeOptions.map((t) => (
              <option key={t.slug} value={t.slug}>{t.name}</option>
            ))}
          </Select>
        </div>
      </div>
      {services.length > 0 && (
        <div className="space-y-2">
          <Label htmlFor="p-service">Service (optional)</Label>
          <Select id="p-service" value={form.serviceId} onChange={(e) => handleServiceChange(e.target.value)}>
            <option value="">General request</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </Select>
        </div>
      )}
      <div className="space-y-2">
        <Label htmlFor="p-body">Describe your issue</Label>
        <Textarea id="p-body" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} rows={5} placeholder="Tell us what's happening." required maxLength={20000} />
      </div>

      {applicableFields.length > 0 && (
        <div className="space-y-4 rounded-xl border bg-muted/20 p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Additional details</p>
          {applicableFields.map((field) => {
            const id = `p-cf-${field.slug}`;
            const value = customValues[field.slug];
            const options = normalizeOptions(field);
            return (
              <div key={field.slug} className="space-y-2">
                {field.fieldType === "checkbox" ? (
                  <label htmlFor={id} className="flex items-center gap-2 text-sm font-medium">
                    <input
                      id={id}
                      type="checkbox"
                      checked={value === true}
                      onChange={(e) => setValue(field.slug, e.target.checked)}
                    />
                    {field.name}
                    {field.isRequired && <span className="text-destructive">*</span>}
                  </label>
                ) : (
                  <Label htmlFor={id}>
                    {field.name}
                    {field.isRequired && <span className="ml-0.5 text-destructive">*</span>}
                  </Label>
                )}

                {field.fieldType === "textarea" && (
                  <Textarea id={id} rows={3} value={typeof value === "string" ? value : ""} onChange={(e) => setValue(field.slug, e.target.value)} required={field.isRequired} />
                )}
                {(field.fieldType === "text" || field.fieldType === "date") && (
                  <Input
                    id={id}
                    type={field.fieldType === "date" ? "date" : "text"}
                    value={typeof value === "string" ? value : ""}
                    onChange={(e) => setValue(field.slug, e.target.value)}
                    required={field.isRequired}
                  />
                )}
                {field.fieldType === "number" && (
                  <Input
                    id={id}
                    type="number"
                    value={typeof value === "number" || typeof value === "string" ? value : ""}
                    onChange={(e) => setValue(field.slug, e.target.value === "" ? "" : Number(e.target.value))}
                    required={field.isRequired}
                  />
                )}
                {field.fieldType === "select" && (
                  <Select id={id} value={typeof value === "string" ? value : ""} onChange={(e) => setValue(field.slug, e.target.value)} required={field.isRequired}>
                    <option value="">Select…</option>
                    {options.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </Select>
                )}
                {field.fieldType === "multiselect" && (
                  <div id={id} className="flex flex-wrap gap-3">
                    {options.map((o) => {
                      const selected = Array.isArray(value) ? (value as string[]) : [];
                      const checked = selected.includes(o.value);
                      return (
                        <label key={o.value} className="flex items-center gap-1.5 text-sm">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setValue(field.slug, e.target.checked ? [...selected, o.value] : selected.filter((v) => v !== o.value))
                            }
                          />
                          {o.label}
                        </label>
                      );
                    })}
                  </div>
                )}
                {field.helpText && <p className="text-xs text-muted-foreground">{field.helpText}</p>}
              </div>
            );
          })}
        </div>
      )}

      {attachmentsEnabled && (
        <div className="space-y-2">
          <Label htmlFor="p-files" className="flex items-center gap-1.5">
            <Paperclip className="h-3.5 w-3.5" /> Attachments (optional)
          </Label>
          <label
            htmlFor="p-files"
            className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed bg-muted/20 px-4 py-3 text-sm text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
          >
            <Upload className="h-4 w-4" />
            {files.length ? `${files.length} file${files.length > 1 ? "s" : ""} selected` : "Choose files to attach"}
            <input
              key={fileInputKey}
              id="p-files"
              type="file"
              multiple
              className="sr-only"
              onChange={(e) => handleFiles(e.target.files)}
            />
          </label>
          {files.length > 0 && (
            <ul className="space-y-1.5">
              {files.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex items-center justify-between gap-2 rounded-lg border bg-card px-3 py-1.5 text-xs">
                  <span className="min-w-0 truncate">{f.name}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${f.name}`}
                    onClick={() => {
                      setFiles((prev) => prev.filter((_, idx) => idx !== i));
                      setFileInputKey((k) => k + 1);
                    }}
                    className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">
            Up to 5 files, {maxAttachmentMb} MB each. PDF, images, Office documents, text, CSV or ZIP.
          </p>
        </div>
      )}

      {error && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
      <Button type="submit" variant="brand" className="w-full" disabled={loading}>
        {loading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" /> Submitting request…
          </>
        ) : (
          <>
            <Send className="h-4 w-4" /> Submit request
          </>
        )}
      </Button>
    </form>
  );
}
