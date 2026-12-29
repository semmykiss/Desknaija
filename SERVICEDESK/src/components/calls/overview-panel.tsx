"use client";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Pulse,
  ArrowRight,
  CalendarDots,
  CheckCircle,
  Headset,
  Key,
  Phone,
  PhoneCall,
  PhoneIncoming,
  PhoneOutgoing,
  ShieldCheck,
  CellSignalHigh,
  Warning,
  Voicemail,
} from "@phosphor-icons/react/ssr";
import {
  callStatusVariant,
  formatDuration,
  type CallRow,
  type CallTab,
  type Stats,
  type TrunkRow,
} from "./types";
import { formatRelative } from "@/lib/utils";

export function OverviewPanel({
  stats,
  calls,
  trunks,
  twilioConfigured,
  encryptionReady,
  onNavigate,
}: {
  stats: Stats;
  calls: CallRow[];
  trunks: TrunkRow[];
  twilioConfigured: boolean;
  encryptionReady: boolean;
  onNavigate: (tab: CallTab) => void;
}) {
  const activeTrunks = trunks.filter((t) => t.status === "active");
  const recent = calls.slice(0, 5);
  const primary = [
    {
      label: "Active numbers",
      value: stats.numbers,
      hint: "Caller IDs receiving calls",
      icon: Phone,
    },
    {
      label: "Active SIP trunks",
      value: stats.trunks,
      hint: "Generic SIP trunks connected",
      icon: CellSignalHigh,
    },
    {
      label: "IVR menus",
      value: stats.menus,
      hint: "Active routing menus",
      icon: PhoneCall,
    },
    {
      label: "Total calls",
      value: stats.calls,
      hint: `${stats.inbound} inbound → ${stats.outbound} outbound`,
      icon: Pulse,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {primary.map((item) => {
          const Icon = item.icon;
          return (
            <Card key={item.label} className="!pt-0">
              <CardContent className="!pt-5">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {item.label}
                  </p>
                  <Icon className="h-4 w-4 text-muted-foreground" />
                </div>
                <p className="mt-1 text-2xl font-semibold">{item.value}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {item.hint}
                </p>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="!pt-0 lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Today at a glance</CardTitle>
            <CardDescription>
              Live call activity across Twilio and SIP trunks.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 pt-2 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border bg-muted/30 px-4 py-3">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <PhoneCall className="h-3.5 w-3.5" /> Live calls
              </div>
              <p className="mt-1 text-xl font-semibold">{stats.activeCalls}</p>
            </div>
            <div className="rounded-lg border bg-muted/30 px-4 py-3">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <CalendarDots className="h-3.5 w-3.5" /> Calls today
              </div>
              <p className="mt-1 text-xl font-semibold">{stats.today}</p>
            </div>
            <div className="rounded-lg border bg-muted/30 px-4 py-3">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <PhoneIncoming className="h-3.5 w-3.5" /> Inbound /{" "}
                <PhoneOutgoing className="h-3.5 w-3.5" /> Outbound
              </div>
              <p className="mt-1 text-xl font-semibold">
                {stats.inbound}{" "}
                <span className="text-sm font-normal text-muted-foreground">
                  / {stats.outbound}
                </span>
              </p>
            </div>
            <div className="rounded-lg border bg-muted/30 px-4 py-3">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Voicemail className="h-3.5 w-3.5" /> Voicemails
              </div>
              <p className="mt-1 text-xl font-semibold">
                {stats.voicemails}{" "}
                <span className="text-sm font-normal text-muted-foreground">
                  · {stats.newVoicemails} new
                </span>
              </p>
            </div>
          </CardContent>
        </Card>

        <Card className="!pt-0">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Telephony readiness</CardTitle>
            <CardDescription>Providers and credential safety.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 pt-2">
            <ReadinessRow
              ok={twilioConfigured}
              label="Twilio"
              detail={
                twilioConfigured
                  ? "Account credentials detected on the server"
                  : "Not configured - add a SIP trunk to go live without Twilio"
              }
            />
            <ReadinessRow
              ok={activeTrunks.length > 0}
              label="SIP trunks"
              detail={
                activeTrunks.length > 0
                  ? `${activeTrunks.length} active → ${activeTrunks.filter((t) => t.gatewayUrl).length} with a bridge`
                  : "Add a generic SIP trunk (Nigeria-friendly)"
              }
            />
            <ReadinessRow
              ok={encryptionReady}
              label="Credential encryption"
              detail={
                encryptionReady
                  ? "APP_ENCRYPTION_KEY is set; SIP passwords are sealed at rest"
                  : "APP_ENCRYPTION_KEY is missing; passwords cannot be stored"
              }
            />
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="!pt-0 lg:col-span-2">
          <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
            <div>
              <CardTitle className="text-sm">Recent calls</CardTitle>
              <CardDescription>Latest inbound and outbound activity.</CardDescription>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onNavigate("log")}
            >
              View call log <ArrowRight className="ml-1 h-3.5 w-3.5" />
            </Button>
          </CardHeader>
          <CardContent className="pt-2">
            {recent.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No calls logged yet. Configure a trunk and place a test call or
                wait for an inbound webhook.
              </p>
            ) : (
              <div className="space-y-1.5">
                {recent.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onNavigate("log")}
                    className="flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors hover:bg-muted/40"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {c.direction === "inbound" ? (
                        <PhoneIncoming className="h-4 w-4 shrink-0 text-info" />
                      ) : (
                        <PhoneOutgoing className="h-4 w-4 shrink-0 text-primary" />
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">
                          {c.fromNumber ?? "Unknown"}{" "}
                          <span className="text-muted-foreground">→</span>{" "}
                          {c.toNumber ?? "-"}
                        </p>
                        <p
                          suppressHydrationWarning
                          className="truncate text-xs text-muted-foreground"
                        >
                          {formatRelative(c.createdAt)}
                          {c.durationSeconds != null &&
                            ` → ${formatDuration(c.durationSeconds)}`}
                        </p>
                      </div>
                    </div>
                    <Badge
                      variant={callStatusVariant(c.status)}
                      size="sm"
                      className="capitalize"
                    >
                      {c.status}
                    </Badge>
                  </button>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card className="!pt-0">
            <CardContent className="!pt-5">
              <div className="flex items-start gap-3">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                <div>
                  <p className="text-sm font-semibold">
                    Consent-first recording
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    Recordings are stored only after the caller explicitly
                    consents. Releasing a recording clears its storage reference
                    while keeping the audit trail.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card className="!pt-0">
            <CardContent className="!pt-5 space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Quick actions
              </p>
              <Button
                size="sm"
                variant="brand"
                className="w-full justify-start"
                onClick={() => onNavigate("dialer")}
              >
                <PhoneCall className="mr-1.5 h-3.5 w-3.5" /> Open dialer
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="w-full justify-start"
                onClick={() => onNavigate("trunks")}
              >
                <CellSignalHigh className="mr-1.5 h-3.5 w-3.5" /> Connect SIP trunk
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="w-full justify-start"
                onClick={() => onNavigate("ivr")}
              >
                <PhoneCall className="mr-1.5 h-3.5 w-3.5" /> Build IVR menu
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="w-full justify-start"
                onClick={() => onNavigate("softphone")}
              >
                <Headset className="mr-1.5 h-3.5 w-3.5" /> Open softphone
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="w-full justify-start"
                onClick={() => onNavigate("voicemails")}
              >
                <Voicemail className="mr-1.5 h-3.5 w-3.5" /> Check voicemails
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function ReadinessRow({
  ok,
  label,
  detail,
}: {
  ok: boolean;
  label: string;
  detail: string;
}) {
  return (
    <div className="flex items-start gap-2.5">
      {ok ? (
        <CheckCircle className="mt-0.5 h-4 w-4 shrink-0 text-success" />
      ) : (
        <Warning className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
      )}
      <div className="min-w-0">
        <p className="text-xs font-semibold">{label}</p>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {detail}
        </p>
      </div>
    </div>
  );
}
