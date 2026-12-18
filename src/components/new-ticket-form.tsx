"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Loader2, ArrowLeft, Zap } from "lucide-react";
import Link from "next/link";

type TicketTypeOption = { slug: string; name: string; color: string };
type FieldOption = { value: string; label?: string } | string;
type FieldDef = {
  id: string;
  slug: string;
  name: string;
  fieldType: "text" | "textarea" | "number" | "date" | "select" | "multiselect" | "checkbox";
  options: FieldOption[];
  helpText: string | null;
  isRequired: boolean;
};

const LEGACY_TYPES: TicketTypeOption[] = [
  { slug: "question", name: "Question", color: "#6366f1" },
  { slug: "incident", name: "Incident", color: "#f59e0b" },
  { slug: "problem", name: "Problem", color: "#ef4444" },
  { slug: "feature", name: "Feature request", color: "#10b981" },
];

const optionValue = (o: FieldOption) => (typeof o === "string" ? o : o.value);
const optionLabel = (o: FieldOption) => (typeof o === "string" ? o : o.label ?? o.value);

export function NewTicketForm({
  customers,
  tagNames,
  departments,
}: {
  customers: { id: string; name: string; email: string | null }[];
  tagNames: string[];
  departments: { id: string; name: string; isRestricted: boolean }[];
}) {
  const router = useRouter();
  const [form, setForm] = useState({
    subject: "",
    body: "",
    customerId: "",
    priority: "medium",
    type: "question",
    category: "",
    channel: "portal",
    departmentId: departments[0]?.id ?? "",
    tags: [] as string[],
  });
  const [tagInput, setTagInput] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  // Phase 1b: catalogue + custom fields for the selected department.
  const [types, setTypes] = useState<TicketTypeOption[]>(LEGACY_TYPES);
  const [fields, setFields] = useState<FieldDef[]>([]);
  const [fieldValues, setFieldValues] = useState<Record<string, unknown>>({});
  const [fieldsEnabled, setFieldsEnabled] = useState(false);

  // Phase 1d: duplicate pre-check (debounced).
  const [duplicates, setDuplicates] = useState<Array<{ id: string; number: number; subject: string; score: number }>>([]);
  const duplicateTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (duplicateTimer.current) clearTimeout(duplicateTimer.current);
    const subject = form.subject.trim();
    if (subject.length < 8) {
      setDuplicates([]);
      return;
    }
    duplicateTimer.current = setTimeout(() => {
      const params = new URLSearchParams({ subject });
      if (form.body.trim()) params.set("body", form.body.trim().slice(0, 500));
      if (form.customerId) params.set("customerId", form.customerId);
      if (form.departmentId) params.set("departmentId", form.departmentId);
      fetch(`/api/tickets/check-duplicates?${params.toString()}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => setDuplicates(data?.duplicates ?? []))
        .catch(() => setDuplicates([]));
    }, 400);
    return () => {
      if (duplicateTimer.current) clearTimeout(duplicateTimer.current);
    };
  }, [form.subject, form.body, form.customerId, form.departmentId]);

  useEffect(() => {
    if (!form.departmentId) return;
    let cancelled = false;
    fetch(`/api/ticket-fields?departmentId=${encodeURIComponent(form.departmentId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        setFieldsEnabled(Boolean(data.enabled));
        if (data.types?.length) {
          setTypes(data.types);
          setForm((f) => (f.type && data.types.some((t: TicketTypeOption) => t.slug === f.type) ? f : { ...f, type: data.types[0].slug }));
        }
        setFields(data.fields ?? []);
        // Drop values for fields that no longer apply to this department.
        setFieldValues((prev) => {
          const slugs = new Set((data.fields ?? []).map((f: FieldDef) => f.slug));
          return Object.fromEntries(Object.entries(prev).filter(([k]) => slugs.has(k)));
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [form.departmentId]);

  function addTag() {
    const t = tagInput.trim().toLowerCase();
    if (t && !form.tags.includes(t)) setForm((f) => ({ ...f, tags: [...f.tags, t] }));
    setTagInput("");
  }

  function setFieldValue(slug: string, value: unknown) {
    setFieldValues((prev) => {
      const next = { ...prev };
      if (value === "" || value === null || value === undefined) delete next[slug];
      else next[slug] = value;
      return next;
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subject: form.subject,
          body: form.body,
          priority: form.priority,
          type: form.type || undefined,
          category: form.category || undefined,
          customerId: form.customerId || undefined,
          channel: form.channel,
          tags: form.tags,
          departmentId: form.departmentId || undefined,
          customFields: fieldsEnabled && Object.keys(fieldValues).length ? fieldValues : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not create ticket.");
        return;
      }
      router.push(`/dashboard/tickets/${data.ticket.id}`);
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  const fieldClass = "flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <div className="mx-auto max-w-2xl">
      <Link href="/dashboard/tickets" className="mb-6 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Back to tickets
      </Link>
      <Card>
        <CardHeader>
          <CardTitle>Create a ticket</CardTitle>
          <CardDescription>Automation rules (auto-assignment, tagging, acknowledgement) run as soon as the ticket is created.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="subject">Subject</Label>
              <Input id="subject" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder="Brief summary of the issue" required />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {departments.length > 0 && (
                <div className="space-y-2">
                  <Label htmlFor="department">Department</Label>
                  <select id="department" value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })} className={fieldClass}>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>{d.name}{d.isRestricted ? " (restricted)" : ""}</option>
                    ))}
                  </select>
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="customer">Customer (requester)</Label>
                <select id="customer" value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value })} className={fieldClass}>
                  <option value="">— No customer (internal) —</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>{c.name} {c.email ? `(${c.email})` : ""}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="channel">Channel</Label>
                <select id="channel" value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })} className={fieldClass}>
                  <option value="portal">Portal</option>
                  <option value="email">Email</option>
                  <option value="chat">Live Chat</option>
                  <option value="call">Call</option>
                  <option value="whatsapp">WhatsApp</option>
                  <option value="api">API</option>
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="priority">Priority</Label>
                <select id="priority" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} className={fieldClass}>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="type">Type</Label>
                <select id="type" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className={fieldClass}>
                  {types.map((t) => (
                    <option key={t.slug} value={t.slug}>{t.name}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="category">Category</Label>
                <Input id="category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="e.g. Billing, Technical" list="cats" />
                <datalist id="cats">
                  <option value="Billing" /><option value="Technical" /><option value="Account" /><option value="Orders" /><option value="Feedback" />
                </datalist>
              </div>
              <div className="space-y-2">
                <Label htmlFor="tags">Tags</Label>
                <div className="flex gap-2">
                  <Input id="tags" value={tagInput} onChange={(e) => setTagInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTag(); } }} placeholder="Type and press Enter" list="tag-suggestions" />
                  <Button type="button" variant="outline" onClick={addTag}>Add</Button>
                  <datalist id="tag-suggestions">
                    {tagNames.map((t) => <option key={t} value={t} />)}
                  </datalist>
                </div>
                {form.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {form.tags.map((t) => (
                      <button key={t} type="button" onClick={() => setForm((f) => ({ ...f, tags: f.tags.filter((x) => x !== t) }))} className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600 hover:bg-rose-100 hover:text-rose-700">
                        {t} ×
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Phase 1b: custom fields for the selected department */}
            {fieldsEnabled && fields.length > 0 && (
              <div className="space-y-4 rounded-lg border bg-slate-50/60 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Additional details</p>
                {fields.map((f) => (
                  <div key={f.id} className="space-y-1.5">
                    <Label htmlFor={`cf-${f.slug}`}>
                      {f.name}
                      {f.isRequired && <span className="ml-1 text-rose-600">*</span>}
                    </Label>
                    {f.fieldType === "textarea" && (
                      <Textarea id={`cf-${f.slug}`} value={String(fieldValues[f.slug] ?? "")} onChange={(e) => setFieldValue(f.slug, e.target.value)} rows={3} />
                    )}
                    {f.fieldType === "text" && (
                      <Input id={`cf-${f.slug}`} value={String(fieldValues[f.slug] ?? "")} onChange={(e) => setFieldValue(f.slug, e.target.value)} />
                    )}
                    {f.fieldType === "number" && (
                      <Input id={`cf-${f.slug}`} type="number" value={fieldValues[f.slug] === undefined ? "" : String(fieldValues[f.slug])} onChange={(e) => setFieldValue(f.slug, e.target.value === "" ? "" : Number(e.target.value))} />
                    )}
                    {f.fieldType === "date" && (
                      <Input id={`cf-${f.slug}`} type="date" value={String(fieldValues[f.slug] ?? "")} onChange={(e) => setFieldValue(f.slug, e.target.value)} />
                    )}
                    {f.fieldType === "select" && (
                      <select id={`cf-${f.slug}`} value={String(fieldValues[f.slug] ?? "")} onChange={(e) => setFieldValue(f.slug, e.target.value)} className={fieldClass}>
                        <option value="">— Choose —</option>
                        {f.options.map((o) => <option key={optionValue(o)} value={optionValue(o)}>{optionLabel(o)}</option>)}
                      </select>
                    )}
                    {f.fieldType === "multiselect" && (
                      <div id={`cf-${f.slug}`} className="flex flex-wrap gap-2">
                        {f.options.map((o) => {
                          const selected = Array.isArray(fieldValues[f.slug]) && (fieldValues[f.slug] as string[]).includes(optionValue(o));
                          return (
                            <button
                              key={optionValue(o)}
                              type="button"
                              onClick={() => {
                                const cur = Array.isArray(fieldValues[f.slug]) ? [...(fieldValues[f.slug] as string[])] : [];
                                setFieldValue(f.slug, selected ? cur.filter((v) => v !== optionValue(o)) : [...cur, optionValue(o)]);
                              }}
                              className={`rounded-full border px-3 py-1 text-xs font-medium ${selected ? "border-primary bg-primary/10 text-primary" : "border-slate-200 text-muted-foreground hover:border-slate-300"}`}
                            >
                              {optionLabel(o)}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {f.fieldType === "checkbox" && (
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={Boolean(fieldValues[f.slug])} onChange={(e) => setFieldValue(f.slug, e.target.checked || "")} />
                        Yes
                      </label>
                    )}
                    {f.helpText && <p className="text-xs text-muted-foreground">{f.helpText}</p>}
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="body">Description</Label>
              <Textarea id="body" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} placeholder="Describe the issue in detail…" rows={6} required />
            </div>

            {duplicates.length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-4" role="status">
                <p className="text-sm font-medium text-amber-800">Possible duplicates — consider replying to an existing ticket instead:</p>
                <ul className="mt-2 space-y-1">
                  {duplicates.map((d) => (
                    <li key={d.id}>
                      <Link href={`/dashboard/tickets/${d.id}`} className="text-sm text-amber-900 underline hover:no-underline">
                        #{d.number} — {d.subject}
                      </Link>{" "}
                      <span className="text-xs text-amber-700">({Math.round(d.score * 100)}% match)</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {error && <p className="text-sm text-destructive">{error}</p>}
            <div className="flex items-center justify-between gap-2">
              <p className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Zap className="h-3.5 w-3.5 text-amber-500" /> Automation runs on create</p>
              <div className="flex gap-2">
                <Button type="button" variant="outline" asChild><Link href="/dashboard/tickets">Cancel</Link></Button>
                <Button type="submit" className="gradient-brand" disabled={loading}>
                  {loading && <Loader2 className="h-4 w-4 animate-spin" />} Create ticket
                </Button>
              </div>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
