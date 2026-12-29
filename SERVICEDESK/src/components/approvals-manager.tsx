"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import { cn, formatRelative } from "@/lib/utils";
import {
  Check,
  Clipboard,
  CircleNotch,
  X,
} from "@phosphor-icons/react/ssr";
import { PageHeader } from "@/components/page-header";

export type ApprovalRow = {
  id: string;
  ticketId: string | null;
  ticketNumber: number | null;
  ticketSubject: string | null;
  title: string;
  reason: string | null;
  amount: number | null;
  status: string;
  requestedBy: { id: string; name: string } | null;
  requestedAt: string;
  expiresAt: string | null;
  decidedBy: { id: string; name: string } | null;
  decidedAt: string | null;
  decisionNote: string | null;
};

const STATUS_STYLE: Record<string, string> = {
  pending: "bg-warning/15 text-warning",
  approved: "bg-success/15 text-success",
  rejected: "bg-destructive/10 text-destructive",
  expired: "bg-muted text-muted-foreground",
  cancelled: "bg-muted text-muted-foreground",
};

const TABS = [
  { id: "pending", label: "Pending" },
  { id: "decided", label: "Decided" },
  { id: "all", label: "All" },
] as const;

function formatAmount(amount: number | null): string | null {
  if (amount === null) return null;
  return `₦${amount.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function ApprovalsManager({
  approvals,
  canDecide,
  currentUserId,
}: {
  approvals: ApprovalRow[];
  canDecide: boolean;
  currentUserId: string;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("pending");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [deciding, setDeciding] = useState<{
    id: string;
    decision: "approved" | "rejected";
  } | null>(null);
  const [note, setNote] = useState("");

  const visible = approvals.filter((a) =>
    tab === "pending"
      ? a.status === "pending"
      : tab === "decided"
        ? a.status !== "pending"
        : true,
  );

  async function decide(id: string) {
    if (!deciding) return;
    setBusy(`decide-${id}`);
    setError("");
    try {
      await api(`/api/approvals/${id}/decide`, {
        method: "POST",
        body: { decision: deciding.decision, note: note || undefined },
      });
      setNotice(
        deciding.decision === "approved"
          ? "Approval request approved."
          : "Approval request rejected.",
      );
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
      setNotice("Approval request cancelled.");
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Could not cancel the request");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Approvals"
        subtitle="Approval requests raised on tickets. Raise new requests from the ticket page; decisions here are audited."
        icon={<Clipboard className="h-5 w-5" />}
      />

      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {notice && (
        <p className="rounded-md bg-success/10 px-3 py-2 text-sm text-success">
          {notice}
        </p>
      )}
      {!canDecide && (
        <p className="rounded-md bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          You can view approval requests. Deciding them needs a role with{""}
          <code className="rounded bg-muted px-1">approval.decide</code>.
        </p>
      )}

      <div className="flex gap-1 rounded-lg border bg-muted/40 p-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={cn(
              "flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
              tab === t.id
                ? "bg-card"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
            {t.id === "pending" &&
              approvals.some((a) => a.status === "pending") && (
                <span className="ml-1.5 rounded-full bg-warning/20 px-1.5 py-0.5 text-[10px] font-semibold text-warning">
                  {approvals.filter((a) => a.status === "pending").length}
                </span>
              )}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            No {tab === "all" ? "" : tab} approval requests. Raise one from a
            ticket page.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {visible.map((a) => {
            const amount = formatAmount(a.amount);
            const isDeciding = deciding?.id === a.id;
            return (
              <Card key={a.id}>
                <CardContent className="space-y-2 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 font-medium">
                        {a.title}
                        <Badge
                          className={cn(
                            "border-0",
                            STATUS_STYLE[a.status] ?? "bg-muted",
                          )}
                        >
                          {a.status}
                        </Badge>
                        {amount && (
                          <Badge variant="outline" className="font-mono">
                            {amount}
                          </Badge>
                        )}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {a.ticketId && a.ticketNumber !== null ? (
                          <Link
                            href={`/dashboard/tickets/${a.ticketId}`}
                            className="text-primary underline-offset-4 hover:underline"
                          >
                            Ticket #{a.ticketNumber}
                          </Link>
                        ) : (
                          "No linked ticket"
                        )}
                        {a.ticketSubject ? ` · ${a.ticketSubject}` : ""}
                      </p>
                      {a.reason && (
                        <p className="mt-1 text-sm text-muted-foreground">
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
                      {a.decidedAt && (
                        <p
                          suppressHydrationWarning
                          className="mt-1 text-xs text-muted-foreground"
                        >
                          {a.status === "approved"
                            ? "Approved"
                            : a.status === "rejected"
                              ? "Rejected"
                              : "Closed"}{" "}
                          by{""}
                          {a.decidedBy?.name ?? "former member"}{" "}
                          {formatRelative(a.decidedAt)}
                          {a.decisionNote ? ` ·"${a.decisionNote}"` : ""}
                        </p>
                      )}
                    </div>

                    {a.status === "pending" && (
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
                          <div className="flex w-72 flex-col gap-2">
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
                                Cancel
                              </Button>
                              <Button
                                size="sm"
                                variant="brand"
                                disabled={busy === `decide-${a.id}`}
                                onClick={() => decide(a.id)}
                              >
                                {busy === `decide-${a.id}` ? (
                                  <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                                ) : deciding.decision === "approved" ? (
                                  <Check className="h-3.5 w-3.5" />
                                ) : (
                                  <X className="h-3.5 w-3.5" />
                                )}
                                Confirm {deciding.decision}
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
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
