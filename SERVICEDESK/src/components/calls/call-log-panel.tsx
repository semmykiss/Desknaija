"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api } from "@/lib/api-client";
import { formatRelative } from "@/lib/utils";
import {
  Clock,
  FileText,
  Hash,
  CircleNotch,
  Microphone,
  MicrophoneSlash,
  Pause,
  PhoneCall,
  PhoneTransfer,
  PhoneIncoming,
  PhoneSlash,
  PhoneOutgoing,
  Play,
  ArrowsClockwise,
  MagnifyingGlass,
  Note,
  Ticket,
  Trash,
  Warning,
  User,
  Users,
  Voicemail,
} from "@phosphor-icons/react/ssr";
import {
  DISPOSITIONS,
  callStatusVariant,
  formatDuration,
  isTerminalCallStatus,
  providerLabel,
  type CallDetail,
  type CallEventRow,
  type CallRow,
  type DepartmentOption,
  type MenuRow,
  type TrunkRow,
} from "./types";

type TeamMember = { id: string; name: string; email: string };

type ActionMode = "transfer" | "conference" | "dtmf" | null;

export function CallLogPanel({
  calls,
  menus,
  trunks,
  departments,
  teamMembers,
  canManage,
}: {
  calls: CallRow[];
  menus: MenuRow[];
  trunks: TrunkRow[];
  departments: DepartmentOption[];
  teamMembers: TeamMember[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [direction, setDirection] = useState("");
  const [status, setStatus] = useState("");
  const [selectedSid, setSelectedSid] = useState<string | null>(null);
  const [detail, setDetail] = useState<CallDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return calls.filter((c) => {
      if (direction && c.direction !== direction) return false;
      if (status && c.status.toLowerCase() !== status) return false;
      if (!q) return true;
      return [
        c.fromNumber ?? "",
        c.toNumber ?? "",
        c.callSid,
        c.status,
        c.disposition ?? "",
        c.notes ?? "",
        (c.ivrPath ?? []).join(" "),
      ]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [calls, query, direction, status]);

  const loadDetail = useCallback(async (callSid: string) => {
    setDetailLoading(true);
    setDetailError("");
    try {
      const data = await api<{ row: CallDetail }>(
        `/api/manage/calls/${encodeURIComponent(callSid)}`,
      );
      setDetail(data.row);
    } catch (err: any) {
      setDetailError(err?.message ?? "Could not load call details");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedSid) {
      setDetail(null);
      void loadDetail(selectedSid);
    } else {
      setDetail(null);
      setDetailError("");
    }
  }, [selectedSid, loadDetail]);

  const refreshAll = useCallback(
    async (callSid: string) => {
      await loadDetail(callSid);
      router.refresh();
    },
    [loadDetail, router],
  );

  const statusOptions = useMemo(() => {
    const set = new Set(calls.map((c) => c.status.toLowerCase()));
    return Array.from(set).sort();
  }, [calls]);

  return (
    <div className="space-y-4">
      <Card className="!pt-0">
        <CardContent className="!pt-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-sm font-semibold">Call log</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Every inbound and outbound call across Twilio and SIP trunks,
                with notes, dispositions, timelines, consented recordings and
                ticket conversion.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <MagnifyingGlass className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search number, SID, notes..."
                  className="h-9 w-56 pl-8"
                  aria-label="Search calls"
                />
              </div>
              <select
                value={direction}
                onChange={(e) => setDirection(e.target.value)}
                className="h-9 rounded-lg border border-input bg-background px-2.5 text-sm"
                aria-label="Filter by direction"
              >
                <option value="">All directions</option>
                <option value="inbound">Inbound</option>
                <option value="outbound">Outbound</option>
              </select>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="h-9 rounded-lg border border-input bg-background px-2.5 text-sm"
                aria-label="Filter by status"
              >
                <option value="">All statuses</option>
                {statusOptions.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              {canManage && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => router.refresh()}
                >
                  <ArrowsClockwise className="mr-1 h-3.5 w-3.5" /> Refresh
                </Button>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {calls.length === 0 ? (
        <Card className="!pt-0">
          <CardContent className="!pt-10 !pb-10 text-center">
            <PhoneCall className="mx-auto h-6 w-6 text-muted-foreground" />
            <p className="mt-2 text-sm font-medium">No calls logged yet</p>
            <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
              Place a call from the Dialer, or send an inbound event from your
              SIP bridge to the trunk webhook to see calls appear here.
            </p>
          </CardContent>
        </Card>
      ) : filtered.length === 0 ? (
        <Card className="!pt-0">
          <CardContent className="!pt-8 !pb-8 text-center text-sm text-muted-foreground">
            No calls match the current filters.
          </CardContent>
        </Card>
      ) : (
        <Card className="!pt-0 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-4 py-2.5 font-semibold">Call</th>
                  <th className="px-4 py-2.5 font-semibold">Route</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                  <th className="px-4 py-2.5 font-semibold">Disposition</th>
                  <th className="px-4 py-2.5 font-semibold">Duration</th>
                  <th className="px-4 py-2.5 font-semibold">When</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => (
                  <tr
                    key={c.id}
                    onClick={() => setSelectedSid(c.callSid)}
                    className="cursor-pointer border-b last:border-b-0 transition-colors hover:bg-muted/40"
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        {c.direction === "inbound" ? (
                          <PhoneIncoming className="h-4 w-4 shrink-0 text-info" />
                        ) : (
                          <PhoneOutgoing className="h-4 w-4 shrink-0 text-primary" />
                        )}
                        <div className="min-w-0">
                          <p className="truncate font-medium">
                            {c.direction === "inbound"
                              ? c.fromNumber ?? "Unknown"
                              : c.toNumber ?? "Unknown"}
                          </p>
                          <p className="truncate text-xs text-muted-foreground">
                            {c.direction === "inbound"
                              ? `to ${c.toNumber ?? "-"}`
                              : `from ${c.fromNumber ?? "-"}`}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline" size="sm">
                          {providerFromCall(c)}
                        </Badge>
                        {c.ivrPath?.length > 0 && (
                          <span className="text-xs text-muted-foreground">
                            IVR {c.ivrPath.join(" › ")}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge
                        variant={callStatusVariant(c.status)}
                        size="sm"
                        className="capitalize"
                      >
                        {c.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {c.disposition
                        ? DISPOSITIONS.find((d) => d.value === c.disposition)
                            ?.label ?? c.disposition
                        : "—"}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {formatDuration(c.durationSeconds)}
                    </td>
                    <td
                      suppressHydrationWarning
                      className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground"
                    >
                      {formatRelative(c.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="border-t bg-muted/20 px-4 py-2 text-[11px] text-muted-foreground">
            Showing {filtered.length} of {calls.length} calls. Click a row to
            open the call timeline.
          </div>
        </Card>
      )}

      <Dialog
        open={Boolean(selectedSid)}
        onOpenChange={(open) => {
          if (!open) setSelectedSid(null);
        }}
      >
        <DialogContent className="max-w-3xl">
          {detailLoading && !detail ? (
            <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
              <CircleNotch className="h-4 w-4 animate-spin" /> Loading call…
            </div>
          ) : detailError && !detail ? (
            <div className="space-y-3 py-6">
              <p className="text-sm text-destructive">{detailError}</p>
              {selectedSid && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => loadDetail(selectedSid)}
                >
                  Try again
                </Button>
              )}
            </div>
          ) : detail ? (
            <CallDetailView
              detail={detail}
              menus={menus}
              trunks={trunks}
              departments={departments}
              teamMembers={teamMembers}
              canManage={canManage}
              onChanged={() => refreshAll(detail.callSid)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function providerFromCall(call: CallRow): string {
  const provider = call.metadata?.provider;
  if (typeof provider === "string") return providerLabel(provider);
  return call.trunkId ? "SIP trunk" : "Twilio";
}

function CallDetailView({
  detail,
  menus,
  trunks,
  departments,
  teamMembers,
  canManage,
  onChanged,
}: {
  detail: CallDetail;
  menus: MenuRow[];
  trunks: TrunkRow[];
  departments: DepartmentOption[];
  teamMembers: TeamMember[];
  canManage: boolean;
  onChanged: () => Promise<void>;
}) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [disposition, setDisposition] = useState(detail.disposition ?? "");
  const [handledBy, setHandledBy] = useState(detail.handledBy ?? "");
  const [notes, setNotes] = useState(detail.notes ?? "");
  const [actionMode, setActionMode] = useState<ActionMode>(null);
  const [actionValue, setActionValue] = useState("");
  const [ticketSubject, setTicketSubject] = useState(
    `Call from ${detail.fromNumber ?? "unknown caller"}`,
  );
  const [ticketDepartment, setTicketDepartment] = useState("");
  const [ticketBody, setTicketBody] = useState("");

  useEffect(() => {
    setDisposition(detail.disposition ?? "");
    setHandledBy(detail.handledBy ?? "");
    setNotes(detail.notes ?? "");
    setActionMode(null);
    setActionValue("");
  }, [detail.callSid, detail.updatedAt]);

  const trunk = detail.trunkId
    ? trunks.find((t) => t.id === detail.trunkId) ?? null
    : null;
  const menu = detail.ivrMenuId
    ? menus.find((m) => m.id === detail.ivrMenuId) ?? null
    : null;
  const terminal = isTerminalCallStatus(detail.status);
  const bridgeReady = Boolean(detail.trunkId && trunk?.gatewayUrl);
  const held = Boolean(detail.metadata?.held);
  const muted = Boolean(detail.metadata?.muted);
  const metadataEntries = Object.entries(detail.metadata ?? {}).filter(
    ([, v]) => v !== null && v !== undefined && typeof v !== "object",
  );

  async function run(
    key: string,
    fn: () => Promise<unknown>,
    success: string,
  ) {
    setBusy(key);
    setError("");
    setNotice("");
    try {
      await fn();
      setNotice(success);
      await onChanged();
    } catch (err: any) {
      setError(err?.message ?? "Request failed");
    } finally {
      setBusy("");
    }
  }

  function saveDetails(e: React.FormEvent) {
    e.preventDefault();
    void run(
      "save",
      () =>
        api(`/api/manage/calls/${encodeURIComponent(detail.callSid)}`, {
          method: "PATCH",
          body: {
            disposition: disposition || null,
            handledBy: handledBy || null,
            notes: notes.trim() ? notes : null,
          },
        }),
      "Call details saved.",
    );
  }

  function runAction(
    action: "hangup" | "hold" | "resume" | "mute" | "unmute",
  ) {
    void run(
      action,
      () =>
        api(
          `/api/manage/calls/${encodeURIComponent(detail.callSid)}/actions`,
          { method: "POST", body: { action } },
        ),
      action === "hangup"
        ? "Call ended."
        : action === "hold"
          ? "Call held."
          : action === "resume"
            ? "Call resumed."
            : action === "mute"
              ? "Call muted."
              : "Call unmuted.",
    );
  }

  function submitAction(e: React.FormEvent) {
    e.preventDefault();
    if (!actionMode) return;
    const payload: Record<string, string> = { action: actionMode };
    if (actionMode === "dtmf") payload.digits = actionValue.trim();
    else payload.target = actionValue.trim();
    void run(
      actionMode,
      () =>
        api(
          `/api/manage/calls/${encodeURIComponent(detail.callSid)}/actions`,
          { method: "POST", body: payload },
        ),
      actionMode === "transfer"
        ? "Transfer requested."
        : actionMode === "conference"
          ? "Conference requested."
          : "DTMF tones sent.",
    ).then(() => {
      setActionMode(null);
      setActionValue("");
    });
  }

  function convertTicket(e: React.FormEvent) {
    e.preventDefault();
    void run(
      "ticket",
      () =>
        api(`/api/manage/calls/${encodeURIComponent(detail.callSid)}/ticket`, {
          method: "POST",
          body: {
            subject: ticketSubject.trim() || undefined,
            body: ticketBody.trim() || undefined,
            departmentId: ticketDepartment || null,
          },
        }),
      "Ticket created from call.",
    );
  }

  function releaseRecording(recordingSid: string) {
    if (
      !window.confirm(
        "Release this recording? Its storage reference is cleared while the audit history remains.",
      )
    )
      return;
    void run(
      `release-${recordingSid}`,
      () =>
        api(`/api/manage/calls/recordings/${encodeURIComponent(recordingSid)}`, {
          method: "DELETE",
        }),
      "Recording released.",
    );
  }

  return (
    <div className="space-y-5">
      <DialogHeader>
        <DialogTitle className="flex flex-wrap items-center gap-2 pr-8">
          {detail.direction === "inbound" ? "Inbound call" : "Outbound call"}
          <Badge
            variant={callStatusVariant(detail.status)}
            size="sm"
            className="capitalize"
          >
            {detail.status}
          </Badge>
          {detail.recordingConsent && (
            <Badge variant="success" size="sm">
              Recording consented
            </Badge>
          )}
        </DialogTitle>
        <DialogDescription>
          <span className="font-mono">{detail.callSid}</span>
        </DialogDescription>
      </DialogHeader>

      {error && (
        <div className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <Warning className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="rounded-lg bg-success/10 px-3 py-2 text-sm text-success">
          {notice}
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        <InfoCell
          icon={<PhoneCall className="h-3.5 w-3.5" />}
          label="From"
          value={detail.fromNumber ?? "Unknown"}
        />
        <InfoCell
          icon={<PhoneCall className="h-3.5 w-3.5" />}
          label="To"
          value={detail.toNumber ?? "Unknown"}
        />
        <InfoCell
          icon={<Clock className="h-3.5 w-3.5" />}
          label="Duration"
          value={formatDuration(detail.durationSeconds)}
        />
        <InfoCell
          icon={<Hash className="h-3.5 w-3.5" />}
          label="Provider"
          value={
            providerFromCall(detail) +
            (trunk ? ` · ${trunk.name}` : "") +
            (menu ? ` · IVR: ${menu.name}` : "")
          }
        />
        <InfoCell
          icon={<Clock className="h-3.5 w-3.5" />}
          label="Started"
          value={new Date(detail.createdAt).toLocaleString()}
        />
        <InfoCell
          icon={<Clock className="h-3.5 w-3.5" />}
          label="Ended"
          value={
            detail.endedAt
              ? new Date(detail.endedAt).toLocaleString()
              : terminal
                ? "—"
                : "Still active"
          }
        />
      </div>

      {(detail.ivrPath?.length > 0 || metadataEntries.length > 0) && (
        <div className="flex flex-wrap gap-1.5">
          {detail.ivrPath?.length > 0 && (
            <Badge variant="outline" size="sm" className="font-normal">
              IVR path: {detail.ivrPath.join(" › ")}
            </Badge>
          )}
          {metadataEntries.map(([k, v]) => (
            <Badge
              key={k}
              variant="secondary"
              size="sm"
              className="font-normal"
            >
              {k}: {String(v)}
            </Badge>
          ))}
        </div>
      )}

      {canManage && !terminal && (
        <div className="space-y-2.5 rounded-lg border bg-muted/30 p-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Live call controls
          </p>
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="sm"
              variant="destructive"
              onClick={() => runAction("hangup")}
              disabled={Boolean(busy)}
            >
              {busy === "hangup" ? (
                <CircleNotch className="mr-1 h-3.5 w-3.5 animate-spin" />
              ) : (
                <PhoneSlash className="mr-1 h-3.5 w-3.5" />
              )}
              Hang up
            </Button>
            {bridgeReady ? (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => runAction(held ? "resume" : "hold")}
                  disabled={Boolean(busy)}
                >
                  {held ? (
                    <Play className="mr-1 h-3.5 w-3.5" />
                  ) : (
                    <Pause className="mr-1 h-3.5 w-3.5" />
                  )}
                  {held ? "Resume" : "Hold"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => runAction(muted ? "unmute" : "mute")}
                  disabled={Boolean(busy)}
                >
                  {muted ? (
                    <Microphone className="mr-1 h-3.5 w-3.5" />
                  ) : (
                    <MicrophoneSlash className="mr-1 h-3.5 w-3.5" />
                  )}
                  {muted ? "Unmute" : "Mute"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setActionMode("transfer");
                    setActionValue("");
                  }}
                  disabled={Boolean(busy)}
                >
                  <PhoneTransfer className="mr-1 h-3.5 w-3.5" /> Transfer
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setActionMode("conference");
                    setActionValue("");
                  }}
                  disabled={Boolean(busy)}
                >
                  <Users className="mr-1 h-3.5 w-3.5" /> Conference
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setActionMode("dtmf");
                    setActionValue("");
                  }}
                  disabled={Boolean(busy)}
                >
                  <Hash className="mr-1 h-3.5 w-3.5" /> DTMF
                </Button>
              </>
            ) : (
              <span className="self-center text-[11px] text-muted-foreground">
                Hold, mute, transfer, conference and DTMF need a SIP bridge on
                the trunk.
              </span>
            )}
          </div>
          {actionMode && (
            <form onSubmit={submitAction} className="flex flex-wrap items-end gap-2">
              <div className="min-w-[200px] flex-1 space-y-1">
                <Label htmlFor="call-action-value" className="text-xs">
                  {actionMode === "transfer"
                    ? "Transfer to number or sip: address"
                    : actionMode === "conference"
                      ? "Conference in number or sip: address"
                      : "DTMF digits (0-9, * and #)"}
                </Label>
                <Input
                  id="call-action-value"
                  required
                  value={actionValue}
                  onChange={(e) => setActionValue(e.target.value)}
                  placeholder={
                    actionMode === "dtmf"
                      ? "e.g. 1234#"
                      : "08012345678 or sip:agent@provider.ng"
                  }
                />
              </div>
              <Button size="sm" type="submit" variant="brand" disabled={Boolean(busy)}>
                {busy === actionMode && (
                  <CircleNotch className="mr-1 h-3.5 w-3.5 animate-spin" />
                )}
                Send
              </Button>
              <Button
                size="sm"
                type="button"
                variant="ghost"
                onClick={() => {
                  setActionMode(null);
                  setActionValue("");
                }}
              >
                Cancel
              </Button>
            </form>
          )}
        </div>
      )}

      {canManage && (
        <form
          onSubmit={saveDetails}
          className="space-y-3 rounded-lg border p-3"
        >
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <Note className="h-3.5 w-3.5" /> Disposition, owner and notes
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="call-disposition" className="text-xs">
                Disposition
              </Label>
              <select
                id="call-disposition"
                value={disposition}
                onChange={(e) => setDisposition(e.target.value)}
                className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm"
              >
                <option value="">Not set</option>
                {DISPOSITIONS.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="call-owner" className="text-xs">
                Handled by
              </Label>
              <select
                id="call-owner"
                value={handledBy}
                onChange={(e) => setHandledBy(e.target.value)}
                className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm"
              >
                <option value="">Unassigned</option>
                {teamMembers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="call-notes" className="text-xs">
              Notes
            </Label>
            <textarea
              id="call-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              placeholder="What did the caller need? Capture follow-up actions here."
              className="w-full rounded-lg border border-input bg-secondary/40 px-3 py-2 text-sm"
            />
          </div>
          <Button size="sm" type="submit" variant="brand" disabled={busy === "save"}>
            {busy === "save" ? (
              <CircleNotch className="mr-1 h-3.5 w-3.5 animate-spin" />
            ) : null}
            Save call details
          </Button>
        </form>
      )}

      {detail.voicemail && (
        <div className="space-y-2.5">
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <Voicemail className="h-3.5 w-3.5" /> Voicemail
          </p>
          <div className="space-y-2 rounded-lg border px-3 py-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium">
                {detail.voicemail.fromNumber ?? detail.fromNumber ?? "Caller"}
                {detail.voicemail.durationSeconds != null
                  ? ` · ${formatDuration(detail.voicemail.durationSeconds)}`
                  : ""}
              </p>
              <Badge
                variant={
                  detail.voicemail.transcriptStatus === "completed"
                    ? "success"
                    : detail.voicemail.transcriptStatus === "failed"
                      ? "destructive"
                      : detail.voicemail.transcriptStatus === "unavailable"
                        ? "warning"
                        : "info"
                }
                size="sm"
              >
                {detail.voicemail.transcriptStatus === "completed"
                  ? "Transcribed"
                  : detail.voicemail.transcriptStatus}
              </Badge>
            </div>
            {detail.voicemail.hasRecording && (
              <audio
                controls
                preload="none"
                src={`/api/manage/calls/voicemails/${detail.voicemail.id}/media`}
                className="h-8 w-full"
              />
            )}
            {detail.voicemail.transcript ? (
              <p className="whitespace-pre-wrap rounded-md border border-dashed bg-muted/20 px-2.5 py-2 leading-relaxed">
                {detail.voicemail.transcript}
              </p>
            ) : (
              <p className="text-muted-foreground">
                Open the Voicemails tab to manage or transcribe this message.
              </p>
            )}
          </div>
        </div>
      )}

      <div className="space-y-2.5">
        <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          <Microphone className="h-3.5 w-3.5" /> Recordings
        </p>
        {detail.recordings.length === 0 ? (
          <p className="rounded-lg border border-dashed px-3 py-3 text-xs text-muted-foreground">
            No consented recording attached to this call.
          </p>
        ) : (
          <div className="space-y-1.5">
            {detail.recordings.map((r) => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium">{r.recordingSid}</p>
                  <p className="text-muted-foreground">
                    {formatDuration(r.durationSeconds)} ·{" "}
                    {r.status === "available" ? "Available" : "Released"} ·{" "}
                    {new Date(r.createdAt).toLocaleString()}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {r.status === "available" && (
                    <audio
                      controls
                      preload="none"
                      src={`/api/manage/calls/recordings/${encodeURIComponent(r.recordingSid)}/media`}
                      className="h-8 w-56"
                    />
                  )}
                  {canManage && r.status === "available" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 text-muted-foreground hover:text-destructive"
                      onClick={() => releaseRecording(r.recordingSid)}
                      disabled={busy === `release-${r.recordingSid}`}
                    >
                      {busy === `release-${r.recordingSid}` ? (
                        <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash className="h-3.5 w-3.5" />
                      )}
                      Release
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-2.5">
        <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          <FileText className="h-3.5 w-3.5" /> Ticket
        </p>
        {detail.ticketId ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-success/25 bg-success/10 px-3 py-2.5 text-sm">
            <span className="flex items-center gap-1.5">
              <Ticket className="h-4 w-4 text-success" /> This call is linked
              to a ticket.
            </span>
            <Link
              href={`/dashboard/tickets/${detail.ticketId}`}
              className="text-xs font-semibold text-primary underline-offset-2 hover:underline"
            >
              Open ticket
            </Link>
          </div>
        ) : canManage ? (
          <form
            onSubmit={convertTicket}
            className="space-y-3 rounded-lg border p-3"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="ticket-subject" className="text-xs">
                  Ticket subject
                </Label>
                <Input
                  id="ticket-subject"
                  value={ticketSubject}
                  onChange={(e) => setTicketSubject(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ticket-dept" className="text-xs">
                  Department
                </Label>
                <select
                  id="ticket-dept"
                  value={ticketDepartment}
                  onChange={(e) => setTicketDepartment(e.target.value)}
                  className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm"
                >
                  <option value="">Default department</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ticket-body" className="text-xs">
                Internal note (optional)
              </Label>
              <textarea
                id="ticket-body"
                value={ticketBody}
                onChange={(e) => setTicketBody(e.target.value)}
                rows={2}
                placeholder="Context for the agent who picks up this ticket."
                className="w-full rounded-lg border border-input bg-secondary/40 px-3 py-2 text-sm"
              />
            </div>
            <Button
              size="sm"
              type="submit"
              variant="brand"
              disabled={busy === "ticket"}
            >
              {busy === "ticket" ? (
                <CircleNotch className="mr-1 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Ticket className="mr-1 h-3.5 w-3.5" />
              )}
              Create ticket from call
            </Button>
          </form>
        ) : (
          <p className="rounded-lg border border-dashed px-3 py-3 text-xs text-muted-foreground">
            Not linked to a ticket.
          </p>
        )}
      </div>

      <div className="space-y-2.5">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Timeline
        </p>
        {detail.events.length === 0 ? (
          <p className="rounded-lg border border-dashed px-3 py-3 text-xs text-muted-foreground">
            No timeline events recorded yet.
          </p>
        ) : (
          <ol className="space-y-2">
            {detail.events.map((ev) => (
              <TimelineItem key={ev.id} event={ev} />
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

function TimelineItem({ event }: { event: CallEventRow }) {
  return (
    <li className="flex items-start gap-2.5 rounded-lg border bg-muted/20 px-3 py-2">
      <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
        <User className="h-3 w-3" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold capitalize">
            {event.type.replace(/^call\./, "").replace(/[._]/g, " ")}
          </p>
          <span
            suppressHydrationWarning
            className="text-[11px] text-muted-foreground"
          >
            {new Date(event.createdAt).toLocaleString()}
          </span>
        </div>
        {event.detail && (
          <p className="mt-0.5 text-xs text-muted-foreground">{event.detail}</p>
        )}
        {(event.actorName || Object.keys(event.metadata ?? {}).length > 0) && (
          <p className="mt-1 text-[11px] text-muted-foreground">
            {event.actorName ? `By ${event.actorName}` : ""}
          </p>
        )}
      </div>
    </li>
  );
}

function InfoCell({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-lg border bg-muted/20 px-3 py-2">
      <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        {icon}
        {label}
      </p>
      <p className="mt-0.5 truncate text-sm font-medium">{value}</p>
    </div>
  );
}
