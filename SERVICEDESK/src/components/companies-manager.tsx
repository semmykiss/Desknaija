"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import { cn, formatRelative } from "@/lib/utils";
import {
  Buildings,
  Plus,
  MagnifyingGlass,
  Pencil,
  CircleNotch,
  WarningCircle,
  Check,
  Globe,
  Envelope,
  Phone,
  MapPin,
  Ticket,
  Users,
  UserMinus,
  UserCheck,
} from "@phosphor-icons/react/ssr";

export type CompanyRow = {
  id: string;
  name: string;
  domain: string | null;
  industry: string | null;
  website: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  country: string | null;
  notes: string | null;
  isActive: boolean;
  contactCount: number;
  ticketCount: number;
  openTicketCount: number;
  createdAt: string;
};

const EMPTY = {
  name: "",
  domain: "",
  industry: "",
  website: "",
  email: "",
  phone: "",
  address: "",
  city: "",
  country: "",
  notes: "",
};

type FormState = typeof EMPTY;

function payloadOf(form: FormState) {
  const body: Record<string, unknown> = { name: form.name.trim() };
  for (const key of [
    "domain",
    "industry",
    "website",
    "phone",
    "address",
    "city",
    "country",
    "notes",
  ] as const) {
    body[key] = form[key].trim() || null;
  }
  body.email = form.email.trim() || null;
  return body;
}

export function CompaniesManager({
  rows,
  canManage,
}: {
  rows: CompanyRow[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [editing, setEditing] = useState<CompanyRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter((r) => showInactive || r.isActive)
      .filter(
        (r) =>
          !q ||
          [r.name, r.domain, r.industry, r.email, r.city, r.country].some((v) =>
            (v ?? "").toLowerCase().includes(q),
          ),
      );
  }, [rows, query, showInactive]);

  async function toggleActive(company: CompanyRow) {
    if (!canManage || busyId) return;
    setBusyId(company.id);
    setError("");
    try {
      await api(`/api/companies/${company.id}`, {
        method: "PATCH",
        body: { isActive: !company.isActive },
      });
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Could not update company");
    } finally {
      setBusyId("");
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative max-w-sm flex-1">
          <MagnifyingGlass className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search companies, domains or industries."
            aria-label="Search companies"
            className="h-10 rounded-xl border-border/70 bg-card pl-9"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={showInactive}
              onChange={(e) => setShowInactive(e.target.checked)}
            />
            Show inactive
          </label>
          {canManage && (
            <Button
              type="button"
              variant="brand"
              size="sm"
              className="h-9 gap-1.5 rounded-xl px-3 text-xs"
              onClick={() => setCreating(true)}
            >
              <Plus className="h-3.5 w-3.5" /> Add company
            </Button>
          )}
        </div>
      </div>

      {error && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-destructive/20 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive"
        >
          <WarningCircle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
        </p>
      )}

      {rows.length === 0 ? (
        <div className="surface-panel flex flex-col items-center gap-2 p-10 text-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            <Buildings className="h-5 w-5" />
          </span>
          <p className="text-sm font-semibold">No companies yet</p>
          <p className="max-w-sm text-xs text-muted-foreground">
            Add B2B accounts to group customer contacts, track their tickets and
            see open work per organisation.
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="surface-panel flex flex-col items-center gap-2 p-10 text-center">
          <MagnifyingGlass className="h-5 w-5 text-muted-foreground" />
          <p className="text-sm font-semibold">
            No companies match your filters
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((c) => (
            <article
              key={c.id}
              className={cn(
                "surface-panel flex flex-col gap-3 p-4",
                !c.isActive && "opacity-70",
              )}
            >
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Buildings className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h3 className="truncate text-sm font-semibold text-foreground">
                      {c.name}
                    </h3>
                    {!c.isActive && <Badge variant="secondary">Inactive</Badge>}
                  </div>
                  <p className="truncate text-xs text-muted-foreground">
                    {[c.industry, c.domain].filter(Boolean).join(" •") ||
                      "No industry or domain"}
                  </p>
                </div>
                {canManage && (
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => setEditing(c)}
                      className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      aria-label={`Edit ${c.name}`}
                      title="Edit company"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void toggleActive(c)}
                      disabled={busyId === c.id}
                      className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
                      aria-label={
                        c.isActive
                          ? `Deactivate ${c.name}`
                          : `Reactivate ${c.name}`
                      }
                      title={
                        c.isActive ? "Deactivate company" : "Reactivate company"
                      }
                    >
                      {busyId === c.id ? (
                        <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                      ) : c.isActive ? (
                        <UserMinus className="h-3.5 w-3.5" />
                      ) : (
                        <UserCheck className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg border border-border/70 bg-muted/25 px-2 py-1.5">
                  <p className="text-sm font-semibold tabular-nums">
                    {c.contactCount}
                  </p>
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                    Contacts
                  </p>
                </div>
                <div className="rounded-lg border border-border/70 bg-muted/25 px-2 py-1.5">
                  <p className="text-sm font-semibold tabular-nums">
                    {c.openTicketCount}
                  </p>
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                    Open tickets
                  </p>
                </div>
                <div className="rounded-lg border border-border/70 bg-muted/25 px-2 py-1.5">
                  <p className="text-sm font-semibold tabular-nums">
                    {c.ticketCount}
                  </p>
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                    Total tickets
                  </p>
                </div>
              </div>

              <div className="space-y-1 text-xs text-muted-foreground">
                {c.email && (
                  <p className="flex items-center gap-1.5 truncate">
                    <Envelope className="h-3 w-3 shrink-0" /> {c.email}
                  </p>
                )}
                {c.phone && (
                  <p className="flex items-center gap-1.5 truncate">
                    <Phone className="h-3 w-3 shrink-0" /> {c.phone}
                  </p>
                )}
                {c.website && (
                  <p className="flex items-center gap-1.5 truncate">
                    <Globe className="h-3 w-3 shrink-0" />{" "}
                    {c.website.replace(/^https?:\/\//, "")}
                  </p>
                )}
                {[c.city, c.country].filter(Boolean).length > 0 && (
                  <p className="flex items-center gap-1.5 truncate">
                    <MapPin className="h-3 w-3 shrink-0" />{" "}
                    {[c.city, c.country].filter(Boolean).join(",")}
                  </p>
                )}
                <p
                  suppressHydrationWarning
                  className="flex items-center gap-1.5 text-[11px] text-muted-foreground/80"
                >
                  <Ticket className="h-3 w-3 shrink-0" /> Added{" "}
                  {formatRelative(new Date(c.createdAt))}
                </p>
              </div>
              {c.notes && (
                <p
                  className="line-clamp-2 text-[11px] italic text-muted-foreground/85"
                  title={c.notes}
                >
                  {c.notes}
                </p>
              )}
            </article>
          ))}
        </div>
      )}

      {creating && (
        <CompanyDialog
          onClose={() => setCreating(false)}
          onSaved={() => router.refresh()}
        />
      )}
      {editing && (
        <CompanyDialog
          company={editing}
          onClose={() => setEditing(null)}
          onSaved={() => router.refresh()}
        />
      )}
    </div>
  );
}

function CompanyDialog({
  company,
  onClose,
  onSaved,
}: {
  company?: CompanyRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<FormState>(() =>
    company
      ? {
          name: company.name,
          domain: company.domain ?? "",
          industry: company.industry ?? "",
          website: company.website ?? "",
          email: company.email ?? "",
          phone: company.phone ?? "",
          address: company.address ?? "",
          city: company.city ?? "",
          country: company.country ?? "",
          notes: company.notes ?? "",
        }
      : EMPTY,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  function set(key: keyof FormState, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
    setSaved(false);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const body = payloadOf(form);
      if (company) {
        await api(`/api/companies/${company.id}`, { method: "PATCH", body });
      } else {
        await api("/api/companies", { method: "POST", body });
      }
      setSaved(true);
      onSaved();
      window.setTimeout(onClose, 600);
    } catch (err: any) {
      setError(err?.message ?? "Could not save company");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{company ? "Edit company" : "Add company"}</DialogTitle>
          <DialogDescription>
            {company
              ? `Update account details for ${company.name}.`
              : "Create a B2B account you can link contacts and tickets to."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="mt-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="co-name">Company name</Label>
              <Input
                id="co-name"
                value={form.name}
                onChange={(e) => set("name", e.target.value)}
                required
                minLength={2}
                maxLength={200}
                className="h-10 rounded-xl"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="co-industry">Industry</Label>
              <Input
                id="co-industry"
                value={form.industry}
                onChange={(e) => set("industry", e.target.value)}
                placeholder="e.g. Fintech"
                className="h-10 rounded-xl"
              />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="co-domain">Email domain</Label>
              <Input
                id="co-domain"
                value={form.domain}
                onChange={(e) => set("domain", e.target.value)}
                placeholder="company.com"
                className="h-10 rounded-xl"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="co-website">Website</Label>
              <Input
                id="co-website"
                value={form.website}
                onChange={(e) => set("website", e.target.value)}
                placeholder="https://company.com"
                className="h-10 rounded-xl"
              />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="co-email">Email</Label>
              <Input
                id="co-email"
                type="email"
                value={form.email}
                onChange={(e) => set("email", e.target.value)}
                placeholder="hello@company.com"
                className="h-10 rounded-xl"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="co-phone">Phone</Label>
              <Input
                id="co-phone"
                value={form.phone}
                onChange={(e) => set("phone", e.target.value)}
                className="h-10 rounded-xl"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="co-address">Address</Label>
            <Input
              id="co-address"
              value={form.address}
              onChange={(e) => set("address", e.target.value)}
              className="h-10 rounded-xl"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="co-city">City</Label>
              <Input
                id="co-city"
                value={form.city}
                onChange={(e) => set("city", e.target.value)}
                className="h-10 rounded-xl"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="co-country">Country</Label>
              <Input
                id="co-country"
                value={form.country}
                onChange={(e) => set("country", e.target.value)}
                className="h-10 rounded-xl"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="co-notes">Notes</Label>
            <Textarea
              id="co-notes"
              value={form.notes}
              onChange={(e) => set("notes", e.target.value)}
              rows={3}
              placeholder="Contract terms, key contacts, escalation notes."
              className="rounded-xl"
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
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="brand"
              disabled={busy || !form.name.trim()}
              className={cn(saved && "bg-success")}
            >
              {busy ? (
                <CircleNotch className="h-4 w-4 animate-spin" />
              ) : saved ? (
                <Check className="h-4 w-4" />
              ) : (
                <Users className="h-4 w-4" />
              )}
              {saved ? "Saved" : company ? "Save changes" : "Add company"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
