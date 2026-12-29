"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CheckCircle,
  CircleNotch,
  Envelope,
  Plus,
  ShieldCheck,
  UserPlus,
  UserMinus,
  X,
} from "@phosphor-icons/react/ssr";
import type { PlatformOwnerView } from "@/lib/services/platform";
import { cn } from "@/lib/utils";
import {
  OwnerCard,
  OwnerPageHeader,
  formatDateTime,
  timeAgo,
} from "@/components/owner/owner-ui";

export function OwnerOwners({
  owners: initialOwners,
  currentOwnerId,
}: {
  owners: PlatformOwnerView[];
  currentOwnerId: string;
}) {
  const router = useRouter();
  const [owners, setOwners] = useState(initialOwners);
  useEffect(() => setOwners(initialOwners), [initialOwners]);

  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    if (!success) return;
    const timer = setTimeout(() => setSuccess(""), 4000);
    return () => clearTimeout(timer);
  }, [success]);

  function openModal() {
    setName("");
    setEmail("");
    setPassword("");
    setError("");
    setModalOpen(true);
  }

  async function createOwner(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/platform/owners", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Could not create owner");
        setSubmitting(false);
        return;
      }
      setOwners((list) => [...list, data.owner]);
      setSubmitting(false);
      setModalOpen(false);
      setSuccess(`${data.owner.name} can now sign in to the console.`);
      router.refresh();
    } catch {
      setError("Network error - try again");
      setSubmitting(false);
    }
  }

  async function toggleActive(owner: PlatformOwnerView) {
    setError("");
    setSuccess("");
    setBusyId(owner.id);
    try {
      const res = await fetch(`/api/platform/owners/${owner.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !owner.isActive }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Could not update owner");
        setBusyId(null);
        return;
      }
      setOwners((list) =>
        list.map((o) => (o.id === owner.id ? data.owner : o)),
      );
      setSuccess(
        data.owner.isActive
          ? `${owner.name} reactivated.`
          : `${owner.name} deactivated - sessions stop working immediately.`,
      );
      router.refresh();
    } catch {
      setError("Network error - try again");
    } finally {
      setBusyId(null);
    }
  }

  const activeCount = owners.filter((o) => o.isActive).length;

  return (
    <div>
      <OwnerPageHeader
        eyebrow="Access control"
        title="Platform owners"
        description="Operators with keys to the console. Owners are completely separate from workspace users and can only sign in at /owner/login."
        actions={
          <button
            type="button"
            onClick={openModal}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-strong"
          >
            <Plus className="h-4 w-4" /> Add owner
          </button>
        }
      />

      {success && (
        <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-status-resolved/25 bg-status-resolved-soft px-4 py-3 text-sm text-status-resolved">
          <CheckCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="mb-5 rounded-xl border border-status-breached/25 bg-status-breached-soft px-4 py-3 text-sm text-status-breached"
        >
          {error}
        </div>
      )}

      <div className="mb-5 grid gap-4 sm:grid-cols-3">
        <OwnerCard className="p-5">
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Total owners
          </p>
          <p className="mt-2.5 font-display text-[2rem] font-normal leading-none tracking-[-0.02em] text-foreground tabular-nums">
            {owners.length}
          </p>
        </OwnerCard>
        <OwnerCard className="p-5">
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Active
          </p>
          <p className="mt-2.5 flex items-center gap-2 font-display text-[2rem] font-normal leading-none tracking-[-0.02em] text-status-resolved tabular-nums">
            <span className="h-2 w-2 rounded-full bg-status-resolved" />
            {activeCount}
          </p>
        </OwnerCard>
        <OwnerCard className="p-5">
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Session lifetime
          </p>
          <p className="mt-2.5 font-display text-[2rem] font-normal leading-none tracking-[-0.02em] text-foreground">
            12h
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            HMAC-signed, HttpOnly cookie
          </p>
        </OwnerCard>
      </div>

      <OwnerCard className="overflow-hidden">
        <div className="hidden grid-cols-[minmax(200px,1.6fr)_minmax(220px,1.6fr)_130px_160px_130px] gap-4 border-b border-border px-5 py-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground md:grid">
          <span>Owner</span>
          <span>Email</span>
          <span>Status</span>
          <span>Last sign-in</span>
          <span className="text-right">Action</span>
        </div>
        <div className="divide-y divide-divider">
          {owners.map((o) => {
            const isSelf = o.id === currentOwnerId;
            return (
              <div
                key={o.id}
                className="grid grid-cols-1 gap-3 px-5 py-4 md:grid-cols-[minmax(200px,1.6fr)_minmax(220px,1.6fr)_130px_160px_130px] md:items-center md:gap-4"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className={cn(
                      "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-semibold ring-1 ring-inset ring-border",
                      o.isActive
                        ? "bg-muted/60 text-foreground"
                        : "bg-muted/60 text-muted-foreground",
                    )}
                  >
                    {o.name.slice(0, 2).toUpperCase()}
                  </span>
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 truncate text-sm font-medium text-foreground">
                      {o.name}
                      {isSelf && (
                        <span className="rounded border border-border bg-muted/60 px-1.5 py-0.5 text-[10px] font-semibold text-foreground">
                          You
                        </span>
                      )}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Joined {formatDateTime(o.createdAt)}
                    </p>
                  </div>
                </div>
                <p className="flex min-w-0 items-center gap-1.5 truncate text-xs text-muted-foreground">
                  <Envelope className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" />
                  {o.email}
                </p>
                <div>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded border px-2.5 py-0.5 text-[11px] font-semibold",
                      o.isActive
                        ? "border-status-resolved/25 bg-status-resolved-soft text-status-resolved"
                        : "border-border bg-muted-foreground text-muted-foreground",
                    )}
                  >
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        o.isActive
                          ? "bg-status-resolved"
                          : "bg-muted-foreground",
                      )}
                    />
                    {o.isActive ? "Active" : "Deactivated"}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {o.lastLoginAt ? timeAgo(o.lastLoginAt) : "Never signed in"}
                </p>
                <div className="md:text-right">
                  <button
                    type="button"
                    disabled={busyId === o.id || (isSelf && o.isActive)}
                    onClick={() => toggleActive(o)}
                    title={
                      isSelf && o.isActive
                        ? "You cannot deactivate your own account"
                        : undefined
                    }
                    className={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-40",
                      o.isActive
                        ? "border-status-breached/25 bg-status-breached-soft text-status-breached hover:bg-status-breached-soft"
                        : "border-status-resolved/25 bg-status-resolved-soft text-status-resolved hover:bg-status-resolved-soft",
                    )}
                  >
                    {busyId === o.id ? (
                      <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                    ) : o.isActive ? (
                      <UserMinus className="h-3.5 w-3.5" />
                    ) : (
                      <ShieldCheck className="h-3.5 w-3.5" />
                    )}
                    {o.isActive ? "Deactivate" : "Reactivate"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </OwnerCard>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-4 sm:p-6">
          <div
            className="fixed inset-0 bg-[hsl(263_69%_14%/0.55)] backdrop-blur-sm"
            onClick={() => !submitting && setModalOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-owner-title"
            className="relative my-auto w-full max-w-md overflow-hidden rounded-xl border border-border bg-card"
          >
            <div className="border-b border-border px-6 py-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2
                    id="new-owner-title"
                    className="font-display text-[1.35rem] font-normal tracking-[-0.01em] text-foreground"
                  >
                    Add a platform owner
                  </h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    They get full operator access to every workspace.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  aria-label="Close"
                  className="rounded-lg p-2 text-muted-foreground transition hover:bg-accent hover:text-primary"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <form onSubmit={createOwner} className="space-y-4 px-6 py-6">
              <div className="space-y-1.5">
                <label
                  htmlFor="owner-new-name"
                  className="text-xs font-medium text-foreground"
                >
                  Full name
                </label>
                <input
                  id="owner-new-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Tunde Bakare"
                  className="h-11 w-full rounded-xl border border-border bg-muted/60 px-3.5 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none transition focus:border-ring focus:ring-2 focus:ring-ring/30"
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="owner-new-email"
                  className="text-xs font-medium text-foreground"
                >
                  Email
                </label>
                <input
                  id="owner-new-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="tunde@desknaija.com"
                  className="h-11 w-full rounded-xl border border-border bg-muted/60 px-3.5 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none transition focus:border-ring focus:ring-2 focus:ring-ring/30"
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="owner-new-password"
                  className="text-xs font-medium text-foreground"
                >
                  Password
                </label>
                <input
                  id="owner-new-password"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters"
                  className="h-11 w-full rounded-xl border border-border bg-muted/60 px-3.5 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none transition focus:border-ring focus:ring-2 focus:ring-ring/30"
                />
              </div>
              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-status-breached/25 bg-status-breached-soft px-3.5 py-3 text-sm text-status-breached"
                >
                  {error}
                </div>
              )}
              <div className="flex justify-end gap-2.5 border-t border-border pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  disabled={submitting}
                  className="h-11 rounded-xl border border-border bg-muted/60 px-4 text-sm font-medium text-foreground transition hover:bg-accent disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex h-11 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-strong disabled:opacity-60"
                >
                  {submitting ? (
                    <CircleNotch className="h-4 w-4 animate-spin" />
                  ) : (
                    <UserPlus className="h-4 w-4" />
                  )}
                  {submitting ? "Adding…" : "Add owner"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
