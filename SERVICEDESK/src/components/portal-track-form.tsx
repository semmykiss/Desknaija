"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  WarningCircle,
  CircleNotch,
  MagnifyingGlass,
} from "@phosphor-icons/react/ssr";
import { storeRecentTicket } from "@/lib/portal-client";
import { portalHref } from "@/lib/portal-shared";

export function PortalTrackForm({ tenantSlug }: { tenantSlug: string }) {
  const router = useRouter();
  const [form, setForm] = useState({ number: "", email: "" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/portal/track", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, tenant: tenantSlug }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "We couldn't find that ticket.");
        return;
      }
      if (data.id && data.token) {
        if (
          typeof data.number === "number" &&
          typeof data.subject === "string"
        ) {
          storeRecentTicket(tenantSlug, {
            id: data.id,
            number: data.number,
            subject: data.subject,
            token: data.token,
          });
        }
        router.push(
          portalHref(
            `/portal/tickets/${data.id}?token=${encodeURIComponent(data.token)}`,
            tenantSlug,
          ),
        );
      } else {
        setError("We couldn't find that ticket.");
      }
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="t-number">Ticket number</Label>
        <Input
          id="t-number"
          className="h-11 rounded-xl"
          value={form.number}
          onChange={(e) => setForm({ ...form, number: e.target.value })}
          placeholder="e.g. 1042 or #01042"
          autoComplete="off"
          required
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="t-email">Email you used</Label>
        <Input
          id="t-email"
          type="email"
          className="h-11 rounded-xl"
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
          placeholder="you@email.com"
          autoComplete="email"
          required
        />
      </div>
      {error && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-destructive/20 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive"
        >
          <WarningCircle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
        </p>
      )}
      <Button
        type="submit"
        variant="outline"
        className="h-11 w-full rounded-xl"
        disabled={loading}
      >
        {loading ? (
          <>
            <CircleNotch className="h-4 w-4 animate-spin" /> Looking up…
          </>
        ) : (
          <>
            <MagnifyingGlass className="h-4 w-4" /> Track my request
          </>
        )}
      </Button>
    </form>
  );
}
