"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import {
  CircleNotch,
  PauseCircle,
  Pencil,
  Phone,
  PlayCircle,
  Plus,
  CellSignalHigh,
  X,
} from "@phosphor-icons/react/ssr";
import {
  formatNairaFromCents,
  providerLabel,
  type CallTab,
  type MenuRow,
  type NumberRow,
  type TrunkRow,
} from "./types";

type NumberFormState = {
  e164: string;
  friendlyName: string;
  provider: "twilio" | "sip_trunk";
  sipTrunkId: string;
  twilioSid: string;
  ivrMenuId: string;
  maxCallsPerHour: string;
  maxCallsPerDay: string;
  monthlySpendCapNaira: string;
  costPerMinuteNaira: string;
};

const EMPTY_FORM: NumberFormState = {
  e164: "",
  friendlyName: "",
  provider: "twilio",
  sipTrunkId: "",
  twilioSid: "",
  ivrMenuId: "",
  maxCallsPerHour: "",
  maxCallsPerDay: "",
  monthlySpendCapNaira: "",
  costPerMinuteNaira: "",
};

function parseLimit(raw: string, label: string, min: number): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < min)
    throw new Error(`${label} must be a whole number of at least ${min}`);
  return n;
}

function parseNairaToCents(
  raw: string,
  label: string,
  opts: { allowEmpty: boolean },
): number | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    if (opts.allowEmpty) return null;
    return 0;
  }
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0)
    throw new Error(`${label} must be a valid amount`);
  return Math.round(n * 100);
}

export function NumbersPanel({
  numbers,
  menus,
  trunks,
  canManage,
  onNavigate,
}: {
  numbers: NumberRow[];
  menus: MenuRow[];
  trunks: TrunkRow[];
  canManage: boolean;
  onNavigate: (tab: CallTab) => void;
}) {
  const router = useRouter();
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<NumberFormState>(EMPTY_FORM);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function set<K extends keyof NumberFormState>(
    key: K,
    value: NumberFormState[K],
  ) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function openCreate() {
    setEditingId(null);
    setForm({
      ...EMPTY_FORM,
      sipTrunkId: trunks.find((t) => t.status === "active")?.id ?? "",
    });
    setError("");
    setNotice("");
    setFormOpen(true);
  }

  function openEdit(n: NumberRow) {
    setEditingId(n.id);
    setForm({
      e164: n.e164,
      friendlyName: n.friendlyName ?? "",
      provider: n.provider === "sip_trunk" ? "sip_trunk" : "twilio",
      sipTrunkId: n.sipTrunkId ?? "",
      twilioSid: n.twilioSid ?? "",
      ivrMenuId: n.ivrMenuId ?? "",
      maxCallsPerHour: n.maxCallsPerHour != null ? String(n.maxCallsPerHour) : "",
      maxCallsPerDay: n.maxCallsPerDay != null ? String(n.maxCallsPerDay) : "",
      monthlySpendCapNaira:
        n.monthlySpendCapCents != null
          ? String(n.monthlySpendCapCents / 100)
          : "",
      costPerMinuteNaira:
        n.costPerMinuteCents > 0 ? String(n.costPerMinuteCents / 100) : "",
    });
    setError("");
    setNotice("");
    setFormOpen(true);
  }

  function closeForm() {
    setFormOpen(false);
    setEditingId(null);
    setForm(EMPTY_FORM);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy("save");
    setError("");
    setNotice("");
    try {
      if (form.provider === "sip_trunk" && !form.sipTrunkId) {
        throw new Error("Select a SIP trunk for this number");
      }
      const payload: Record<string, unknown> = {
        e164: form.e164,
        friendlyName: form.friendlyName.trim() || null,
        provider: form.provider,
        sipTrunkId:
          form.provider === "sip_trunk" ? form.sipTrunkId || null : null,
        twilioSid:
          form.provider === "twilio" ? form.twilioSid.trim() || null : null,
        ivrMenuId: form.ivrMenuId || null,
        maxCallsPerHour: parseLimit(
          form.maxCallsPerHour,
          "Calls per hour",
          1,
        ),
        maxCallsPerDay: parseLimit(form.maxCallsPerDay, "Calls per day", 1),
        monthlySpendCapCents: parseNairaToCents(
          form.monthlySpendCapNaira,
          "Monthly spend cap",
          { allowEmpty: true },
        ),
        costPerMinuteCents:
          parseNairaToCents(form.costPerMinuteNaira, "Cost per minute", {
            allowEmpty: true,
          }) ?? 0,
      };
      await api(
        editingId
          ? `/api/manage/calls/numbers/${editingId}`
          : "/api/manage/calls/numbers",
        { method: editingId ? "PATCH" : "POST", body: payload },
      );
      setNotice(editingId ? "Phone number updated." : "Phone number added.");
      closeForm();
      router.refresh();
    } catch (err: any) {
      setError(err?.message ?? "Could not save phone number");
    } finally {
      setBusy("");
    }
  }

  async function toggle(n: NumberRow) {
    setBusy(`toggle-${n.id}`);
    setError("");
    setNotice("");
    try {
      await api(`/api/manage/calls/numbers/${n.id}`, {
        method: "PATCH",
        body: { status: n.status === "disabled" ? "active" : "disabled" },
      });
      setNotice(
        n.status === "disabled" ? "Number enabled." : "Number disabled.",
      );
      router.refresh();
    } catch (err: any) {
      setError(err?.message ?? "Could not update phone number");
    } finally {
      setBusy("");
    }
  }

  const menuName = (id: string | null) =>
    id ? menus.find((m) => m.id === id)?.name ?? "Unknown menu" : "No IVR menu";
  const trunkName = (id: string | null) =>
    id ? trunks.find((t) => t.id === id)?.name ?? "Missing trunk" : null;
  const activeTrunks = trunks.filter((t) => t.status === "active");

  return (
    <div className="space-y-4">
      <Card className="!pt-0">
        <CardContent className="!pt-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold">Phone numbers</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Assign each DID to Twilio or a generic SIP trunk and choose the
                IVR menu it should answer with.
              </p>
            </div>
            {canManage && (
              <Button size="sm" variant="brand" onClick={openCreate}>
                <Plus className="mr-1 h-3.5 w-3.5" /> Add number
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-lg bg-destructive/10 px-4 py-2.5 text-sm text-destructive">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg bg-success/10 px-4 py-2.5 text-sm text-success">
          {notice}
        </div>
      )}

      {formOpen && canManage && (
        <Card className="!pt-0">
          <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
            <div>
              <CardTitle className="text-base">
                {editingId ? "Edit phone number" : "Add phone number"}
              </CardTitle>
              <CardDescription>
                Local Nigerian numbers such as 08012345678 are accepted and
                stored in E.164 format.
              </CardDescription>
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={closeForm}
              aria-label="Close number form"
            >
              <X className="h-4 w-4" />
            </Button>
          </CardHeader>
          <CardContent>
            <form onSubmit={submit} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="num-e164">Phone number</Label>
                  <Input
                    id="num-e164"
                    required
                    value={form.e164}
                    onChange={(e) => set("e164", e.target.value)}
                    placeholder="08012345678 or +2348012345678"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="num-name">Friendly name</Label>
                  <Input
                    id="num-name"
                    value={form.friendlyName}
                    onChange={(e) => set("friendlyName", e.target.value)}
                    placeholder="Lagos support line"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="num-provider">Provider</Label>
                  <select
                    id="num-provider"
                    value={form.provider}
                    onChange={(e) =>
                      set(
                        "provider",
                        e.target.value as "twilio" | "sip_trunk",
                      )
                    }
                    className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                  >
                    <option value="twilio">Twilio</option>
                    <option value="sip_trunk">SIP trunk (generic)</option>
                  </select>
                </div>
                {form.provider === "sip_trunk" ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="num-trunk">SIP trunk</Label>
                    <select
                      id="num-trunk"
                      required
                      value={form.sipTrunkId}
                      onChange={(e) => set("sipTrunkId", e.target.value)}
                      className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                    >
                      <option value="">Select a SIP trunk</option>
                      {trunks.map((t) => (
                        <option
                          key={t.id}
                          value={t.id}
                          disabled={t.status === "disabled"}
                        >
                          {t.name}
                          {t.status === "disabled" ? " (disabled)" : ""}
                        </option>
                      ))}
                    </select>
                    {activeTrunks.length === 0 && (
                      <p className="text-xs text-warning">
                        No active SIP trunk yet.{" "}
                        <button
                          type="button"
                          className="font-semibold underline underline-offset-2"
                          onClick={() => {
                            closeForm();
                            onNavigate("trunks");
                          }}
                        >
                          Add one first
                        </button>
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Label htmlFor="num-sid">
                      Twilio number SID (optional)
                    </Label>
                    <Input
                      id="num-sid"
                      value={form.twilioSid}
                      onChange={(e) => set("twilioSid", e.target.value)}
                      placeholder="PN..."
                    />
                  </div>
                )}
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="num-ivr">Inbound IVR menu</Label>
                  <select
                    id="num-ivr"
                    value={form.ivrMenuId}
                    onChange={(e) => set("ivrMenuId", e.target.value)}
                    className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                  >
                    <option value="">No menu (simple answer)</option>
                    {menus.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                        {m.status === "disabled" ? " (disabled)" : ""}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2.5 rounded-lg border bg-muted/30 p-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Outbound guardrails
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    Optional per-number limits. Leave blank for unlimited. Spend
                    caps use the cost per minute below and block calls before
                    the cap is crossed.
                  </p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="num-max-hour">Calls per hour</Label>
                    <Input
                      id="num-max-hour"
                      inputMode="numeric"
                      value={form.maxCallsPerHour}
                      onChange={(e) => set("maxCallsPerHour", e.target.value)}
                      placeholder="Unlimited"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="num-max-day">Calls per day</Label>
                    <Input
                      id="num-max-day"
                      inputMode="numeric"
                      value={form.maxCallsPerDay}
                      onChange={(e) => set("maxCallsPerDay", e.target.value)}
                      placeholder="Unlimited"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="num-spend-cap">
                      Monthly spend cap (₦)
                    </Label>
                    <Input
                      id="num-spend-cap"
                      inputMode="decimal"
                      value={form.monthlySpendCapNaira}
                      onChange={(e) =>
                        set("monthlySpendCapNaira", e.target.value)
                      }
                      placeholder="Unlimited"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="num-cost-min">Cost per minute (₦)</Label>
                    <Input
                      id="num-cost-min"
                      inputMode="decimal"
                      value={form.costPerMinuteNaira}
                      onChange={(e) => set("costPerMinuteNaira", e.target.value)}
                      placeholder="0.00"
                    />
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="submit"
                  size="sm"
                  variant="brand"
                  disabled={busy === "save"}
                >
                  {busy === "save" ? (
                    <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    "Save number"
                  )}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={closeForm}
                >
                  Cancel
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <div className="space-y-2">
        {numbers.length === 0 && (
          <Card className="!pt-0">
            <CardContent className="!pt-10 !pb-10 text-center">
              <Phone className="mx-auto h-6 w-6 text-muted-foreground" />
              <p className="mt-2 text-sm font-medium">No phone numbers yet</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Add a Twilio number or a DID from your Nigerian SIP trunk to
                start receiving calls.
              </p>
            </CardContent>
          </Card>
        )}
        {numbers.map((n) => (
          <div
            key={n.id}
            className="flex flex-col gap-3 rounded-xl border bg-card px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex min-w-0 items-start gap-3">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                {n.provider === "sip_trunk" ? (
                  <CellSignalHigh className="h-4 w-4" />
                ) : (
                  <Phone className="h-4 w-4" />
                )}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  {n.e164}
                  {n.friendlyName && (
                    <span className="font-normal text-muted-foreground">
                      {" "}
                      - {n.friendlyName}
                    </span>
                  )}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  <Badge
                    variant={
                      n.provider === "sip_trunk" ? "info" : "secondary"
                    }
                    size="sm"
                  >
                    {providerLabel(n.provider)}
                  </Badge>
                  {n.provider === "sip_trunk" && n.sipTrunkId && (
                    <span>{trunkName(n.sipTrunkId)}</span>
                  )}
                  {n.provider === "twilio" && n.twilioSid && (
                    <span>{n.twilioSid}</span>
                  )}
                  <span>{menuName(n.ivrMenuId)}</span>
                </div>
                {(n.maxCallsPerHour != null ||
                  n.maxCallsPerDay != null ||
                  n.monthlySpendCapCents != null ||
                  n.costPerMinuteCents > 0) && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {n.maxCallsPerHour != null && (
                      <Badge variant="outline" size="sm" className="font-normal">
                        ≤ {n.maxCallsPerHour}/hr
                      </Badge>
                    )}
                    {n.maxCallsPerDay != null && (
                      <Badge variant="outline" size="sm" className="font-normal">
                        ≤ {n.maxCallsPerDay}/day
                      </Badge>
                    )}
                    {n.monthlySpendCapCents != null && (
                      <Badge variant="outline" size="sm" className="font-normal">
                        Cap {formatNairaFromCents(n.monthlySpendCapCents)}/mo
                      </Badge>
                    )}
                    {n.costPerMinuteCents > 0 && (
                      <Badge variant="outline" size="sm" className="font-normal">
                        {formatNairaFromCents(n.costPerMinuteCents)}/min
                      </Badge>
                    )}
                  </div>
                )}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Badge
                variant={n.status === "active" ? "success" : "secondary"}
                size="sm"
              >
                {n.status}
              </Badge>
              {canManage && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => openEdit(n)}
                  >
                    <Pencil className="mr-1 h-3.5 w-3.5" /> Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => toggle(n)}
                    disabled={busy === `toggle-${n.id}`}
                    title={
                      n.status === "active"
                        ? "Disable phone number"
                        : "Enable phone number"
                    }
                  >
                    {busy === `toggle-${n.id}` ? (
                      <CircleNotch className="h-4 w-4 animate-spin" />
                    ) : n.status === "active" ? (
                      <PauseCircle className="h-4 w-4" />
                    ) : (
                      <PlayCircle className="h-4 w-4" />
                    )}
                  </Button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
