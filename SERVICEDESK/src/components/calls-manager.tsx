"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/page-header";
import { api } from "@/lib/api-client";
import { cn, formatRelative } from "@/lib/utils";
import {
  Phone,
  PhoneIncoming,
  PhoneOutgoing,
  Mic,
  Plus,
  Loader2,
  Ticket,
  Trash2,
  PauseCircle,
  PlayCircle,
  Menu as MenuIcon,
  ShieldCheck,
} from "lucide-react";

type NumberRow = {
  id: string; e164: string; friendlyName: string | null; twilioSid: string | null;
  status: string; ivrMenuId: string | null; createdAt: string; updatedAt: string;
};
type MenuRow = {
  id: string; name: string; greeting: string; routes: Record<string, unknown>;
  fallback: { type: string }; status: string; createdAt: string; updatedAt: string;
};
type CallRow = {
  id: string; callSid: string; direction: string; fromNumber: string | null;
  toNumber: string | null; status: string; durationSeconds: number | null;
  recordingConsent: boolean; ticketId: string | null; ivrPath: string[];
  createdAt: string;
};
type Stats = { numbers: number; menus: number; calls: number };

const TABS = [
  { id: "overview", label: "Overview", icon: Phone },
  { id: "numbers", label: "Phone numbers", icon: PhoneIncoming },
  { id: "ivr", label: "IVR menus", icon: MenuIcon },
  { id: "log", label: "Call log", icon: PhoneOutgoing },
] as const;

type TabId = (typeof TABS)[number]["id"];

export function CallsManager({
  numbers, menus, calls, stats, canManage, twilioConfigured,
}: {
  numbers: NumberRow[]; menus: MenuRow[]; calls: CallRow[]; stats: Stats;
  canManage: boolean; twilioConfigured: boolean;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<TabId>("overview");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showNumberForm, setShowNumberForm] = useState(false);
  const [showMenuForm, setShowMenuForm] = useState(false);
  const [numberForm, setNumberForm] = useState({ e164: "", friendlyName: "", twilioSid: "" });
  const [menuForm, setMenuForm] = useState({ name: "", greeting: "", routes: '{"1":{"type":"ticket","label":"Speak to support"}}' });

  async function run(key: string, fn: () => Promise<unknown>, success?: string) {
    setBusy(key); setError(""); setNotice("");
    try {
      await fn();
      if (success) setNotice(success);
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Request failed");
    } finally {
      setBusy("");
    }
  }

  function createNumber(e: React.FormEvent) {
    e.preventDefault();
    void run("number", () => api("/api/manage/calls/numbers", {
      method: "POST",
      body: { e164: numberForm.e164, friendlyName: numberForm.friendlyName || undefined, twilioSid: numberForm.twilioSid || undefined },
    }), "Phone number added.").then(() => {
      setNumberForm({ e164: "", friendlyName: "", twilioSid: "" });
      setShowNumberForm(false);
    });
  }

  function createMenu(e: React.FormEvent) {
    e.preventDefault();
    let routes: Record<string, unknown>;
    try {
      routes = JSON.parse(menuForm.routes);
    } catch {
      setError("Routes must be valid JSON");
      return;
    }
    void run("menu", () => api("/api/manage/calls/ivr", {
      method: "POST",
      body: { name: menuForm.name, greeting: menuForm.greeting, routes, fallback: { type: "hangup" } },
    }), "IVR menu created.").then(() => {
      setMenuForm({ name: "", greeting: "", routes: '{"1":{"type":"ticket","label":"Speak to support"}}' });
      setShowMenuForm(false);
    });
  }

  function toggleNumber(n: NumberRow) {
    void run(`number-${n.id}`, () => api(`/api/manage/calls/numbers/${n.id}`, {
      method: "PATCH", body: { status: n.status === "disabled" ? "active" : "disabled" },
    }), n.status === "disabled" ? "Number enabled." : "Number disabled.");
  }

  function toggleMenu(m: MenuRow) {
    void run(`menu-${m.id}`, () => api(`/api/manage/calls/ivr/${m.id}`, {
      method: "PATCH", body: { status: m.status === "disabled" ? "active" : "disabled" },
    }), m.status === "disabled" ? "Menu enabled." : "Menu disabled.");
  }

  function convertCall(c: CallRow) {
    void run(`convert-${c.id}`, () => api(`/api/manage/calls/${c.callSid}/ticket`, {
      method: "POST", body: {},
    }), "Ticket created from call.");
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Call center"
        subtitle="Cloud telephony with local numbers, IVR menus and consented call recording — unified with tickets and chat."
        action={
          <div className="flex items-center gap-2">
            {!twilioConfigured && (
              <Badge variant="outline" className="h-8 text-[10px] border-warning/20 bg-warning/10 text-warning">
                Twilio not configured
              </Badge>
            )}
            <Badge variant="outline" className="h-8 text-[10px]">Phase 3</Badge>
          </div>
        }
      />

      {error && <div className="rounded-lg bg-destructive/10 px-4 py-2.5 text-sm text-destructive">{error}</div>}
      {notice && <div className="rounded-lg bg-success/10 px-4 py-2.5 text-sm text-success">{notice}</div>}

      {/* Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium transition-colors",
                active
                  ? "bg-primary/10 text-primary shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.15)]"
                  : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
            >
              <Icon className="h-3.5 w-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {tab === "overview" && (
        <div className="grid gap-4 sm:grid-cols-3">
          <Card className="shadow-sm !pt-0">
            <CardContent className="!pt-5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Active numbers</p>
              <p className="mt-1 text-2xl font-semibold">{stats.numbers}</p>
              <p className="mt-1 text-xs text-muted-foreground">Local numbers receiving calls</p>
            </CardContent>
          </Card>
          <Card className="shadow-sm !pt-0">
            <CardContent className="!pt-5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">IVR menus</p>
              <p className="mt-1 text-2xl font-semibold">{stats.menus}</p>
              <p className="mt-1 text-xs text-muted-foreground">Active routing menus</p>
            </CardContent>
          </Card>
          <Card className="shadow-sm !pt-0">
            <CardContent className="!pt-5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Total calls</p>
              <p className="mt-1 text-2xl font-semibold">{stats.calls}</p>
              <p className="mt-1 text-xs text-muted-foreground">Inbound + outbound logged</p>
            </CardContent>
          </Card>
          <Card className="shadow-sm sm:col-span-3 !pt-0">
            <CardContent className="!pt-5">
              <div className="flex items-start gap-3">
                <ShieldCheck className="mt-0.5 h-4 w-4 text-primary" />
                <div>
                  <p className="text-sm font-semibold">Consent-first recording</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Recordings are stored only after the caller explicitly consents via the IVR prompt.
                    Releasing a recording keeps the audit trail but removes the storage reference.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {tab === "numbers" && (
        <Card className="shadow-sm !pt-0">
          <CardContent className="!pt-5 space-y-4">
            {canManage && (
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-medium">Phone numbers</p>
                <Button size="sm" variant="brand" onClick={() => setShowNumberForm((s) => !s)}>
                  <Plus className="h-3.5 w-3.5 mr-1" /> Add number
                </Button>
              </div>
            )}
            {showNumberForm && canManage && (
              <form onSubmit={createNumber} className="space-y-3 rounded-lg border bg-muted/40 p-4">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="num-e164">E.164 number</Label>
                    <Input id="num-e164" required value={numberForm.e164} onChange={(e) => setNumberForm({ ...numberForm, e164: e.target.value })} placeholder="+2348012345678" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="num-name">Friendly name</Label>
                    <Input id="num-name" value={numberForm.friendlyName} onChange={(e) => setNumberForm({ ...numberForm, friendlyName: e.target.value })} placeholder="Support line" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="num-sid">Twilio SID (optional)</Label>
                    <Input id="num-sid" value={numberForm.twilioSid} onChange={(e) => setNumberForm({ ...numberForm, twilioSid: e.target.value })} placeholder="PN..." />
                  </div>
                </div>
                <Button type="submit" size="sm" variant="brand" disabled={busy === "number"}>
                  {busy === "number" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Save number"}
                </Button>
              </form>
            )}
            <div className="space-y-2">
              {numbers.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No phone numbers yet.</p>}
              {numbers.map((n) => (
                <div key={n.id} className="flex items-center justify-between rounded-lg border px-4 py-3">
                  <div className="flex items-center gap-3">
                    <Phone className="h-4 w-4 text-muted-foreground" />
                    <div>
                      <p className="text-sm font-medium">{n.e164}</p>
                      <p className="text-xs text-muted-foreground">{n.friendlyName ?? "No label"} · {n.twilioSid ?? "no SID"}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={n.status === "active" ? "success" : "secondary"} className="text-[10px]">{n.status}</Badge>
                    {canManage && (
                      <Button size="sm" variant="ghost" onClick={() => toggleNumber(n)} disabled={busy === `number-${n.id}`}>
                        {n.status === "active" ? <PauseCircle className="h-4 w-4" /> : <PlayCircle className="h-4 w-4" />}
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {tab === "ivr" && (
        <Card className="shadow-sm !pt-0">
          <CardContent className="!pt-5 space-y-4">
            {canManage && (
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-medium">IVR menus</p>
                <Button size="sm" variant="brand" onClick={() => setShowMenuForm((s) => !s)}>
                  <Plus className="h-3.5 w-3.5 mr-1" /> New menu
                </Button>
              </div>
            )}
            {showMenuForm && canManage && (
              <form onSubmit={createMenu} className="space-y-3 rounded-lg border bg-muted/40 p-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="menu-name">Name</Label>
                    <Input id="menu-name" required value={menuForm.name} onChange={(e) => setMenuForm({ ...menuForm, name: e.target.value })} placeholder="Main menu" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="menu-greeting">Greeting</Label>
                    <Input id="menu-greeting" required value={menuForm.greeting} onChange={(e) => setMenuForm({ ...menuForm, greeting: e.target.value })} placeholder="Press 1 for support..." />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="menu-routes">Routes (JSON)</Label>
                  <textarea id="menu-routes" value={menuForm.routes} onChange={(e) => setMenuForm({ ...menuForm, routes: e.target.value })} className="min-h-20 w-full rounded-lg border border-input bg-secondary/40 px-3 py-2 font-mono text-xs" />
                  <p className="text-xs text-muted-foreground">Keys are digits; values are {"{ type, target?, label? }"}.</p>
                </div>
                <Button type="submit" size="sm" variant="brand" disabled={busy === "menu"}>
                  {busy === "menu" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Create menu"}
                </Button>
              </form>
            )}
            <div className="space-y-2">
              {menus.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No IVR menus yet.</p>}
              {menus.map((m) => (
                <div key={m.id} className="flex items-center justify-between rounded-lg border px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{m.name}</p>
                    <p className="truncate text-xs text-muted-foreground">{m.greeting}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={m.status === "active" ? "success" : "secondary"} className="text-[10px]">{m.status}</Badge>
                    {canManage && (
                      <Button size="sm" variant="ghost" onClick={() => toggleMenu(m)} disabled={busy === `menu-${m.id}`}>
                        {m.status === "active" ? <PauseCircle className="h-4 w-4" /> : <PlayCircle className="h-4 w-4" />}
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {tab === "log" && (
        <Card className="shadow-sm !pt-0">
          <CardContent className="!pt-5">
            {calls.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No calls logged yet.</p>}
            <div className="space-y-1.5">
              {calls.map((c) => (
                <div key={c.id} className="flex items-center justify-between rounded-lg border px-4 py-3">
                  <div className="flex items-center gap-3">
                    {c.direction === "inbound" ? <PhoneIncoming className="h-4 w-4 text-info" /> : <PhoneOutgoing className="h-4 w-4 text-primary" />}
                    <div>
                      <p className="text-sm font-medium">{c.fromNumber ?? "Unknown"} → {c.toNumber ?? "—"}</p>
                      <p className="text-xs text-muted-foreground">
                        {c.status} · {formatRelative(c.createdAt)}
                        {c.durationSeconds != null && ` · ${c.durationSeconds}s`}
                        {c.recordingConsent && " · recorded (consented)"}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {c.ivrPath.length > 0 && <Badge variant="outline" className="text-[10px]">{c.ivrPath.join(" › ")}</Badge>}
                    {c.ticketId ? (
                      <Link href={`/dashboard/tickets/${c.ticketId}`} className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                        <Ticket className="h-3.5 w-3.5" /> Ticket
                      </Link>
                    ) : canManage ? (
                      <Button size="sm" variant="outline" onClick={() => convertCall(c)} disabled={busy === `convert-${c.id}`}>
                        <Ticket className="h-3.5 w-3.5 mr-1" /> Convert
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
