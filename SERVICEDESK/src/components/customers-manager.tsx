"use client";

import { useEffect, useMemo, useState } from "react";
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
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import { cn, formatRelative, initials } from "@/lib/utils";
import {
  Users,
  Envelope,
  Buildings,
  DeviceMobile,
  Desktop,
  MapPin,
  Globe,
  Clock,
  Chat as MessageSquare,
  Pencil,
  Trash,
  MagnifyingGlass,
  CircleNotch,
  WarningCircle,
  Phone,
  Check,
  GridFour,
  Table as Table2,
  Rows as Rows3,
  Plus,
  UploadSimple,
  DownloadSimple,
  FileXls,
  CheckCircle,
} from "@phosphor-icons/react/ssr";

type ViewMode = "grid" | "table" | "compact";
const VIEW_STORAGE_KEY = "desknaija.customers.view.v2";

const VIEW_OPTIONS: {
  mode: ViewMode;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { mode: "grid", label: "Card view", icon: GridFour },
  { mode: "table", label: "Table view", icon: Table2 },
  { mode: "compact", label: "Compact view", icon: Rows3 },
];

type ChatMeta = {
  device?: string;
  os?: string;
  browser?: string;
  city?: string;
  country?: string;
  currentUrl?: string;
  pageViews?: number;
  lastSeenAt?: string;
};

export type CustomerProfile = {
  jobTitle?: string | null;
  website?: string | null;
  address?: string | null;
  city?: string | null;
  country?: string | null;
  notes?: string | null;
};

export type CustomerRow = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  companyId?: string | null;
  avatarUrl: string | null;
  metadata: Record<string, unknown>;
  profile?: CustomerProfile;
  createdAt: string;
  ticketCount: number;
  openCount: number;
};

function profileOf(c: CustomerRow): CustomerProfile {
  if (c.profile) return c.profile;
  const raw = (c.metadata as Record<string, unknown>)?.profile;
  return (raw && typeof raw === "object" ? raw : {}) as CustomerProfile;
}

function isRealEmail(email: string | null): boolean {
  return !!email && !email.includes("@visitors.local");
}

export function CustomersManager({
  rows,
  canEdit,
  companies = [],
}: {
  rows: CustomerRow[];
  canEdit: boolean;
  companies?: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<CustomerRow | null>(null);
  const [deleting, setDeleting] = useState<CustomerRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [view, setView] = useState<ViewMode>("table");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(VIEW_STORAGE_KEY);
      if (saved === "grid" || saved === "table" || saved === "compact")
        setView(saved);
    } catch {
      /* ignore storage errors */
    }
  }, []);

  function changeView(next: ViewMode) {
    setView(next);
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      /* ignore storage errors */
    }
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => {
      const p = profileOf(r);
      return [
        r.name,
        r.email,
        r.phone,
        r.company,
        p.jobTitle,
        p.website,
        p.address,
        p.city,
        p.country,
        p.notes,
      ].some((v) => (v ?? "").toLowerCase().includes(q));
    });
  }, [rows, query]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {rows.length > 6 ? (
          <div className="relative max-w-sm flex-1">
            <MagnifyingGlass className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, email, phone or company…"
              className="h-10 rounded-xl border-border/70 bg-card pl-9"
              aria-label="Search customers"
            />
          </div>
        ) : (
          <span />
        )}
        <div className="flex flex-wrap items-center gap-2">
          {canEdit && (
            <>
              <Button
                type="button"
                variant="brand"
                size="sm"
                className="h-9 gap-1.5 rounded-xl px-3 text-xs"
                onClick={() => setCreating(true)}
              >
                <Plus className="h-3.5 w-3.5" /> Add customer
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 gap-1.5 rounded-xl px-3 text-xs"
                onClick={() => setImporting(true)}
              >
                <UploadSimple className="h-3.5 w-3.5" /> Import CSV
              </Button>
            </>
          )}
          <Button
            variant="outline"
            size="sm"
            className="h-9 gap-1.5 rounded-xl px-3 text-xs"
            asChild
          >
            <a
              href="/customer-import-template.csv"
              download="customer-import-template.csv"
            >
              <DownloadSimple className="h-3.5 w-3.5" /> Template CSV
            </a>
          </Button>
          <div
            role="group"
            aria-label="Customer view"
            className="inline-flex items-center gap-0.5 rounded-xl border border-border/70 bg-muted/40 p-1"
          >
            {VIEW_OPTIONS.map(({ mode, label, icon: Icon }) => {
              const active = view === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => changeView(mode)}
                  aria-pressed={active}
                  aria-label={label}
                  title={label}
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
                    active
                      ? "bg-card text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">
                    {label.replace(" view", "")}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {rows.length === 0 && !query.trim() ? (
        <div className="surface-panel flex flex-col items-center gap-2 p-10 text-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            <Users className="h-5 w-5" />
          </span>
          <p className="text-sm font-semibold">No customers yet</p>
          <p className="max-w-sm text-xs text-muted-foreground">
            {canEdit
              ? "Add a contact manually or import a CSV to get started. Customers also appear automatically from tickets, the portal and live chat."
              : "Customers appear here when they submit tickets or start a live chat."}
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="surface-panel flex flex-col items-center gap-2 p-10 text-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            <MagnifyingGlass className="h-5 w-5" />
          </span>
          <p className="text-sm font-semibold">No customers match “{query}”</p>
          <p className="text-xs text-muted-foreground">
            Try a different name, email or company.
          </p>
        </div>
      ) : view === "table" ? (
        <CustomerTable
          rows={filtered}
          canEdit={canEdit}
          onEdit={setEditing}
          onDelete={setDeleting}
        />
      ) : view === "compact" ? (
        <CustomerCompactList
          rows={filtered}
          canEdit={canEdit}
          onEdit={setEditing}
          onDelete={setDeleting}
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((c) => (
            <CustomerCard
              key={c.id}
              customer={c}
              canEdit={canEdit}
              onEdit={() => setEditing(c)}
              onDelete={() => setDeleting(c)}
            />
          ))}
        </div>
      )}

      {editing && (
        <CustomerEditDialog
          customer={editing}
          companies={companies}
          onClose={() => setEditing(null)}
          onSaved={() => router.refresh()}
        />
      )}
      {deleting && (
        <CustomerDeleteDialog
          customer={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            router.refresh();
          }}
        />
      )}
      {creating && (
        <CustomerCreateDialog
          companies={companies}
          onClose={() => setCreating(false)}
          onSaved={() => router.refresh()}
        />
      )}
      {importing && (
        <CustomerImportDialog
          onClose={() => setImporting(false)}
          onImported={() => router.refresh()}
        />
      )}
    </div>
  );
}

function CustomerAvatar({
  customer,
  size = "md",
}: {
  customer: CustomerRow;
  size?: "sm" | "md";
}) {
  return (
    <span
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 font-bold text-primary ring-2 ring-primary/15",
        size === "sm" ? "h-8 w-8 text-[11px]" : "h-12 w-12 text-sm",
      )}
    >
      {customer.avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={customer.avatarUrl}
          alt=""
          className="h-full w-full object-cover"
        />
      ) : (
        initials(customer.name)
      )}
    </span>
  );
}

function CustomerTable({
  rows,
  canEdit,
  onEdit,
  onDelete,
}: {
  rows: CustomerRow[];
  canEdit: boolean;
  onEdit: (customer: CustomerRow) => void;
  onDelete: (customer: CustomerRow) => void;
}) {
  return (
    <div className="surface-panel overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-left text-sm">
          <thead className="border-b border-border/70 bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Customer</th>
              <th className="px-4 py-3 font-semibold">Contact</th>
              <th className="px-4 py-3 font-semibold">Company</th>
              <th className="px-4 py-3 font-semibold">Location</th>
              <th className="px-4 py-3 font-semibold">Tickets</th>
              <th className="px-4 py-3 font-semibold">Joined</th>
              {canEdit && (
                <th className="px-4 py-3 text-right font-semibold">Actions</th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {rows.map((c) => {
              const meta = ((c.metadata as Record<string, unknown>)?.chat ??
                {}) as ChatMeta;
              const fromChat =
                !!meta.device ||
                !!(c.metadata as Record<string, unknown>)?.chat;
              const profile = profileOf(c);
              const location =
                [profile.city, profile.country].filter(Boolean).join(",") ||
                [meta.city, meta.country].filter(Boolean).join(",");
              return (
                <tr key={c.id} className="transition-colors hover:bg-accent/40">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <CustomerAvatar customer={c} size="sm" />
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 truncate text-sm font-medium text-foreground">
                          {c.name}
                          {fromChat && (
                            <Badge
                              variant="info"
                              className="h-4 shrink-0 px-1 text-[9px]"
                            >
                              <MessageSquare className="h-2.5 w-2.5" /> Chat
                            </Badge>
                          )}
                        </p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {profile.jobTitle || location || " -"}
                        </p>
                        {profile.notes && (
                          <p
                            className="mt-0.5 max-w-[220px] truncate text-[10px] italic text-muted-foreground/80"
                            title={profile.notes}
                          >
                            {profile.notes}
                          </p>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="max-w-[220px] px-4 py-3 text-xs text-muted-foreground">
                    <p className="truncate">
                      {isRealEmail(c.email) ? c.email : " -"}
                    </p>
                    <p className="mt-0.5 truncate text-[11px]">
                      {c.phone || " -"}
                    </p>
                  </td>
                  <td className="max-w-[180px] px-4 py-3 text-xs text-muted-foreground">
                    <p className="truncate">{c.company || " -"}</p>
                    {profile.website && (
                      <p
                        className="mt-0.5 truncate text-[11px] text-primary/80"
                        title={profile.website}
                      >
                        {profile.website.replace(/^https?:\/\//, "")}
                      </p>
                    )}
                  </td>
                  <td className="max-w-[180px] px-4 py-3 text-xs text-muted-foreground">
                    <p className="truncate">{location || " -"}</p>
                    {profile.address && (
                      <p
                        className="mt-0.5 truncate text-[11px]"
                        title={profile.address}
                      >
                        {profile.address}
                      </p>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    <div className="flex items-center gap-1.5">
                      <Badge
                        variant="secondary"
                        className="h-5 px-2 text-[10px]"
                      >
                        {c.ticketCount} ticket{c.ticketCount === 1 ? "" : "s"}
                      </Badge>
                      {c.openCount > 0 && (
                        <Badge variant="info" className="h-5 px-2 text-[10px]">
                          {c.openCount} open
                        </Badge>
                      )}
                    </div>
                  </td>
                  <td
                    suppressHydrationWarning
                    className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground"
                  >
                    {formatRelative(new Date(c.createdAt))}
                  </td>
                  {canEdit && (
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => onEdit(c)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                          aria-label={`Edit ${c.name}`}
                          title="Edit customer"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDelete(c)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-status-breached-soft hover:text-status-breached"
                          aria-label={`Delete ${c.name}`}
                          title="Delete customer"
                        >
                          <Trash className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CustomerCompactList({
  rows,
  canEdit,
  onEdit,
  onDelete,
}: {
  rows: CustomerRow[];
  canEdit: boolean;
  onEdit: (customer: CustomerRow) => void;
  onDelete: (customer: CustomerRow) => void;
}) {
  return (
    <div className="surface-panel divide-y divide-border/60 overflow-hidden">
      {rows.map((c) => {
        const meta = ((c.metadata as Record<string, unknown>)?.chat ??
          {}) as ChatMeta;
        const fromChat =
          !!meta.device || !!(c.metadata as Record<string, unknown>)?.chat;
        const profile = profileOf(c);
        const location = [profile.city, profile.country]
          .filter(Boolean)
          .join(",");
        return (
          <div
            key={c.id}
            className="group flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-accent/40"
          >
            <CustomerAvatar customer={c} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 truncate text-sm font-medium text-foreground">
                {c.name}
                {profile.jobTitle && (
                  <span className="truncate text-[11px] font-normal text-muted-foreground">
                    · {profile.jobTitle}
                  </span>
                )}
                {fromChat && (
                  <Badge
                    variant="info"
                    className="h-4 shrink-0 px-1 text-[9px]"
                  >
                    Chat
                  </Badge>
                )}
              </p>
              <p className="truncate text-[11px] text-muted-foreground">
                {[
                  isRealEmail(c.email) ? c.email : null,
                  c.phone,
                  c.company,
                  location,
                ]
                  .filter(Boolean)
                  .join(" ·") || "No contact details"}
              </p>
            </div>
            <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
              <Badge variant="secondary" className="h-5 px-2 text-[10px]">
                {c.ticketCount} ticket{c.ticketCount === 1 ? "" : "s"}
              </Badge>
              {c.openCount > 0 && (
                <Badge variant="info" className="h-5 px-2 text-[10px]">
                  {c.openCount} open
                </Badge>
              )}
            </div>
            <span
              suppressHydrationWarning
              className="hidden w-24 shrink-0 truncate text-right text-[11px] text-muted-foreground md:block"
            >
              {formatRelative(new Date(c.createdAt))}
            </span>
            {canEdit && (
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => onEdit(c)}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  aria-label={`Edit ${c.name}`}
                  title="Edit customer"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(c)}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-status-breached-soft hover:text-status-breached"
                  aria-label={`Delete ${c.name}`}
                  title="Delete customer"
                >
                  <Trash className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function CustomerCard({
  customer,
  canEdit,
  onEdit,
  onDelete,
}: {
  customer: CustomerRow;
  canEdit: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const meta = ((customer.metadata as Record<string, unknown>)?.chat ??
    {}) as ChatMeta;
  const profile = profileOf(customer);
  const fromChat =
    !!meta.device || !!(customer.metadata as Record<string, unknown>)?.chat;
  const DeviceIcon = /mobile|iphone|android/i.test(meta.device || "")
    ? DeviceMobile
    : Desktop;
  const realEmail = isRealEmail(customer.email);

  return (
    <article className="surface-panel group relative flex flex-col p-5 transition-colors hover:border-primary/30">
      {canEdit && (
        <div className="absolute right-3.5 top-3.5 flex items-center gap-1 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
          <button
            type="button"
            onClick={onEdit}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-card text-muted-foreground transition hover:bg-muted hover:text-foreground"
            aria-label={`Edit ${customer.name}`}
            title="Edit customer"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onDelete}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-card text-muted-foreground transition hover:bg-status-breached-soft hover:text-status-breached"
            aria-label={`Delete ${customer.name}`}
            title="Delete customer"
          >
            <Trash className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="flex items-center gap-3">
        <span className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 text-sm font-bold text-primary ring-2 ring-primary/15">
          {customer.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={customer.avatarUrl}
              alt=""
              className="h-full w-full object-cover"
            />
          ) : (
            initials(customer.name)
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate text-sm font-semibold text-foreground">
              {customer.name}
            </p>
            {fromChat && (
              <Badge variant="info" className="h-5 shrink-0 px-1.5 text-[10px]">
                <MessageSquare className="mr-1 h-3 w-3" /> Chat
              </Badge>
            )}
          </div>
          {customer.company || profile.jobTitle ? (
            <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-muted-foreground">
              <Buildings className="h-3 w-3 shrink-0" />{" "}
              {[profile.jobTitle, customer.company].filter(Boolean).join(" ·")}
            </p>
          ) : (
            <p className="mt-0.5 text-xs text-muted-foreground/70">
              Individual customer
            </p>
          )}
        </div>
      </div>

      <div className="mt-3.5 space-y-1.5 text-xs text-muted-foreground">
        {realEmail && (
          <p className="flex items-center gap-1.5 truncate">
            <Envelope className="h-3.5 w-3.5 shrink-0" />{" "}
            <span className="truncate">{customer.email}</span>
          </p>
        )}
        {customer.phone && (
          <p className="flex items-center gap-1.5 truncate">
            <Phone className="h-3.5 w-3.5 shrink-0" /> {customer.phone}
          </p>
        )}
        {(profile.city || profile.country || profile.address) && (
          <p className="flex items-center gap-1.5 truncate">
            <MapPin className="h-3.5 w-3.5 shrink-0" />{" "}
            {[profile.address, profile.city, profile.country]
              .filter(Boolean)
              .join(",")}
          </p>
        )}
        {profile.website && (
          <p className="flex items-center gap-1.5 truncate">
            <Globe className="h-3.5 w-3.5 shrink-0" />{" "}
            <span className="truncate">{profile.website}</span>
          </p>
        )}
        {!realEmail && !customer.phone && fromChat && (
          <p className="flex items-center gap-1.5">
            <MessageSquare className="h-3.5 w-3.5 shrink-0" /> Chat visitor - no
            contact details yet
          </p>
        )}
      </div>

      {fromChat && (
        <div className="mt-3.5 rounded-xl border border-border/60 bg-muted/30 p-3">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/80">
            Visitor intelligence
          </p>
          <div className="mt-2 space-y-1.5 text-xs text-muted-foreground">
            {(meta.device || meta.os || meta.browser) && (
              <p className="flex items-center gap-1.5 truncate">
                <DeviceIcon className="h-3.5 w-3.5 shrink-0" />
                {[meta.device, meta.os, meta.browser]
                  .filter(Boolean)
                  .join(" ·")}
              </p>
            )}
            {(meta.city || meta.country) && (
              <p className="flex items-center gap-1.5 truncate">
                <MapPin className="h-3.5 w-3.5 shrink-0" />{" "}
                {[meta.city, meta.country].filter(Boolean).join(",")}
              </p>
            )}
            {meta.currentUrl && (
              <p className="flex items-center gap-1.5">
                <Globe className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate" title={meta.currentUrl}>
                  Viewing: {meta.currentUrl.replace(/^https?:\/\//, "")}
                </span>
              </p>
            )}
            {meta.pageViews != null && (
              <p suppressHydrationWarning className="flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 shrink-0" /> {meta.pageViews} page
                views
                {meta.lastSeenAt
                  ? ` · last seen ${formatRelative(new Date(meta.lastSeenAt))}`
                  : ""}
              </p>
            )}
          </div>
        </div>
      )}

      <div className="mt-auto">
        <div className="mt-4 flex items-center justify-between gap-2 border-t border-border/60 pt-3.5">
          <div className="flex items-center gap-1.5">
            <Badge variant="secondary" className="h-5 px-2 text-[10px]">
              {customer.ticketCount} ticket
              {customer.ticketCount === 1 ? "" : "s"}
            </Badge>
            {customer.openCount > 0 && (
              <Badge variant="info" className="h-5 px-2 text-[10px]">
                {customer.openCount} open
              </Badge>
            )}
          </div>
          <p
            suppressHydrationWarning
            className="truncate text-[11px] text-muted-foreground/80"
          >
            Joined {formatRelative(new Date(customer.createdAt))}
          </p>
        </div>
      </div>
    </article>
  );
}

function CustomerDeleteDialog({
  customer,
  onClose,
  onDeleted,
}: {
  customer: CustomerRow;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleDelete() {
    setBusy(true);
    setError("");
    try {
      await api(`/api/customers/${customer.id}`, { method: "DELETE" });
      onDeleted();
    } catch (e: any) {
      setError(e.message ?? "Could not delete customer");
      setBusy(false);
    }
  }

  const linkedTickets = customer.ticketCount;

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !busy) onClose();
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Delete customer</DialogTitle>
          <DialogDescription>
            This permanently removes{" "}
            <span className="font-medium text-foreground">{customer.name}</span>{" "}
            from this workspace. This action cannot be undone.
          </DialogDescription>
        </DialogHeader>

        <div className="mt-4 rounded-xl border border-status-pending/25 bg-status-pending-soft px-3.5 py-3 text-xs leading-relaxed text-status-pending">
          {linkedTickets > 0
            ? `This customer has ${linkedTickets} linked ticket${
                linkedTickets === 1 ? "" : "s"
              }. The ticket${linkedTickets === 1 ? "" : "s"} will be kept, but no longer linked to a customer.`
            : "No tickets are linked to this customer."}
        </div>

        {error && (
          <p
            role="alert"
            className="mt-3 flex items-start gap-2 rounded-xl border border-status-breached/25 bg-status-breached-soft px-3.5 py-2.5 text-sm text-status-breached"
          >
            <WarningCircle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
          </p>
        )}

        <DialogFooter className="mt-5">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={handleDelete}
            disabled={busy}
          >
            {busy ? (
              <CircleNotch className="h-4 w-4 animate-spin" />
            ) : (
              <Trash className="h-4 w-4" />
            )}
            {busy ? "Deleting…" : "Delete customer"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CustomerEditDialog({
  customer,
  companies,
  onClose,
  onSaved,
}: {
  customer: CustomerRow;
  companies: { id: string; name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const initialProfile = profileOf(customer);
  const [form, setForm] = useState({
    name: customer.name,
    email: customer.email ?? "",
    phone: customer.phone ?? "",
    company: customer.company ?? "",
    companyId: customer.companyId ?? "",
    jobTitle: initialProfile.jobTitle ?? "",
    website: initialProfile.website ?? "",
    address: initialProfile.address ?? "",
    city: initialProfile.city ?? "",
    country: initialProfile.country ?? "",
    notes: initialProfile.notes ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  function set(key: keyof typeof form, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
    setSaved(false);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(`/api/customers/${customer.id}`, {
        method: "PATCH",
        body: {
          name: form.name.trim(),
          email: form.email.trim() || null,
          phone: form.phone.trim() || null,
          company: form.company.trim() || null,
          companyId: form.companyId || null,
          profile: {
            jobTitle: form.jobTitle.trim() || null,
            website: form.website.trim() || null,
            address: form.address.trim() || null,
            city: form.city.trim() || null,
            country: form.country.trim() || null,
            notes: form.notes.trim() || null,
          },
        },
      });
      setSaved(true);
      onSaved();
      window.setTimeout(onClose, 700);
    } catch (e: any) {
      setError(e.message ?? "Could not save changes");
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
          <DialogTitle>Edit customer</DialogTitle>
          <DialogDescription>
            Update the contact details for {customer.name}. Changes are audited.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cust-name">Full name</Label>
              <Input
                id="cust-name"
                value={form.name}
                onChange={(e) => set("name", e.target.value)}
                required
                minLength={2}
                maxLength={200}
                className="h-10 rounded-xl"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cust-job-title">Job title</Label>
              <Input
                id="cust-job-title"
                value={form.jobTitle}
                onChange={(e) => set("jobTitle", e.target.value)}
                placeholder="e.g. Operations Manager"
                className="h-10 rounded-xl"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cust-email">Email</Label>
            <Input
              id="cust-email"
              type="email"
              value={form.email}
              onChange={(e) => set("email", e.target.value)}
              placeholder="name@company.com"
              className="h-10 rounded-xl"
            />
            <p className="text-[11px] text-muted-foreground">
              Leave empty for chat visitors without an email.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cust-phone">Phone</Label>
              <Input
                id="cust-phone"
                value={form.phone}
                onChange={(e) => set("phone", e.target.value)}
                placeholder="+234…"
                className="h-10 rounded-xl"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cust-company">Company</Label>
              <Input
                id="cust-company"
                value={form.company}
                onChange={(e) => set("company", e.target.value)}
                className="h-10 rounded-xl"
              />
            </div>
          </div>
          {companies.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="cust-company-link">Linked company account</Label>
              <Select
                id="cust-company-link"
                value={form.companyId}
                onChange={(e) => {
                  const id = e.target.value;
                  const match = companies.find((co) => co.id === id);
                  setForm((f) => ({
                    ...f,
                    companyId: id,
                    company: match ? match.name : f.company,
                  }));
                }}
                className="h-10 rounded-xl"
              >
                <option value="">No linked account</option>
                {companies.map((co) => (
                  <option key={co.id} value={co.id}>
                    {co.name}
                  </option>
                ))}
              </Select>
              <p className="text-[11px] text-muted-foreground">
                Group this contact under a B2B company so its tickets roll up to
                that account.
              </p>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="cust-website">Website</Label>
            <Input
              id="cust-website"
              value={form.website}
              onChange={(e) => set("website", e.target.value)}
              placeholder="https://company.com"
              className="h-10 rounded-xl"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cust-address">Address</Label>
            <Input
              id="cust-address"
              value={form.address}
              onChange={(e) => set("address", e.target.value)}
              placeholder="Street address"
              className="h-10 rounded-xl"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cust-city">City</Label>
              <Input
                id="cust-city"
                value={form.city}
                onChange={(e) => set("city", e.target.value)}
                className="h-10 rounded-xl"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cust-country">Country</Label>
              <Input
                id="cust-country"
                value={form.country}
                onChange={(e) => set("country", e.target.value)}
                className="h-10 rounded-xl"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cust-notes">Internal notes</Label>
            <Textarea
              id="cust-notes"
              value={form.notes}
              onChange={(e) => set("notes", e.target.value)}
              rows={3}
              placeholder="Account context, preferences, follow-ups…"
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
              disabled={busy}
              className={cn(saved && "bg-success")}
            >
              {busy ? (
                <CircleNotch className="h-4 w-4 animate-spin" />
              ) : saved ? (
                <Check className="h-4 w-4" />
              ) : null}
              {saved ? "Saved" : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CustomerCreateDialog({
  companies,
  onClose,
  onSaved,
}: {
  companies: { id: string; name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    name: "",
    email: "",
    phone: "",
    company: "",
    companyId: "",
    jobTitle: "",
    website: "",
    address: "",
    city: "",
    country: "",
    notes: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  function set(key: keyof typeof form, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
    setSaved(false);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/customers", {
        method: "POST",
        body: {
          name: form.name.trim(),
          email: form.email.trim() || null,
          phone: form.phone.trim() || null,
          company: form.company.trim() || null,
          companyId: form.companyId || null,
          profile: {
            jobTitle: form.jobTitle.trim() || null,
            website: form.website.trim() || null,
            address: form.address.trim() || null,
            city: form.city.trim() || null,
            country: form.country.trim() || null,
            notes: form.notes.trim() || null,
          },
        },
      });
      setSaved(true);
      onSaved();
      window.setTimeout(onClose, 700);
    } catch (e: any) {
      setError(e.message ?? "Could not create customer");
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
          <DialogTitle>Add customer</DialogTitle>
          <DialogDescription>
            Create a new contact in your workspace. Email addresses must be
            unique.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="new-cust-name">Full name</Label>
              <Input
                id="new-cust-name"
                value={form.name}
                onChange={(e) => set("name", e.target.value)}
                required
                minLength={2}
                maxLength={200}
                className="h-10 rounded-xl"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-cust-job-title">Job title</Label>
              <Input
                id="new-cust-job-title"
                value={form.jobTitle}
                onChange={(e) => set("jobTitle", e.target.value)}
                placeholder="e.g. Operations Manager"
                className="h-10 rounded-xl"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-cust-email">Email</Label>
            <Input
              id="new-cust-email"
              type="email"
              value={form.email}
              onChange={(e) => set("email", e.target.value)}
              placeholder="name@company.com"
              className="h-10 rounded-xl"
            />
            <p className="text-[11px] text-muted-foreground">
              Optional, but must be unique within this workspace.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="new-cust-phone">Phone</Label>
              <Input
                id="new-cust-phone"
                value={form.phone}
                onChange={(e) => set("phone", e.target.value)}
                placeholder="+234…"
                className="h-10 rounded-xl"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-cust-company">Company</Label>
              <Input
                id="new-cust-company"
                value={form.company}
                onChange={(e) => set("company", e.target.value)}
                className="h-10 rounded-xl"
              />
            </div>
          </div>
          {companies.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="new-cust-company-link">
                Linked company account
              </Label>
              <Select
                id="new-cust-company-link"
                value={form.companyId}
                onChange={(e) => {
                  const id = e.target.value;
                  const match = companies.find((co) => co.id === id);
                  setForm((f) => ({
                    ...f,
                    companyId: id,
                    company: match ? match.name : f.company,
                  }));
                }}
                className="h-10 rounded-xl"
              >
                <option value="">No linked account</option>
                {companies.map((co) => (
                  <option key={co.id} value={co.id}>
                    {co.name}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="new-cust-website">Website</Label>
            <Input
              id="new-cust-website"
              value={form.website}
              onChange={(e) => set("website", e.target.value)}
              placeholder="https://company.com"
              className="h-10 rounded-xl"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-cust-address">Address</Label>
            <Input
              id="new-cust-address"
              value={form.address}
              onChange={(e) => set("address", e.target.value)}
              placeholder="Street address"
              className="h-10 rounded-xl"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="new-cust-city">City</Label>
              <Input
                id="new-cust-city"
                value={form.city}
                onChange={(e) => set("city", e.target.value)}
                className="h-10 rounded-xl"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-cust-country">Country</Label>
              <Input
                id="new-cust-country"
                value={form.country}
                onChange={(e) => set("country", e.target.value)}
                className="h-10 rounded-xl"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-cust-notes">Internal notes</Label>
            <Textarea
              id="new-cust-notes"
              value={form.notes}
              onChange={(e) => set("notes", e.target.value)}
              rows={3}
              placeholder="Account context, preferences, follow-ups…"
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
              disabled={busy}
              className={cn(saved && "bg-success")}
            >
              {busy ? (
                <CircleNotch className="h-4 w-4 animate-spin" />
              ) : saved ? (
                <Check className="h-4 w-4" />
              ) : null}
              {saved ? "Added" : "Add customer"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type ImportResult = {
  total: number;
  created: number;
  updated: number;
  skipped: number;
  errors: { row: number; message: string }[];
};

function CustomerImportDialog({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ImportResult | null>(null);

  async function handleImport(e: React.FormEvent) {
    e.preventDefault();
    if (!file) {
      setError("Choose a CSV file first.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/customers/import", {
        method: "POST",
        body: fd,
      });
      let data: any = null;
      try {
        data = await res.json();
      } catch {
        /* ignore */
      }
      if (!res.ok) throw new Error(data?.error ?? "Import failed");
      setResult(data as ImportResult);
      onImported();
    } catch (e: any) {
      setError(e.message ?? "Import failed");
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
          <DialogTitle>Import customers from CSV</DialogTitle>
          <DialogDescription>
            Upload a CSV with one contact per row. Existing contacts with the
            same email are updated; new emails are created.
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="mt-4 space-y-4">
            <div className="flex items-start gap-3 rounded-xl border border-success/25 bg-success/10 px-4 py-3 text-sm">
              <CheckCircle className="mt-0.5 h-4 w-4 shrink-0 text-success" />
              <div>
                <p className="font-medium text-foreground">Import complete</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {result.created} created · {result.updated} updated ·{" "}
                  {result.skipped} skipped
                </p>
              </div>
            </div>
            {result.errors.length > 0 && (
              <div className="max-h-48 overflow-y-auto rounded-xl border border-border/70 bg-muted/30 p-3 text-xs">
                <p className="mb-1.5 font-semibold text-foreground">
                  Rows that could not be imported
                </p>
                <ul className="space-y-1 text-muted-foreground">
                  {result.errors.map((err, idx) => (
                    <li key={`${err.row}-${idx}`}>
                      Row {err.row}: {err.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="brand" onClick={onClose}>
                Done
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={handleImport} className="mt-4 space-y-4">
            <div className="rounded-xl border border-border/70 bg-muted/30 p-3 text-xs text-muted-foreground">
              <div className="flex items-center justify-between gap-3">
                <p className="flex items-center gap-1.5 font-medium text-foreground">
                  <FileXls className="h-4 w-4 text-primary" /> Need the
                  right columns?
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5 rounded-lg px-2.5 text-xs"
                  asChild
                >
                  <a
                    href="/customer-import-template.csv"
                    download="customer-import-template.csv"
                  >
                    <DownloadSimple className="h-3.5 w-3.5" /> Download template
                  </a>
                </Button>
              </div>
              <p className="mt-2 leading-relaxed">
                Columns:{" "}
                <span className="font-mono text-[11px] text-foreground">
                  name, email, phone, company, job_title, website, address,
                  city, country, notes
                </span>
                . Only{" "}
                <span className="font-mono text-[11px] text-foreground">
                  name
                </span>{" "}
                is required.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="customer-csv-file">CSV file</Label>
              <Input
                id="customer-csv-file"
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setError("");
                }}
                className="h-10 cursor-pointer rounded-xl file:mr-3 file:rounded-lg file:border-0 file:bg-primary/10 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-primary"
              />
              <p className="text-[11px] text-muted-foreground">
                Up to 2 MB / 5,000 rows per import.
              </p>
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
              <Button type="submit" variant="brand" disabled={busy || !file}>
                {busy ? (
                  <CircleNotch className="h-4 w-4 animate-spin" />
                ) : (
                  <UploadSimple className="h-4 w-4" />
                )}
                {busy ? "Importing…" : "Import customers"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
