"use client";

import { useState } from "react";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  Headset,
  List,
  List as MenuIcon,
  Phone,
  PhoneCall,
  PhoneIncoming,
  PhoneOutgoing,
  CellSignalHigh,
  Voicemail,
} from "@phosphor-icons/react/ssr";
import { OverviewPanel } from "./calls/overview-panel";
import { SoftphonePanel } from "./calls/softphone-panel";
import { DialerPanel } from "./calls/dialer-panel";
import { TrunksPanel } from "./calls/trunks-panel";
import { NumbersPanel } from "./calls/numbers-panel";
import { IvrPanel } from "./calls/ivr-panel";
import { VoicemailsPanel } from "./calls/voicemails-panel";
import { CallLogPanel } from "./calls/call-log-panel";
import type {
  CallRow,
  CallTab,
  DepartmentOption,
  MenuRow,
  NumberRow,
  Stats,
  TrunkRow,
} from "./calls/types";

const TABS: { id: CallTab; label: string; icon: typeof Phone }[] = [
  { id: "overview", label: "Overview", icon: Phone },
  { id: "softphone", label: "Softphone", icon: Headset },
  { id: "dialer", label: "Dialer", icon: PhoneCall },
  { id: "trunks", label: "SIP trunks", icon: CellSignalHigh },
  { id: "numbers", label: "Phone numbers", icon: PhoneIncoming },
  { id: "ivr", label: "IVR menus", icon: MenuIcon },
  { id: "voicemails", label: "Voicemails", icon: Voicemail },
  { id: "log", label: "Call log", icon: List },
];

export function CallsManager({
  numbers,
  menus,
  calls,
  trunks,
  stats,
  departments,
  teamMembers,
  canManage,
  encryptionReady,
  tenantSlug,
  twilioConfigured,
}: {
  numbers: NumberRow[];
  menus: MenuRow[];
  calls: CallRow[];
  trunks: TrunkRow[];
  stats: Stats;
  departments: DepartmentOption[];
  teamMembers: { id: string; name: string; email: string }[];
  canManage: boolean;
  encryptionReady: boolean;
  tenantSlug: string;
  twilioConfigured: boolean;
}) {
  const [tab, setTab] = useState<CallTab>("overview");
  const activeTrunks = trunks.filter((t) => t.status === "active");
  const noProvider = !twilioConfigured && activeTrunks.length === 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Call center"
        subtitle="Cloud telephony with Twilio or any Nigerian SIP trunk - dialer, numbers, IVR menus, consented recording and call timelines unified with tickets and chat."
        action={
          <div className="flex flex-wrap items-center gap-1.5">
            {activeTrunks.length > 0 && (
              <Badge
                variant="success"
                className="h-8 border-status-resolved/25 bg-status-resolved-soft px-2.5 text-[10px] text-status-resolved"
              >
                <CellSignalHigh className="mr-1 h-3 w-3" />
                {activeTrunks.length} SIP trunk
                {activeTrunks.length === 1 ? "" : "s"} active
              </Badge>
            )}
            {twilioConfigured ? (
              <Badge
                variant="outline"
                className="h-8 border-status-open/20 bg-status-open-soft px-2.5 text-[10px] text-status-open"
              >
                Twilio ready
              </Badge>
            ) : noProvider ? (
              <Badge
                variant="outline"
                className="h-8 border-status-pending/25 bg-status-pending-soft px-2.5 text-[10px] text-status-pending"
              >
                Telephony not configured
              </Badge>
            ) : null}
          </div>
        }
      />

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
                  : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <Icon className="h-3.5 w-3.5" /> {t.label}
              {t.id === "log" && calls.length > 0 && (
                <span className="rounded-full bg-background/70 px-1.5 text-[10px] font-semibold">
                  {calls.length}
                </span>
              )}
              {t.id === "voicemails" && stats.newVoicemails > 0 && (
                <span className="rounded-full bg-background/70 px-1.5 text-[10px] font-semibold">
                  {stats.newVoicemails}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {tab === "overview" && (
        <OverviewPanel
          stats={stats}
          calls={calls}
          trunks={trunks}
          twilioConfigured={twilioConfigured}
          encryptionReady={encryptionReady}
          onNavigate={setTab}
        />
      )}
      {tab === "softphone" && (
        <SoftphonePanel numbers={numbers} canManage={canManage} />
      )}
      {tab === "dialer" && (
        <DialerPanel
          numbers={numbers}
          trunks={trunks}
          canManage={canManage}
          onNavigate={setTab}
        />
      )}
      {tab === "trunks" && (
        <TrunksPanel
          trunks={trunks}
          canManage={canManage}
          encryptionReady={encryptionReady}
          tenantSlug={tenantSlug}
        />
      )}
      {tab === "numbers" && (
        <NumbersPanel
          numbers={numbers}
          menus={menus}
          trunks={trunks}
          canManage={canManage}
          onNavigate={setTab}
        />
      )}
      {tab === "ivr" && (
        <IvrPanel
          menus={menus}
          departments={departments}
          canManage={canManage}
        />
      )}
      {tab === "voicemails" && <VoicemailsPanel canManage={canManage} />}
      {tab === "log" && (
        <CallLogPanel
          calls={calls}
          menus={menus}
          trunks={trunks}
          departments={departments}
          teamMembers={teamMembers}
          canManage={canManage}
        />
      )}
    </div>
  );
}
