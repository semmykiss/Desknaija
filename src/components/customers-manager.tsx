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
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import { cn, formatRelative, initials } from "@/lib/utils";
import {
  Users,
  Mail,
  Building2,
  Smartphone,
  Monitor,
  MapPin,
  Globe,
  Clock,
  MessageSquare,
  Pencil,
  Search,
  Loader2,
  AlertCircle,
  Phone,
  Check,
} from "lucide-react";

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

export type CustomerRow = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  avatarUrl: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  ticketCount: number;
  openCount: number;
};

function isRealEmail(email: string | null): boolean {
  return !!email && !email.includes("@visitors.local");
}

export function CustomersManager({ rows, canEdit }: { rows: CustomerRow[]; canEdit: boolean }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<CustomerRow | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.name, r.email, r.phone, r.company].some((v) => (v ?? "").toLowerCase().includes(q))
    );
  }, [rows, query]);

  return (
    <div className="space-y-5">
      {rows.length > 6 && (
        <div className="relative max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, email, phone or company…"
            className="h-10 rounded-xl border-border/70 bg-card pl-9"
            aria-label="Search customers"
          />
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="surface-panel flex flex-col items-center gap-2 p-10 text-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            <Search className="h-5 w-5" />
          </span>
          <p className="text-sm font-semibold">No customers match “{query}”</p>
          <p className="text-xs text-muted-foreground">Try a different name, email or company.</p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((c) => (
            <CustomerCard key={c.id} customer={c} canEdit={canEdit} onEdit={() => setEditing(c)} />
          ))}
        </div>
      )}

      {editing && <CustomerEditDialog customer={editing} onClose={() => setEditing(null)} onSaved={() => router.refresh()} />}
    </div>
  );
}

function CustomerCard({ customer, canEdit, onEdit }: { customer: CustomerRow; canEdit: boolean; onEdit: () => void }) {
  const meta = ((customer.metadata as Record<string, unknown>)?.chat ?? {}) as ChatMeta;
  const fromChat = !!meta.device || !!(customer.metadata as Record<string, unknown>)?.chat;
  const DeviceIcon = /mobile|iphone|android/i.test(meta.device || "") ? Smartphone : Monitor;
  const realEmail = isRealEmail(customer.email);

  return (
    <article className="surface-panel group relative flex flex-col p-5 transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/25 hover:shadow-[var(--shadow-md)]">
      {canEdit && (
        <button
          onClick={onEdit}
          className="absolute right-3.5 top-3.5 inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100 hover:bg-muted hover:text-foreground"
          aria-label={`Edit ${customer.name}`}
          title="Edit customer"
        >
          <Pencil className="h-3.5 w-3.5" />
        </button>
      )}

      <div className="flex items-center gap-3">
        <span className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 text-sm font-bold text-primary ring-2 ring-primary/15">
          {customer.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={customer.avatarUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            initials(customer.name)
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate text-sm font-semibold text-foreground">{customer.name}</p>
            {fromChat && (
              <Badge variant="info" className="h-5 shrink-0 px-1.5 text-[10px]">
                <MessageSquare className="mr-1 h-3 w-3" /> Chat
              </Badge>
            )}
          </div>
          {customer.company ? (
            <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-muted-foreground">
              <Building2 className="h-3 w-3 shrink-0" /> {customer.company}
            </p>
          ) : (
            <p className="mt-0.5 text-xs text-muted-foreground/70">Individual customer</p>
          )}
        </div>
      </div>

      <div className="mt-3.5 space-y-1.5 text-xs text-muted-foreground">
        {realEmail && (
          <p className="flex items-center gap-1.5 truncate">
            <Mail className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">{customer.email}</span>
          </p>
        )}
        {customer.phone && (
          <p className="flex items-center gap-1.5 truncate">
            <Phone className="h-3.5 w-3.5 shrink-0" /> {customer.phone}
          </p>
        )}
        {!realEmail && !customer.phone && fromChat && (
          <p className="flex items-center gap-1.5">
            <MessageSquare className="h-3.5 w-3.5 shrink-0" /> Chat visitor — no contact details yet
          </p>
        )}
      </div>

      {fromChat && (
        <div className="mt-3.5 rounded-xl border border-border/60 bg-muted/30 p-3">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/80">Visitor intelligence</p>
          <div className="mt-2 space-y-1.5 text-xs text-muted-foreground">
            {(meta.device || meta.os || meta.browser) && (
              <p className="flex items-center gap-1.5 truncate">
                <DeviceIcon className="h-3.5 w-3.5 shrink-0" />
                {[meta.device, meta.os, meta.browser].filter(Boolean).join(" · ")}
              </p>
            )}
            {(meta.city || meta.country) && (
              <p className="flex items-center gap-1.5 truncate">
                <MapPin className="h-3.5 w-3.5 shrink-0" /> {[meta.city, meta.country].filter(Boolean).join(", ")}
              </p>
            )}
            {meta.currentUrl && (
              <p className="flex items-center gap-1.5">
                <Globe className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate" title={meta.currentUrl}>Viewing: {meta.currentUrl.replace(/^https?:\/\//, "")}</span>
              </p>
            )}
            {meta.pageViews != null && (
              <p className="flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 shrink-0" /> {meta.pageViews} page views
                {meta.lastSeenAt ? ` · last seen ${formatRelative(new Date(meta.lastSeenAt))}` : ""}
              </p>
            )}
          </div>
        </div>
      )}

      <div className="mt-auto">
        <div className="mt-4 flex items-center justify-between gap-2 border-t border-border/60 pt-3.5">
          <div className="flex items-center gap-1.5">
            <Badge variant="secondary" className="h-5 px-2 text-[10px]">{customer.ticketCount} ticket{customer.ticketCount === 1 ? "" : "s"}</Badge>
            {customer.openCount > 0 && (
              <Badge variant="info" className="h-5 px-2 text-[10px]">{customer.openCount} open</Badge>
            )}
          </div>
          <p className="truncate text-[11px] text-muted-foreground/80">Joined {formatRelative(new Date(customer.createdAt))}</p>
        </div>
      </div>
    </article>
  );
}

function CustomerEditDialog({ customer, onClose, onSaved }: { customer: CustomerRow; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    name: customer.name,
    email: customer.email ?? "",
    phone: customer.phone ?? "",
    company: customer.company ?? "",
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
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Edit customer</DialogTitle>
          <DialogDescription>
            Update the contact details for {customer.name}. Changes are audited.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="cust-name">Full name</Label>
            <Input id="cust-name" value={form.name} onChange={(e) => set("name", e.target.value)} required minLength={2} maxLength={200} className="h-10 rounded-xl" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cust-email">Email</Label>
            <Input id="cust-email" type="email" value={form.email} onChange={(e) => set("email", e.target.value)} placeholder="name@company.com" className="h-10 rounded-xl" />
            <p className="text-[11px] text-muted-foreground">Leave empty for chat visitors without an email.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cust-phone">Phone</Label>
              <Input id="cust-phone" value={form.phone} onChange={(e) => set("phone", e.target.value)} placeholder="+234…" className="h-10 rounded-xl" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cust-company">Company</Label>
              <Input id="cust-company" value={form.company} onChange={(e) => set("company", e.target.value)} className="h-10 rounded-xl" />
            </div>
          </div>

          {error && (
            <p role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/20 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" variant="brand" disabled={busy} className={cn(saved && "bg-success")}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : saved ? <Check className="h-4 w-4" /> : null}
              {saved ? "Saved" : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
