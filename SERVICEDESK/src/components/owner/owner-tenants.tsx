"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  Buildings,
  Check,
  Copy,
  GlobeHemisphereWest,
  CircleNotch,
  Plus,
  MagnifyingGlass,
  SlidersHorizontal,
  Users,
  X,
} from "@phosphor-icons/react/ssr";
import {
  PLANS,
  PLAN_KEYS,
  formatNaira,
  slugify,
  validateSlug,
  type PlanKey,
} from "@/lib/platform-engine";
import type { PlatformTenantView } from "@/lib/services/platform";
import { cn } from "@/lib/utils";
import {
  OwnerCard,
  OwnerPageHeader,
  PLAN_ACCENTS,
  PlanBadge,
  StatusPill,
  formatDate,
} from "@/components/owner/owner-ui";

const STATUS_FILTERS = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "trialing", label: "Trialing" },
  { key: "blocked", label: "Blocked" },
] as const;

type ProvisionForm = {
  name: string;
  slug: string;
  plan: PlanKey;
  seats: string;
  expiresAt: string;
  ownerName: string;
  ownerEmail: string;
  ownerPassword: string;
};

const EMPTY_FORM: ProvisionForm = {
  name: "",
  slug: "",
  plan: "pro",
  seats: "",
  expiresAt: "",
  ownerName: "",
  ownerEmail: "",
  ownerPassword: "",
};

export function OwnerTenants({
  tenants,
  rootDomain,
  initialOpen = false,
  protocol = "https",
}: {
  tenants: PlatformTenantView[];
  rootDomain: string;
  initialOpen?: boolean;
  protocol?: string;
}) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [planFilter, setPlanFilter] = useState<string>("all");
  const [modalOpen, setModalOpen] = useState(initialOpen);
  const [form, setForm] = useState<ProvisionForm>(EMPTY_FORM);
  const [slugTouched, setSlugTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (initialOpen) setModalOpen(true);
  }, [initialOpen]);

  const counts = useMemo(
    () => ({
      all: tenants.length,
      active: tenants.filter((t) => t.license.effectiveStatus === "active")
        .length,
      trialing: tenants.filter((t) => t.license.effectiveStatus === "trialing")
        .length,
      blocked: tenants.filter((t) => t.license.blocked).length,
    }),
    [tenants],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tenants.filter((t) => {
      if (q) {
        const hay =
          `${t.name} ${t.slug} ${t.domain ?? ""} ${t.license.licenseKey} ${t.license.planName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (statusFilter === "blocked") {
        if (!t.license.blocked) return false;
      } else if (statusFilter === "active" || statusFilter === "trialing") {
        if (t.license.effectiveStatus !== statusFilter) return false;
      }
      if (planFilter !== "all" && t.plan !== planFilter) return false;
      return true;
    });
  }, [tenants, search, statusFilter, planFilter]);

  function openModal() {
    setForm(EMPTY_FORM);
    setSlugTouched(false);
    setFormError("");
    setModalOpen(true);
  }

  function closeModal() {
    if (submitting) return;
    setModalOpen(false);
  }

  function updateName(value: string) {
    setForm((f) => ({
      ...f,
      name: value,
      slug: slugTouched ? f.slug : slugify(value),
    }));
  }

  async function submitProvision(e: React.FormEvent) {
    e.preventDefault();
    setFormError("");
    const slugCheck = validateSlug(form.slug);
    if (!slugCheck.ok) {
      setFormError(slugCheck.error);
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/platform/tenants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name,
          slug: form.slug,
          plan: form.plan,
          seats: form.seats === "" ? null : Number(form.seats),
          expiresAt: form.expiresAt
            ? new Date(form.expiresAt).toISOString()
            : null,
          ownerName: form.ownerName,
          ownerEmail: form.ownerEmail,
          ownerPassword: form.ownerPassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(data.error ?? "Could not provision workspace");
        setSubmitting(false);
        return;
      }
      const id = data?.tenant?.id;
      setSubmitting(false);
      setModalOpen(false);
      setForm(EMPTY_FORM);
      if (id) router.push(`/owner/tenants/${id}?created=1`);
      router.refresh();
    } catch {
      setFormError("Network error - try again");
      setSubmitting(false);
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setTimeout(() => setCopied((c) => (c === text ? null : c)), 1600);
    } catch {
      /* clipboard unavailable */
    }
  }

  const selectedPlan = PLANS[form.plan];

  return (
    <div>
      <OwnerPageHeader
        eyebrow="Workspace directory"
        title="Workspaces"
        description="Every tenant on the platform, with its subdomain, plan and live license state. Provision a new workspace or drill into one to manage its license."
        actions={
          <button
            type="button"
            onClick={openModal}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-strong"
          >
            <Plus className="h-4 w-4" /> Provision workspace
          </button>
        }
      />

      {/* Filters */}
      <div className="mb-5 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap gap-1.5 rounded-xl border border-border bg-muted/60 p-1">
          {STATUS_FILTERS.map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={() => setStatusFilter(s.key)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition",
                statusFilter === s.key
                  ? "bg-muted/60 text-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-primary",
              )}
            >
              {s.label}
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[10px] tabular-nums",
                  statusFilter === s.key
                    ? "bg-muted/60 text-foreground"
                    : "bg-muted/60 text-muted-foreground",
                )}
              >
                {counts[s.key]}
              </span>
            </button>
          ))}
        </div>
        <div className="flex flex-1 flex-wrap items-center gap-2.5 xl:justify-end">
          <div className="relative min-w-[220px] flex-1 xl:max-w-xs">
            <MagnifyingGlass className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, subdomain, key…"
              className="h-10 w-full rounded-xl border border-border bg-muted/60 pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground/70 outline-none transition focus:border-ring focus:ring-2 focus:ring-ring/30"
            />
          </div>
          <div className="relative">
            <SlidersHorizontal className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <select
              value={planFilter}
              onChange={(e) => setPlanFilter(e.target.value)}
              className="h-10 appearance-none rounded-xl border border-border bg-card pl-9 pr-8 text-sm text-foreground outline-none transition focus:border-ring"
            >
              <option value="all">All plans</option>
              {PLAN_KEYS.map((k) => (
                <option key={k} value={k}>
                  {PLANS[k].name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Table / list */}
      <OwnerCard className="overflow-hidden">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-muted/60 text-muted-foreground">
              <Buildings className="h-5 w-5" />
            </span>
            <div>
              <p className="text-sm font-medium text-foreground">
                {tenants.length === 0
                  ? "No workspaces yet"
                  : "No workspaces match those filters"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {tenants.length === 0
                  ? "Provision your first customer workspace to get started."
                  : "Try clearing the search or switching plan/status filters."}
              </p>
            </div>
          </div>
        ) : (
          <>
            {/* Desktop head */}
            <div className="hidden grid-cols-[minmax(220px,1.6fr)_minmax(170px,1.2fr)_120px_130px_140px_90px] items-center gap-4 border-b border-border px-5 py-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground lg:grid">
              <span>Workspace</span>
              <span>Subdomain</span>
              <span>Plan</span>
              <span>License</span>
              <span>Seats</span>
              <span className="text-right">Created</span>
            </div>
            <div className="divide-y divide-divider">
              {filtered.map((t) => {
                const host = t.subdomain ?? t.slug;
                const url = `${protocol}://${host}`;
                const pct = Math.min(
                  100,
                  Math.round(
                    (t.staffCount / Math.max(1, t.license.effectiveSeats)) *
                      100,
                  ),
                );
                return (
                  <div
                    key={t.id}
                    className="group relative grid grid-cols-1 gap-3 px-5 py-4 transition hover:bg-accent lg:grid-cols-[minmax(220px,1.6fr)_minmax(170px,1.2fr)_120px_130px_140px_90px] lg:items-center lg:gap-4"
                  >
                    <Link
                      href={`/owner/tenants/${t.id}`}
                      className="absolute inset-0 z-0"
                      aria-label={`Open ${t.name}`}
                    />
                    <div className="relative z-10 flex min-w-0 items-center gap-3 pointer-events-none">
                      <span
                        className={cn(
                          "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-semibold",
                          t.license.blocked
                            ? "bg-status-breached-soft text-status-breached"
                            : "bg-muted/60 text-foreground",
                        )}
                      >
                        {t.name.slice(0, 2).toUpperCase()}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground hover:text-primary">
                          {t.name}
                        </p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {t.staffCount} staff · {t.ticketCount} tickets
                        </p>
                      </div>
                    </div>
                    <div className="relative z-10 min-w-0 pointer-events-auto">
                      <button
                        type="button"
                        onClick={() => copy(url)}
                        title="Copy workspace URL"
                        className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-muted/60 px-2.5 py-1 font-mono text-[11px] text-foreground transition hover:border-primary/40 hover:bg-accent"
                      >
                        <GlobeHemisphereWest className="h-3 w-3 shrink-0 opacity-70" />
                        <span className="truncate">{host}</span>
                        {copied === url ? (
                          <Check className="h-3 w-3 shrink-0 text-status-resolved" />
                        ) : (
                          <Copy className="h-3 w-3 shrink-0 opacity-50" />
                        )}
                      </button>
                    </div>
                    <div className="relative z-10 flex items-center gap-2 pointer-events-none">
                      <PlanBadge plan={t.plan} name={t.license.planName} />
                    </div>
                    <div className="relative z-10 flex items-center gap-2 pointer-events-none">
                      <StatusPill
                        status={t.license.effectiveStatus}
                        label={t.license.statusLabel}
                      />
                    </div>
                    <div className="relative z-10 pointer-events-none">
                      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Users className="h-3 w-3" /> {t.staffCount}/
                          {t.license.effectiveSeats}
                        </span>
                        <span className="tabular-nums text-muted-foreground">
                          {pct}%
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted/60">
                        <div
                          className={cn(
                            "h-full rounded-full",
                            pct >= 100
                              ? "bg-status-breached"
                              : "bg-muted-foreground/70",
                          )}
                          style={{ width: `${Math.max(pct, 2)}%` }}
                        />
                      </div>
                    </div>
                    <div className="relative z-10 hidden text-right text-[11px] text-muted-foreground lg:block pointer-events-none">
                      {formatDate(t.createdAt)}
                    </div>
                    <ArrowUpRight className="absolute right-5 top-5 hidden h-4 w-4 text-muted-foreground/70 transition hover:text-primary lg:block" />
                  </div>
                );
              })}
            </div>
          </>
        )}
      </OwnerCard>

      {filtered.length > 0 && (
        <p className="mt-3 px-1 text-[11px] text-muted-foreground">
          Showing {filtered.length} of {tenants.length} workspaces · root domain
          {""}
          <code className="font-mono text-muted-foreground">{rootDomain}</code>
        </p>
      )}

      {/* Provision modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 sm:items-center sm:p-6">
          <div
            className="fixed inset-0 bg-[hsl(263_69%_14%/0.55)] backdrop-blur-sm"
            onClick={closeModal}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="provision-title"
            className="relative my-auto w-full max-w-2xl overflow-hidden rounded-xl border border-border bg-card"
          >
            <div className="border-b border-border px-6 py-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2
                    id="provision-title"
                    className="font-display text-[1.35rem] font-normal tracking-[-0.01em] text-foreground"
                  >
                    Provision a customer workspace
                  </h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Creates the subdomain, owner login, RBAC roles, default SLA
                    and an initial license - all in one step.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeModal}
                  aria-label="Close"
                  className="rounded-lg p-2 text-muted-foreground transition hover:bg-accent hover:text-primary"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <form
              onSubmit={submitProvision}
              className="max-h-[calc(100vh-11rem)] space-y-6 overflow-y-auto px-6 py-6"
            >
              {/* Workspace */}
              <section className="space-y-4">
                <h3 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                  01 · Workspace
                </h3>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="ws-name"
                      className="text-xs font-medium text-foreground"
                    >
                      Workspace name
                    </label>
                    <input
                      id="ws-name"
                      required
                      value={form.name}
                      onChange={(e) => updateName(e.target.value)}
                      placeholder="Acme Support"
                      className="h-11 w-full rounded-xl border border-border bg-muted/60 px-3.5 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none transition focus:border-ring focus:ring-2 focus:ring-ring/30"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="ws-slug"
                      className="text-xs font-medium text-foreground"
                    >
                      Subdomain
                    </label>
                    <div className="flex h-11 items-center overflow-hidden rounded-xl border border-border bg-muted/60 transition focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30">
                      <input
                        id="ws-slug"
                        required
                        value={form.slug}
                        onChange={(e) => {
                          setSlugTouched(true);
                          setForm((f) => ({
                            ...f,
                            slug: e.target.value
                              .toLowerCase()
                              .replace(/\s+/g, "-"),
                          }));
                        }}
                        placeholder="acme"
                        className="h-full min-w-0 flex-1 bg-transparent px-3.5 font-mono text-sm text-foreground placeholder:text-muted-foreground/60 outline-none"
                      />
                      <span className="flex h-full shrink-0 items-center border-l border-border bg-muted/60 px-3 font-mono text-xs text-muted-foreground">
                        .{rootDomain}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Lowercase letters, numbers and hyphens. 3-40 characters.
                    </p>
                  </div>
                </div>
              </section>

              {/* Plan */}
              <section className="space-y-3">
                <h3 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                  02 · Plan &amp; license
                </h3>
                <div className="grid gap-2.5 sm:grid-cols-4">
                  {PLAN_KEYS.map((key) => {
                    const p = PLANS[key];
                    const active = form.plan === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setForm((f) => ({ ...f, plan: key }))}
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
                        <div className="relative">
                          <p className="text-sm font-semibold text-foreground">
                            {p.name}
                          </p>
                          <p className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
                            {p.priceNgnMonthly === 0
                              ? "Free trial"
                              : `${formatNaira(p.priceNgnMonthly)}/mo`}
                          </p>
                          <p className="mt-2 text-[11px] text-muted-foreground">
                            {p.seats} seats
                            {p.trialDays ? ` · ${p.trialDays}-day trial` : ""}
                          </p>
                        </div>
                        {active && (
                          <span className="absolute right-2 top-2 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
                            <Check className="h-2.5 w-2.5" weight="bold" />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                <div className="rounded-xl border border-border bg-muted/60 px-3.5 py-2.5 text-[11px] leading-relaxed text-muted-foreground">
                  <span className="font-medium text-foreground">
                    {selectedPlan.name}:
                  </span>{" "}
                  {selectedPlan.tagline}
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="ws-seats"
                      className="text-xs font-medium text-foreground"
                    >
                      Seat override{" "}
                      <span className="font-normal text-muted-foreground">
                        (optional)
                      </span>
                    </label>
                    <input
                      id="ws-seats"
                      type="number"
                      min={1}
                      max={100000}
                      value={form.seats}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, seats: e.target.value }))
                      }
                      placeholder={`Plan default · ${selectedPlan.seats} seats`}
                      className="h-11 w-full rounded-xl border border-border bg-muted/60 px-3.5 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none transition focus:border-ring focus:ring-2 focus:ring-ring/30"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="ws-expiry"
                      className="text-xs font-medium text-foreground"
                    >
                      License expiry{" "}
                      <span className="font-normal text-muted-foreground">
                        (optional)
                      </span>
                    </label>
                    <input
                      id="ws-expiry"
                      type="datetime-local"
                      value={form.expiresAt}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, expiresAt: e.target.value }))
                      }
                      className="h-11 w-full rounded-xl border border-border bg-muted/60 px-3.5 text-sm text-foreground outline-none transition focus:border-ring focus:ring-2 focus:ring-ring/30 [color-scheme:dark]"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      {selectedPlan.trialDays && !form.expiresAt
                        ? `Defaults to a ${selectedPlan.trialDays}-day trial window.`
                        : "Leave empty for no expiry."}
                    </p>
                  </div>
                </div>
              </section>

              {/* First owner */}
              <section className="space-y-4">
                <h3 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                  03 · First workspace owner
                </h3>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="ws-owner-name"
                      className="text-xs font-medium text-foreground"
                    >
                      Full name
                    </label>
                    <input
                      id="ws-owner-name"
                      required
                      value={form.ownerName}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, ownerName: e.target.value }))
                      }
                      placeholder="Adaeze Okafor"
                      className="h-11 w-full rounded-xl border border-border bg-muted/60 px-3.5 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none transition focus:border-ring focus:ring-2 focus:ring-ring/30"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="ws-owner-email"
                      className="text-xs font-medium text-foreground"
                    >
                      Owner email
                    </label>
                    <input
                      id="ws-owner-email"
                      type="email"
                      required
                      value={form.ownerEmail}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, ownerEmail: e.target.value }))
                      }
                      placeholder="owner@acme.ng"
                      className="h-11 w-full rounded-xl border border-border bg-muted/60 px-3.5 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none transition focus:border-ring focus:ring-2 focus:ring-ring/30"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="ws-owner-password"
                    className="text-xs font-medium text-foreground"
                  >
                    Temporary password
                  </label>
                  <input
                    id="ws-owner-password"
                    type="password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={form.ownerPassword}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, ownerPassword: e.target.value }))
                    }
                    placeholder="At least 8 characters"
                    className="h-11 w-full rounded-xl border border-border bg-muted/60 px-3.5 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none transition focus:border-ring focus:ring-2 focus:ring-ring/30"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Share this with the customer; they can change it after first
                    sign-in.
                  </p>
                </div>
              </section>

              {formError && (
                <div
                  role="alert"
                  className="rounded-xl border border-status-breached/25 bg-status-breached-soft px-3.5 py-3 text-sm text-status-breached"
                >
                  {formError}
                </div>
              )}

              <div className="flex flex-col-reverse gap-2.5 border-t border-border pt-5 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={submitting}
                  className="inline-flex h-11 items-center justify-center rounded-xl border border-border bg-muted/60 px-5 text-sm font-medium text-foreground transition hover:bg-accent disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-strong disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {submitting ? (
                    <CircleNotch className="h-4 w-4 animate-spin" />
                  ) : null}
                  {submitting ? "Provisioning…" : "Provision workspace"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
