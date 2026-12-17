"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Loader2, ArrowLeft, Zap } from "lucide-react";
import Link from "next/link";

export function NewTicketForm({
  customers,
  tagNames,
}: {
  customers: { id: string; name: string; email: string | null }[];
  tagNames: string[];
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
    tags: [] as string[],
  });
  const [tagInput, setTagInput] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  function addTag() {
    const t = tagInput.trim().toLowerCase();
    if (t && !form.tags.includes(t)) setForm((f) => ({ ...f, tags: [...f.tags, t] }));
    setTagInput("");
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
          type: form.type,
          category: form.category || undefined,
          customerId: form.customerId || undefined,
          channel: form.channel,
          tags: form.tags,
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
                  <option value="question">Question</option>
                  <option value="incident">Incident</option>
                  <option value="problem">Problem</option>
                  <option value="feature">Feature request</option>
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
            <div className="space-y-2">
              <Label htmlFor="body">Description</Label>
              <Textarea id="body" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} placeholder="Describe the issue in detail…" rows={6} required />
            </div>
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
