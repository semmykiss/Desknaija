"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Loader2 } from "lucide-react";

export type PortalServiceOption = { id: string; name: string; slug: string };

export function PortalTicketForm({ services = [], initialServiceId }: { services?: PortalServiceOption[]; initialServiceId?: string }) {
  const router = useRouter();
  const [form, setForm] = useState({ name: "", email: "", subject: "", body: "", category: "question", serviceId: initialServiceId ?? "" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    const payload: Record<string, unknown> = { ...form };
    if (!payload.serviceId) delete payload.serviceId;
    const res = await fetch("/api/portal/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    setLoading(false);
    if (!res.ok) {
      setError(data.error ?? "Could not submit your request.");
      return;
    }
    // Go straight to the ticket thread so the customer can follow updates.
    router.push(data.trackingUrl ?? "/portal?t=1");
    router.refresh();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="p-name">Your name</Label>
          <Input id="p-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Chidi Okafor" required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="p-email">Email</Label>
          <Input id="p-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="you@email.com" required />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-[1fr_11rem]">
        <div className="space-y-2">
          <Label htmlFor="p-subject">Subject</Label>
          <Input id="p-subject" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder="How can we help?" required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="p-cat">Type of request</Label>
          <select id="p-cat" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
            <option value="question">Question</option>
            <option value="incident">Something is broken</option>
            <option value="problem">Ongoing problem</option>
            <option value="feature">Feature request</option>
          </select>
        </div>
      </div>
      {services.length > 0 && (
        <div className="space-y-2">
          <Label htmlFor="p-service">Service (optional)</Label>
          <select
            id="p-service"
            value={form.serviceId}
            onChange={(e) => setForm({ ...form, serviceId: e.target.value })}
            className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">General request</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </div>
      )}
      <div className="space-y-2">
        <Label htmlFor="p-body">Describe your issue</Label>
        <Textarea id="p-body" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} rows={5} placeholder="Tell us what's happening…" required />
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button type="submit" className="w-full gradient-brand" disabled={loading}>
        {loading && <Loader2 className="h-4 w-4 animate-spin" />} Submit request
      </Button>
    </form>
  );
}
