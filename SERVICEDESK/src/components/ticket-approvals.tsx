"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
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
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import { cn, formatRelative } from "@/lib/utils";
import {
  Check,
  Clipboard,
  CircleNotch,
  Plus,
  X,
} from "@phosphor-icons/react/ssr";
import type { ApprovalRow } from "@/components/approvals-manager";

const STATUS_STYLE: Record<string, string> = {
  pending: "bg-warning/15 text-warning",
  approved: "bg-success/15 text-success",
  rejected: "bg-destructive/10 text-destructive",
  expired: "bg-muted text-muted-foreground",
  cancelled: "bg-muted text-muted-foreground",
};

export function TicketApprovals({
  ticketId,
  ticketNumber,
  approvals,
  canRequest,
  canDecide,
  currentUserId,
}: {
  ticketId: string;
  ticketNumber: number;
  approvals: ApprovalRow[];
  canRequest: boolean;
  canDecide: boolean;
  currentUserId: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    title: "",
    reason: "",
    amount: "",
    expiresAt: "",
  });
  const [deciding, setDeciding] = useState<{
    id: string;
    decision: "approved" | "rejected";
  } | null>(null);
  const [note, setNote] = useState("");

  const pending = approvals.filter((a) => a.status === "pending");
  const recent = approvals.filter((a) => a.status !== "pending").slice(0, 5);

  async function request(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy("create");
    try {
      await api("/api/approvals", {
        method: "POST",
        body: {
          ticketId,
          title: form.title,
          reason: form.reason || undefined,
          amount: form.amount === "" ? undefined : Number(form.amount),
          expiresAt: form.expiresAt
            ? new Date(form.expiresAt).toISOString()
            : undefined,
        },
      });
      setForm({ title: "", reason: "", amount: "", expiresAt: "" });
      setShowForm(false);
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Could not raise the approval request");
    } finally {
      setBusy("");
    }
  }

  async function decide(id: string) {
    if (!deciding) return;
    setBusy(`decide-${id}`);
    setError("");
    try {
      await api(`/api/approvals/${id}/decide`, {
        method: "POST",
        body: { decision: deciding.decision, note: note || undefined },
      });
      setDeciding(null);
      setNote("");
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Could not record the decision");
    } finally {
      setBusy("");
    }
  }

  async function cancel(a: ApprovalRow) {
    if (
      typeof window !== "undefined" &&
      !window.confirm(`Cancel approval request"${a.title}"?`)
    )
      return;
    setBusy(`cancel-${a.id}`);
    setError("");
    try {
      await api(`/api/approvals/${a.id}`, { method: "DELETE" });
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Could not cancel the request");
    } finally {
      setBusy("");
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Clipboard className="h-4 w-4" /> Approvals
          {pending.length > 0 && (
            <Badge className="bg-warning/15 text-warning">
              {pending.length} pending
            </Badge>
          )}
        </CardTitle>
        <CardDescription>
          Requests that need a manager sign-off before the work proceeds.
          Decisions are audited on the ticket.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && (
          <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        )}

        {canRequest && !showForm && (
          <Button size="sm" variant="outline" onClick={() => setShowForm(true)}>
            <Plus className="h-3.5 w-3.5" /> Request approval
          </Button>
        )}

        {canRequest && showForm && (
          <form
            onSubmit={request}
            className="space-y-3 rounded-lg border bg-muted/40 p-3"
          >
            <div className="space-y-1.5">
              <Label htmlFor="ap-title">Title</Label>
              <Input
                id="ap-title"
                required
                minLength={2}
                maxLength={200}
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder='e.g."Refund over ₦50,000"'
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ap-reason">Reason (optional)</Label>
              <textarea
                id="ap-reason"
                value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
                rows={2}
                maxLength={2000}
                placeholder="Why is this approval needed?"
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="ap-amount">Amount (optional)</Label>
                <Input
                  id="ap-amount"
                  type="number"
                  min={0}
                  step="0.01"
                  value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  placeholder="0.00"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ap-expiry">Expires at (optional)</Label>
                <Input
                  id="ap-expiry"
                  type="datetime-local"
                  value={form.expiresAt}
                  onChange={(e) =>
                    setForm({ ...form, expiresAt: e.target.value })
                  }
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setShowForm(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                variant="brand"
                disabled={busy === "create"}
              >
                {busy === "create" ? (
                  <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Clipboard className="h-3.5 w-3.5" />
                )}
                Raise request
              </Button>
            </div>
          </form>
        )}

        {approvals.length === 0 && !showForm && (
          <p className="text-sm text-muted-foreground">
            No approval requests on this ticket.
          </p>
        )}

        {pending.map((a) => {
          const isDeciding = deciding?.id === a.id;
          return (
            <div key={a.id} className="space-y-2 rounded-lg border p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {a.title}
                    <Badge
                      className={cn(
                        "border-0",
                        STATUS_STYLE[a.status] ?? "bg-muted",
                      )}
                    >
                      {a.status}
                    </Badge>
                    {a.amount !== null && (
                      <Badge variant="outline" className="font-mono">
                        ₦
                        {a.amount.toLocaleString("en-NG", {
                          minimumFractionDigits: 2,
                        })}
                      </Badge>
                    )}
                  </p>
                  {a.reason && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {a.reason}
                    </p>
                  )}
                  <p
                    suppressHydrationWarning
                    className="mt-1 text-xs text-muted-foreground"
                  >
                    Requested by {a.requestedBy?.name ?? "former member"}{" "}
                    {formatRelative(a.requestedAt)}
                    {a.expiresAt
                      ? ` · expires ${new Date(a.expiresAt).toLocaleString()}`
                      : ""}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-2">
                  {canDecide && !isDeciding && (
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setDeciding({ id: a.id, decision: "approved" });
                          setNote("");
                        }}
                      >
                        <Check className="h-3.5 w-3.5" /> Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setDeciding({ id: a.id, decision: "rejected" });
                          setNote("");
                        }}
                      >
                        <X className="h-3.5 w-3.5" /> Reject
                      </Button>
                    </div>
                  )}
                  {canDecide && isDeciding && (
                    <div className="flex w-64 flex-col gap-2">
                      <input
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder={`Note (optional) - ${deciding.decision}`}
                        className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                        maxLength={1000}
                      />
                      <div className="flex justify-end gap-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setDeciding(null)}
                        >
                          Back
                        </Button>
                        <Button
                          size="sm"
                          variant="brand"
                          disabled={busy === `decide-${a.id}`}
                          onClick={() => decide(a.id)}
                        >
                          {busy === `decide-${a.id}` ? (
                            <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Check className="h-3.5 w-3.5" />
                          )}
                          Confirm
                        </Button>
                      </div>
                    </div>
                  )}
                  {a.requestedBy?.id === currentUserId && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy === `cancel-${a.id}`}
                      onClick={() => cancel(a)}
                    >
                      Cancel request
                    </Button>
                  )}
                </div>
              </div>
            </div>
          );
        })}

        {recent.length > 0 && (
          <div className="space-y-1.5 border-t pt-3">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Recent decisions
            </p>
            {recent.map((a) => (
              <p
                key={a.id}
                suppressHydrationWarning
                className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
              >
                <Badge
                  className={cn(
                    "border-0",
                    STATUS_STYLE[a.status] ?? "bg-muted",
                  )}
                >
                  {a.status}
                </Badge>
                <span className="font-medium text-foreground/80">
                  {a.title}
                </span>
                {a.decidedBy?.name ? `by ${a.decidedBy.name}` : ""}{" "}
                {formatRelative(a.decidedAt ?? a.requestedAt)}
                {a.decisionNote ? ` ·"${a.decisionNote}"` : ""}
              </p>
            ))}
          </div>
        )}

        <p className="text-[11px] text-muted-foreground">
          Ticket #{ticketNumber} · approvals are raised and decided from here or
          the{""}
          <a
            href="/dashboard/approvals"
            className="underline-offset-4 hover:underline"
          >
            Approvals
          </a>{" "}
          page.
        </p>
      </CardContent>
    </Card>
  );
}
