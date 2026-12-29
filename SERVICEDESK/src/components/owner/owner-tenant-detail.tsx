"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Pulse,
  Warning,
  ArrowLeft,
  Buildings,
  Calendar,
  Check,
  CheckCircle,
  Copy,
  CreditCard,
  ArrowSquareOut,
  GlobeHemisphereWest,
  Key,
  CircleNotch,
  Envelope,
  PauseCircle,
  PlayCircle,
  FloppyDisk,
  ShieldCheck,
  Users,
} from "@phosphor-icons/react/ssr";
import {
  LICENSE_STATUSES,
  LICENSE_STATUS_LABELS,
  PLANS,
  PLAN_KEYS,
  formatNaira,
  planFor,
  type LicenseStatus,
  type PlanKey,
} from "@/lib/platform-engine";
import type { PlatformTenantDetail } from "@/lib/services/platform";
import { cn } from "@/lib/utils";
import {
  FEATURE_LABELS,
  OwnerCard,
  PLAN_ACCENTS,
  PlanBadge,
  StatusPill,
  actionLabel,
  formatDate,
  formatDateTime,
  timeAgo,
  toLocalInputValue,
} from "@/components/owner/owner-ui";

export function OwnerTenantDetail({
  tenant: initialTenant,
  rootDomain,
  protocol = "https",
  justCreated = false,
}: {
  tenant: PlatformTenantDetail;
  rootDomain: string;
  protocol?: string;
  justCreated?: boolean;
}) {
  const router = useRouter();
  const [tenant, setTenant] = useState(initialTenant);
  useEffect(() => setTenant(initialTenant), [initialTenant]);

  const license = tenant.license;
  const [plan, setPlan] = useState<PlanKey>(license.plan);
  const [status, setStatus] = useState<LicenseStatus>(license.status);
  const [seats, setSeats] = useState<string>(
    license.seats ? String(license.seats) : "",
  );
  const [expiresAt, setExpiresAt] = useState<string>(
    toLocalInputValue(license.expiresAt),
  );
  const [notes, setNotes] = useState<string>(license.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [quickAction, setQuickAction] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(
    justCreated ? "Workspace provisioned successfully." : "",
  );
  const [copied, setCopied] = useState<string | null>(null);

  // Reset the editor whenever the saved license changes.
  useEffect(() => {
    const l = tenant.license;
    setPlan(l.plan);
    setStatus(l.status);
    setSeats(l.seats ? String(l.seats) : "");
    setExpiresAt(toLocalInputValue(l.expiresAt));
    setNotes(l.notes ?? "");
  }, [tenant.license]);

  useEffect(() => {
    if (!success) return;
    const timer = setTimeout(() => setSuccess(""), 4000);
    return () => clearTimeout(timer);
  }, [success]);

  const host = tenant.subdomain ?? tenant.slug;
  const workspaceUrl = `${protocol}://${host}`;
  const selectedPlan = useMemo(() => planFor(plan), [plan]);
  const seatPct = Math.min(
    100,
    Math.round((tenant.staffCount / Math.max(1, license.effectiveSeats)) * 100),
  );

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setTimeout(() => setCopied((c) => (c === text ? null : c)), 1600);
    } catch {
      /* ignore */
    }
  }

  async function patchLicense(
    payload: Record<string, unknown>,
    tag: string,
    successMessage: string,
  ) {
    setError("");
    setSuccess("");
    if (tag === "save") setSaving(true);
    else setQuickAction(tag);
    try {
      const res = await fetch(`/api/platform/tenants/${tenant.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Could not update license");
        return;
      }
      setTenant(data.tenant);
      setSuccess(successMessage);
      router.refresh();
    } catch {
      setError("Network error - try again");
    } finally {
      setSaving(false);
      setQuickAction(null);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    await patchLicense(
      {
        plan,
        status,
        seats: seats.trim() === "" ? null : Number(seats),
        expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
        notes: notes.trim() === "" ? null : notes.trim(),
      },
      "save",
      "License updated and tenant plan synced.",
    );
  }

  const dirty =
    plan !== license.plan ||
    status !== license.status ||
    seats !== (license.seats ? String(license.seats) : "") ||
    expiresAt !== toLocalInputValue(license.expiresAt) ||
    notes !== (license.notes ?? "");

  const enabledFeatures = selectedPlan.features.filter(
    (f) => FEATURE_LABELS[f],
  );

  return (
    <div>
      {/* Header */}
      <div className="mb-8">
        <Link
          href="/owner/tenants"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition hover:text-primary"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> All workspaces
        </Link>
        <div className="mt-4 flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex min-w-0 items-start gap-4">
            <span
              className={cn(
                "flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border text-lg font-semibold",
                license.blocked
                  ? "border-status-breached/25 bg-status-breached-soft text-status-breached"
                  : "border-brass/35 bg-card text-primary",
              )}
            >
              {tenant.name.slice(0, 2).toUpperCase()}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="font-display text-[2rem] font-normal tracking-[-0.015em] text-foreground sm:text-[2.35rem]">
                  {tenant.name}
                </h1>
                <PlanBadge plan={license.plan} name={license.planName} />
                <StatusPill
                  status={license.effectiveStatus}
                  label={license.statusLabel}
                />
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => copy(workspaceUrl)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/60 px-2.5 py-1 font-mono text-xs text-foreground transition hover:bg-accent"
                >
                  <GlobeHemisphereWest className="h-3.5 w-3.5 opacity-70" />
                  {host}
                  {copied === workspaceUrl ? (
                    <Check className="h-3.5 w-3.5 text-status-resolved" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 opacity-50" />
                  )}
                </button>
                <span className="text-xs text-muted-foreground">
                  Created {formatDateTime(tenant.createdAt)}
                </span>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2.5">
            {license.status !== "suspended" ? (
              <button
                type="button"
                disabled={quickAction !== null || saving}
                onClick={() =>
                  patchLicense(
                    { status: "suspended" },
                    "suspend",
                    "Workspace suspended - login, portal and widget are now blocked.",
                  )
                }
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-status-pending/25 bg-status-pending-soft px-4 text-sm font-medium text-status-pending transition hover:bg-status-pending-soft disabled:opacity-50"
              >
                {quickAction === "suspend" ? (
                  <CircleNotch className="h-4 w-4 animate-spin" />
                ) : (
                  <PauseCircle className="h-4 w-4" />
                )}
                Suspend access
              </button>
            ) : (
              <button
                type="button"
                disabled={quickAction !== null || saving}
                onClick={() =>
                  patchLicense(
                    { status: "active" },
                    "activate",
                    "Workspace reactivated - access restored.",
                  )
                }
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-status-resolved/25 bg-status-resolved-soft px-4 text-sm font-medium text-status-resolved transition hover:bg-status-resolved-soft disabled:opacity-50"
              >
                {quickAction === "activate" ? (
                  <CircleNotch className="h-4 w-4 animate-spin" />
                ) : (
                  <PlayCircle className="h-4 w-4" />
                )}
                Reactivate
              </button>
            )}
            {license.status !== "cancelled" && (
              <button
                type="button"
                disabled={quickAction !== null || saving}
                onClick={() =>
                  patchLicense(
                    { status: "cancelled" },
                    "cancel",
                    "License cancelled - workspace access is blocked.",
                  )
                }
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-status-breached/25 bg-status-breached-soft px-4 text-sm font-medium text-status-breached transition hover:bg-status-breached-soft disabled:opacity-50"
              >
                {quickAction === "cancel" ? (
                  <CircleNotch className="h-4 w-4 animate-spin" />
                ) : (
                  <Warning className="h-4 w-4" />
                )}
                Cancel license
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Alerts */}
      {success && (
        <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-status-resolved/25 bg-status-resolved-soft px-4 py-3 text-sm text-status-resolved">
          <CheckCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2.5 rounded-xl border border-status-breached/25 bg-status-breached-soft px-4 py-3 text-sm text-status-breached"
        >
          <Warning className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {license.blocked && !success && (
        <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-status-pending/25 bg-status-pending/[0.08] px-4 py-3 text-sm text-status-pending">
          <Warning className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            This workspace is currently{" "}
            <strong>{license.statusLabel.toLowerCase()}</strong>. Staff login,
            public portal resolution and the live-chat widget are blocked.
            Update the license below to restore access.
          </span>
        </div>
      )}

      {/* Snapshot tiles */}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <OwnerCard className="p-4">
          <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            <Users className="h-3.5 w-3.5 text-brass-text" /> Seats used
          </p>
          <p className="mt-2.5 font-display text-[2rem] font-normal leading-none tracking-[-0.02em] text-foreground tabular-nums">
            {tenant.staffCount}
            <span className="text-sm font-normal text-muted-foreground">
              {" "}
              / {license.effectiveSeats}
            </span>
          </p>
          <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-muted/60">
            <div
              className={cn(
                "h-full rounded-full",
                seatPct >= 100
                  ? "bg-status-breached"
                  : "bg-muted-foreground/70",
              )}
              style={{ width: `${Math.max(seatPct, 2)}%` }}
            />
          </div>
        </OwnerCard>
        <OwnerCard className="p-4">
          <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            <CreditCard className="h-3.5 w-3.5 text-brass-text" /> Plan value
          </p>
          <p className="mt-2.5 font-display text-[1.8rem] font-normal leading-none tracking-[-0.02em] text-foreground tabular-nums">
            {formatNaira(planFor(license.plan).priceNgnMonthly)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            per month · {license.planName}
          </p>
        </OwnerCard>
        <OwnerCard className="p-4">
          <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            <Calendar className="h-3.5 w-3.5 text-brass-text" /> Expiry
          </p>
          <p className="mt-2.5 font-display text-[1.35rem] font-normal leading-tight tracking-[-0.01em] text-foreground">
            {license.expiresAt
              ? formatDateTime(license.expiresAt)
              : "No expiry"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {license.expiresAt
              ? license.blocked && license.effectiveStatus === "expired"
                ? "Expired"
                : timeAgo(license.expiresAt)
              : "Renews until cancelled"}
          </p>
        </OwnerCard>
        <OwnerCard className="p-4">
          <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            <Buildings className="h-3.5 w-3.5 text-brass-text" /> Lifetime
            tickets
          </p>
          <p className="mt-2.5 font-display text-[2rem] font-normal leading-none tracking-[-0.02em] text-foreground tabular-nums">
            {tenant.ticketCount}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {tenant.staff.length} staff records
          </p>
        </OwnerCard>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.25fr_0.75fr]">
        {/* License editor */}
        <OwnerCard className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-border px-5 py-4 sm:px-6">
            <div>
              <h2 className="flex items-center gap-2 font-display text-[1.15rem] font-normal tracking-[-0.01em] text-foreground">
                <ShieldCheck className="h-4 w-4 text-brass-text" /> License
                &amp; plan
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Plan changes instantly sync the workspace module flags. Expiry,
                suspension and cancellation gate access.
              </p>
            </div>
          </div>

          <form onSubmit={save} className="space-y-6 p-5 sm:p-6">
            <div>
              <p className="mb-2.5 text-xs font-medium text-foreground">Plan</p>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {PLAN_KEYS.map((key) => {
                  const p = PLANS[key];
                  const active = plan === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setPlan(key)}
                      className={cn(
                        "relative overflow-hidden rounded-xl border p-3.5 text-left transition",
                        active
                          ? cn(
                              "border-transparent bg-muted/60 ring-2",
                              PLAN_ACCENTS[key].ring,
                            )
                          : "border-border bg-muted/60 hover:border-primary/40 hover:bg-accent",
                      )}
                    >
                      <div className="relative flex items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-foreground">
                            {p.name}
                          </p>
                          <p className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
                            {p.priceNgnMonthly === 0
                              ? "Free trial"
                              : `${formatNaira(p.priceNgnMonthly)}/mo`}{" "}
                            · {p.seats} seats
                            {p.trialDays ? ` · ${p.trialDays}-day trial` : ""}
                          </p>
                        </div>
                        {active && (
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                            <Check className="h-3 w-3" weight="bold" />
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
              <div className="mt-3 rounded-xl border border-border bg-muted/60 p-3.5">
                <p className="text-xs text-foreground">
                  {selectedPlan.tagline}
                </p>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {enabledFeatures.map((f) => (
                    <span
                      key={f}
                      className="rounded-md border border-border bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium text-foreground"
                    >
                      {FEATURE_LABELS[f]}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="lic-status"
                  className="text-xs font-medium text-foreground"
                >
                  License status
                </label>
                <select
                  id="lic-status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as LicenseStatus)}
                  className="h-11 w-full rounded-xl border border-border bg-card px-3.5 text-sm text-foreground outline-none transition focus:border-ring"
                >
                  {LICENSE_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {LICENSE_STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="lic-seats"
                  className="text-xs font-medium text-foreground"
                >
                  Seats
                </label>
                <input
                  id="lic-seats"
                  type="number"
                  min={1}
                  max={100000}
                  value={seats}
                  onChange={(e) => setSeats(e.target.value)}
                  placeholder={`Default · ${planFor(plan).seats}`}
                  className="h-11 w-full rounded-xl border border-border bg-muted/60 px-3.5 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none transition focus:border-ring focus:ring-2 focus:ring-ring/30"
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="lic-expiry"
                  className="text-xs font-medium text-foreground"
                >
                  Expires at
                </label>
                <input
                  id="lic-expiry"
                  type="datetime-local"
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                  className="h-11 w-full rounded-xl border border-border bg-muted/60 px-3 text-sm text-foreground outline-none transition focus:border-ring [color-scheme:dark]"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="lic-notes"
                className="text-xs font-medium text-foreground"
              >
                Internal notes{" "}
                <span className="font-normal text-muted-foreground">
                  (never shown to the workspace)
                </span>
              </label>
              <textarea
                id="lic-notes"
                rows={3}
                maxLength={500}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Sales-assisted annual deal, invoice #1042, renewal reminder in June…"
                className="w-full resize-y rounded-xl border border-border bg-muted/60 px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none transition focus:border-ring focus:ring-2 focus:ring-ring/30"
              />
            </div>

            <div className="flex flex-col-reverse gap-3 border-t border-border pt-5 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-[11px] text-muted-foreground">
                {dirty
                  ? "You have unsaved license changes."
                  : `Last saved ${timeAgo(license.updatedAt)}`}
              </p>
              <div className="flex items-center gap-2.5">
                {dirty && (
                  <button
                    type="button"
                    onClick={() => {
                      setPlan(license.plan);
                      setStatus(license.status);
                      setSeats(license.seats ? String(license.seats) : "");
                      setExpiresAt(toLocalInputValue(license.expiresAt));
                      setNotes(license.notes ?? "");
                    }}
                    className="h-11 rounded-xl border border-border bg-muted/60 px-4 text-sm font-medium text-foreground transition hover:bg-accent"
                  >
                    Reset
                  </button>
                )}
                <button
                  type="submit"
                  disabled={saving || !dirty}
                  className="inline-flex h-11 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-strong disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {saving ? (
                    <CircleNotch className="h-4 w-4 animate-spin" />
                  ) : (
                    <FloppyDisk className="h-4 w-4" />
                  )}
                  {saving ? "Saving…" : "Save license"}
                </button>
              </div>
            </div>
          </form>
        </OwnerCard>

        {/* Right rail */}
        <div className="space-y-6">
          {/* Domain / license identity */}
          <OwnerCard className="overflow-hidden">
            <div className="border-b border-border px-5 py-4">
              <h2 className="flex items-center gap-2 font-display text-[1.15rem] font-normal tracking-[-0.01em] text-foreground">
                <GlobeHemisphereWest className="h-4 w-4 text-brass-text" /> Access &amp;
                identity
              </h2>
            </div>
            <div className="space-y-4 p-5">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Workspace URL
                </p>
                <div className="mt-1.5 flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/60 px-3 py-2.5">
                  <code className="truncate font-mono text-xs text-foreground">
                    {workspaceUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => copy(workspaceUrl)}
                    aria-label="Copy workspace URL"
                    className="rounded-lg p-1.5 text-muted-foreground transition hover:bg-accent hover:text-primary"
                  >
                    {copied === workspaceUrl ? (
                      <Check className="h-3.5 w-3.5 text-status-resolved" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
                {protocol === "http" && (
                  <p className="mt-1.5 text-[11px] text-muted-foreground">
                    Local root domain - append your dev-server port, e.g.{" "}
                    <code className="font-mono">:3001</code>, and add it to your
                    hosts file if needed.
                  </p>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-border bg-muted/60 px-3 py-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Slug
                  </p>
                  <code className="mt-1 block truncate font-mono text-xs text-foreground">
                    {tenant.slug}
                  </code>
                </div>
                <div className="rounded-xl border border-border bg-muted/60 px-3 py-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Root domain
                  </p>
                  <code className="mt-1 block truncate font-mono text-xs text-foreground">
                    {rootDomain}
                  </code>
                </div>
              </div>
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  License key
                </p>
                <div className="mt-1.5 flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/60 px-3 py-2.5">
                  <code className="inline-flex items-center gap-1.5 truncate font-mono text-xs text-foreground">
                    <Key className="h-3.5 w-3.5 text-status-pending" />
                    {license.licenseKey || "Legacy (unlicensed)"}
                  </code>
                  {license.licenseKey && (
                    <button
                      type="button"
                      onClick={() => copy(license.licenseKey)}
                      aria-label="Copy license key"
                      className="rounded-lg p-1.5 text-muted-foreground transition hover:bg-accent hover:text-primary"
                    >
                      {copied === license.licenseKey ? (
                        <Check className="h-3.5 w-3.5 text-status-resolved" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                </div>
              </div>
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>License issued {formatDateTime(license.createdAt)}</span>
                <a
                  href={`${workspaceUrl}/login`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-foreground hover:text-primary"
                >
                  Open login <ArrowSquareOut className="h-3 w-3" />
                </a>
              </div>
            </div>
          </OwnerCard>

          {/* Staff */}
          <OwnerCard className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h2 className="flex items-center gap-2 font-display text-[1.15rem] font-normal tracking-[-0.01em] text-foreground">
                <Users className="h-4 w-4 text-brass-text" /> Workspace staff
              </h2>
              <span className="rounded-full bg-muted/60 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                {tenant.staff.length}
              </span>
            </div>
            {tenant.staff.length === 0 ? (
              <p className="p-5 text-xs text-muted-foreground">
                No staff accounts yet.
              </p>
            ) : (
              <ul className="divide-y divide-divider">
                {tenant.staff.slice(0, 8).map((u) => (
                  <li key={u.id} className="flex items-center gap-3 px-5 py-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted/60 text-[10px] font-semibold text-foreground">
                      {u.name.slice(0, 2).toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-foreground">
                        {u.name}
                        {!u.isActive && (
                          <span className="ml-1.5 text-[10px] text-status-breached">
                            deactivated
                          </span>
                        )}
                      </p>
                      <p className="flex items-center gap-1 truncate text-[11px] text-muted-foreground">
                        <Envelope className="h-2.5 w-2.5" /> {u.email}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-md border border-border bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium capitalize text-muted-foreground">
                      {u.role}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {tenant.staff.length > 8 && (
              <p className="border-t border-border px-5 py-2.5 text-[11px] text-muted-foreground">
                + {tenant.staff.length - 8} more staff accounts
              </p>
            )}
          </OwnerCard>

          {/* Billing posture */}
          <OwnerCard className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h2 className="flex items-center gap-2 font-display text-[1.15rem] font-normal tracking-[-0.01em] text-foreground">
                <CreditCard className="h-4 w-4 text-brass-text" /> Billing &
                subscription
              </h2>
              {tenant.billing.subscription && (
                <span className="rounded-full bg-muted/60 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                  {tenant.billing.subscription.statusLabel}
                </span>
              )}
            </div>
            <div className="space-y-3 p-5">
              {tenant.billing.subscription ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-muted-foreground">Plan & cycle</span>
                    <span className="font-medium text-foreground">
                      {tenant.billing.subscription.planName} ·{" "}
                      {tenant.billing.subscription.billingCycle} ·{""}
                      {formatNaira(tenant.billing.subscription.priceNgn)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-muted-foreground">
                      Current period ends
                    </span>
                    <span className="font-medium text-foreground">
                      {formatDate(tenant.billing.subscription.currentPeriodEnd)}
                    </span>
                  </div>
                  {tenant.billing.subscription.pendingChange && (
                    <div className="rounded-xl border border-primary/25 bg-chart-2/[0.06] px-3 py-2 text-[11px] text-primary">
                      Scheduled:{" "}
                      {tenant.billing.subscription.pendingChange.planName} (
                      {tenant.billing.subscription.pendingChange.billingCycle})
                      at period end
                    </div>
                  )}
                  {tenant.billing.subscription.cancelAtPeriodEnd && (
                    <div className="rounded-xl border border-status-pending/25 bg-status-pending/[0.07] px-3 py-2 text-[11px] text-status-pending">
                      Cancels at period end (
                      {formatDate(tenant.billing.subscription.currentPeriodEnd)}
                      )
                    </div>
                  )}
                  {tenant.billing.dunning.active && (
                    <div className="rounded-xl border border-status-pending/25 bg-status-pending/[0.07] px-3 py-2 text-[11px] text-status-pending">
                      Past due - dunning retry {tenant.billing.dunning.attempts}
                      /{tenant.billing.dunning.maxAttempts}.
                      {tenant.billing.dunning.nextAttemptAt
                        ? ` Next attempt ${formatDateTime(tenant.billing.dunning.nextAttemptAt)}.`
                        : " Retries exhausted."}
                      {tenant.billing.dunning.graceEndsAt
                        ? ` Grace ends ${formatDateTime(tenant.billing.dunning.graceEndsAt)}.`
                        : ""}
                    </div>
                  )}
                </>
              ) : (
                <p className="text-xs text-muted-foreground">
                  No self-serve subscription - trial or owner-managed license.
                </p>
              )}
              <div className="grid grid-cols-3 gap-2 pt-1">
                <div className="rounded-xl border border-border bg-muted/60 px-2.5 py-2">
                  <p className="text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Lifetime paid
                  </p>
                  <p className="mt-1 text-xs font-semibold tabular-nums text-foreground">
                    {formatNaira(tenant.billing.lifetimePaidNgn)}
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-muted/60 px-2.5 py-2">
                  <p className="text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Outstanding
                  </p>
                  <p
                    className={cn(
                      "mt-1 text-xs font-semibold tabular-nums",
                      tenant.billing.outstandingNgn > 0
                        ? "text-status-pending"
                        : "text-foreground",
                    )}
                  >
                    {formatNaira(tenant.billing.outstandingNgn)}
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-muted/60 px-2.5 py-2">
                  <p className="text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Open invoices
                  </p>
                  <p className="mt-1 text-xs font-semibold tabular-nums text-foreground">
                    {tenant.billing.openInvoices}
                  </p>
                </div>
              </div>
              {tenant.billing.lastInvoice && (
                <p className="text-[11px] text-muted-foreground">
                  Last invoice{""}
                  <span className="font-mono text-foreground">
                    {tenant.billing.lastInvoice.number}
                  </span>{" "}
                  ·{""}
                  {tenant.billing.lastInvoice.status} ·{" "}
                  {formatNaira(tenant.billing.lastInvoice.total)} ·{""}
                  {formatDate(tenant.billing.lastInvoice.createdAt)}
                </p>
              )}
            </div>
          </OwnerCard>

          {/* Workspace audit */}
          <OwnerCard className="overflow-hidden">
            <div className="border-b border-border px-5 py-4">
              <h2 className="flex items-center gap-2 font-display text-[1.15rem] font-normal tracking-[-0.01em] text-foreground">
                <Pulse className="h-4 w-4 text-brass-text" /> Recent
                workspace audit
              </h2>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                Includes platform-owner changes visible to workspace admins
              </p>
            </div>
            {tenant.recentAudit.length === 0 ? (
              <p className="p-5 text-xs text-muted-foreground">
                No audit events recorded yet.
              </p>
            ) : (
              <ul className="divide-y divide-divider">
                {tenant.recentAudit.slice(0, 8).map((a) => (
                  <li key={a.id} className="px-5 py-3">
                    <p className="text-xs font-medium capitalize text-foreground">
                      {actionLabel(a.action)}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {a.actorName ?? "System"} · {timeAgo(a.createdAt)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </OwnerCard>
        </div>
      </div>

      <div className="mt-6 flex items-center gap-2 px-1 text-[11px] text-muted-foreground/70">
        Tenant ID{" "}
        <code className="font-mono text-muted-foreground">{tenant.id}</code>
      </div>
    </div>
  );
}
