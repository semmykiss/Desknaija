"use client";

import { useEffect, useMemo, useState } from "react";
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
import { cn } from "@/lib/utils";
import {
  CheckCircle,
  CircleNotch,
  PhoneCall,
  PhoneOutgoing,
  CellSignalHigh,
  Warning,
} from "@phosphor-icons/react/ssr";
import {
  callStatusVariant,
  providerLabel,
  type CallTab,
  type NumberRow,
  type TrunkRow,
} from "./types";

type DialResult = {
  callSid: string;
  status: string;
  provider: string;
  from: string;
  to: string;
  trunkId?: string;
};

const KEYS = [
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "*",
  "0",
  "#",
];

export function DialerPanel({
  numbers,
  trunks,
  canManage,
  onNavigate,
}: {
  numbers: NumberRow[];
  trunks: TrunkRow[];
  canManage: boolean;
  onNavigate: (tab: CallTab) => void;
}) {
  const router = useRouter();
  const activeNumbers = useMemo(
    () => numbers.filter((n) => n.status === "active"),
    [numbers],
  );
  const [numberId, setNumberId] = useState(activeNumbers[0]?.id ?? "");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<DialResult | null>(null);

  useEffect(() => {
    if (!numberId && activeNumbers.length > 0)
      setNumberId(activeNumbers[0].id);
  }, [activeNumbers, numberId]);

  const selected = activeNumbers.find((n) => n.id === numberId) ?? null;
  const trunk = selected?.sipTrunkId
    ? trunks.find((t) => t.id === selected.sipTrunkId) ?? null
    : null;
  const bridgeMissing =
    selected?.provider === "sip_trunk" && (!trunk || !trunk.gatewayUrl);
  const trunkDisabled = trunk?.status === "disabled";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!numberId) {
      setError("Add and enable a phone number before dialing.");
      return;
    }
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const data = await api<DialResult>("/api/manage/calls/dial", {
        method: "POST",
        body: { phoneNumberId: numberId, to },
      });
      setResult(data);
      setTo("");
      router.refresh();
    } catch (err: any) {
      setError(err?.message ?? "Could not place the call");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-5">
      <Card className="!pt-0 lg:col-span-3">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <PhoneOutgoing className="h-4 w-4 text-primary" /> Web dialer
          </CardTitle>
          <CardDescription>
            Place an outbound call through the provider assigned to the caller
            ID you select. Nigerian local numbers like 08012345678 are
            converted to +234 automatically.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!canManage ? (
            <p className="rounded-lg border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
              You need the call.manage permission to place calls.
            </p>
          ) : activeNumbers.length === 0 ? (
            <div className="rounded-lg border border-dashed px-4 py-6 text-center">
              <PhoneCall className="mx-auto h-5 w-5 text-muted-foreground" />
              <p className="mt-2 text-sm font-medium">
                No active caller ID yet
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Add a Twilio or SIP trunk phone number first.
              </p>
              <Button
                size="sm"
                variant="brand"
                className="mt-3"
                onClick={() => onNavigate("numbers")}
              >
                Add phone number
              </Button>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="dial-from">Call from</Label>
                <select
                  id="dial-from"
                  value={numberId}
                  onChange={(e) => setNumberId(e.target.value)}
                  className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                >
                  {activeNumbers.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.e164} - {providerLabel(n.provider)}
                      {n.friendlyName ? ` - ${n.friendlyName}` : ""}
                    </option>
                  ))}
                </select>
                {selected && (
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <Badge
                      variant={
                        selected.provider === "sip_trunk" ? "info" : "secondary"
                      }
                      size="sm"
                    >
                      {providerLabel(selected.provider)}
                    </Badge>
                    {trunk && <span>Trunk: {trunk.name}</span>}
                    {trunk && (
                      <span>
                        {trunk.sipServer}:{trunk.sipPort}/{trunk.transport}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {bridgeMissing && (
                <div className="flex items-start gap-2 rounded-lg border border-warning/25 bg-warning/10 px-3 py-2.5 text-xs text-warning">
                  <Warning className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <p>
                    This SIP trunk has no HTTP SIP bridge URL, so outbound
                    calls cannot be originated yet. Inbound webhooks and IVR
                    routing still work.{" "}
                    <button
                      type="button"
                      className="font-semibold underline underline-offset-2"
                      onClick={() => onNavigate("trunks")}
                    >
                      Configure bridge
                    </button>
                  </p>
                </div>
              )}
              {trunkDisabled && (
                <p className="rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  The SIP trunk for this number is disabled. Enable it in SIP
                  trunks before dialing.
                </p>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="dial-to">Destination number</Label>
                <Input
                  id="dial-to"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  placeholder="08012345678 or +2348012345678"
                  inputMode="tel"
                  autoComplete="off"
                  required
                />
                <p className="text-xs text-muted-foreground">
                  Use a local Nigerian number or full international format.
                </p>
              </div>

              <div className="grid max-w-xs grid-cols-3 gap-1.5">
                {KEYS.map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTo((v) => `${v}${key}`)}
                    className="rounded-lg border bg-muted/40 py-2 text-sm font-medium transition-colors hover:bg-muted"
                    aria-label={`Add ${key} to destination`}
                  >
                    {key}
                  </button>
                ))}
              </div>

              {error && (
                <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {error}
                </p>
              )}

              <Button
                type="submit"
                variant="brand"
                disabled={busy || bridgeMissing || trunkDisabled}
              >
                {busy ? (
                  <CircleNotch className="h-4 w-4 animate-spin" />
                ) : (
                  <PhoneCall className="h-4 w-4" />
                )}
                Place call
              </Button>
            </form>
          )}

          {result && (
            <div className="rounded-lg border border-success/25 bg-success/10 p-4">
              <div className="flex items-start gap-2.5">
                <CheckCircle className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-semibold">Call submitted</p>
                  <p className="text-xs text-muted-foreground">
                    {result.from} to {result.to} via{" "}
                    {providerLabel(result.provider)}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Badge
                      variant={callStatusVariant(result.status)}
                      size="sm"
                      className="capitalize"
                    >
                      {result.status}
                    </Badge>
                    <code className="rounded bg-background/70 px-1.5 py-0.5 text-[11px]">
                      {result.callSid}
                    </code>
                  </div>
                  <div className="pt-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => onNavigate("log")}
                    >
                      Open call log
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="space-y-4 lg:col-span-2">
        <Card className="!pt-0">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">How outbound routing works</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 pt-2 text-xs leading-relaxed text-muted-foreground">
            <div className="flex items-start gap-2.5">
              <Badge variant="secondary" size="sm" className="mt-0.5">
                Twilio
              </Badge>
              <p>
                Numbers on the Twilio provider are dialed with the server-side
                Twilio account credentials.
              </p>
            </div>
            <div className="flex items-start gap-2.5">
              <Badge variant="info" size="sm" className="mt-0.5">
                SIP trunk
              </Badge>
              <p>
                Numbers on a SIP trunk are originated through the trunk&apos;s
                HTTP SIP bridge (FreeSWITCH, Asterisk, Kamailio, or your ITSP
                adapter). The bridge sends call lifecycle events back to
                DeskNaija.
              </p>
            </div>
            <div className="flex items-start gap-2.5">
              <CellSignalHigh className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
              <p>
                Inbound calls are matched to the DID under Phone numbers and
                routed to its IVR menu automatically.
              </p>
            </div>
          </CardContent>
        </Card>

        <Card className="!pt-0">
          <CardContent className="!pt-5 space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Provider status
            </p>
            <div className="flex items-center justify-between text-sm">
              <span>Active caller IDs</span>
              <span className="font-semibold">{activeNumbers.length}</span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span>SIP trunks with bridge</span>
              <span className="font-semibold">
                {
                  trunks.filter((t) => t.status === "active" && t.gatewayUrl)
                    .length
                }
              </span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span>Encrypted credentials</span>
              <span className="font-semibold">
                {trunks.filter((t) => t.hasAuthPassword || t.hasGatewaySecret)
                  .length}
              </span>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
