"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
  Headset,
  CircleNotch,
  Microphone as Mic,
  MicrophoneSlash,
  Phone,
  PhoneCall,
  PhoneIncoming,
  PhoneSlash,
  PauseCircle,
  PlayCircle,
  Power,
  CellSignalHigh,
} from "@phosphor-icons/react/ssr";
import { providerLabel, type NumberRow, type SoftphoneSession } from "./types";

type Phase =
  | "idle"
  | "connecting"
  | "registered"
  | "ringing"
  | "calling"
  | "in-call"
  | "error";

export function SoftphonePanel({
  numbers,
  canManage,
}: {
  numbers: NumberRow[];
  canManage: boolean;
}) {
  const active = numbers.filter(
    (n) => n.status === "active" && n.provider !== "sip_trunk",
  );
  const allActive = numbers.filter((n) => n.status === "active");
  const candidates = active.length > 0 ? active : allActive;
  const [numberId, setNumberId] = useState(candidates[0]?.id ?? "");
  const [phase, setPhase] = useState<Phase>("idle");
  const [session, setSession] = useState<SoftphoneSession | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [destination, setDestination] = useState("");
  const [incomingFrom, setIncomingFrom] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [held, setHeld] = useState(false);
  const [busy, setBusy] = useState("");
  const [micReady, setMicReady] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const deviceRef = useRef<any>(null);
  const userRef = useRef<any>(null);
  const callRef = useRef<any>(null);
  const sessionRef = useRef<SoftphoneSession | null>(null);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  const teardown = useCallback(() => {
    try {
      if (callRef.current) {
        if (typeof callRef.current.disconnect === "function")
          callRef.current.disconnect();
        else if (typeof callRef.current.hangup === "function")
          void callRef.current.hangup();
      }
    } catch {
      // ignore teardown errors
    }
    callRef.current = null;
    try {
      deviceRef.current?.disconnect?.();
      deviceRef.current?.destroy?.();
    } catch {
      // ignore
    }
    deviceRef.current = null;
    if (userRef.current) {
      try {
        void userRef.current.disconnect?.();
      } catch {
        // ignore
      }
    }
    userRef.current = null;
    setMicReady(false);
    setIncomingFrom(null);
    setMuted(false);
    setHeld(false);
  }, []);

  useEffect(() => {
    return () => {
      teardown();
    };
  }, [teardown]);

  async function requestMic(): Promise<boolean> {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia)
      return false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      setMicReady(true);
      return true;
    } catch {
      setMicReady(false);
      return false;
    }
  }

  async function startSoftphone() {
    if (!numberId) {
      setError("Select an active phone number first.");
      return;
    }
    setBusy("connect");
    setError("");
    setNotice("");
    teardown();
    setSession(null);
    setPhase("connecting");
    try {
      const mic = await requestMic();
      if (!mic) {
        throw new Error(
          "Microphone permission is required for browser calling. Allow microphone access in your browser and try again.",
        );
      }
      const next = await api<SoftphoneSession>(
        "/api/manage/calls/softphone/session",
        { method: "POST", body: { phoneNumberId: numberId } },
      );
      setSession(next);
      sessionRef.current = next;

      if (next.transport === "twilio-voice") {
        const mod: any = await import("@twilio/voice-sdk");
        const Device = mod.Device ?? mod.default?.Device;
        if (!Device) throw new Error("Twilio Voice SDK failed to load");
        const device = new Device(next.token, { logLevel: 1 });
        deviceRef.current = device;
        device.on("registered", () => {
          setPhase("registered");
          setNotice("Softphone registered and ready for calls.");
        });
        device.on("unregistered", () => {
          setPhase((p) => (p === "in-call" ? p : "idle"));
        });
        device.on("incoming", (call: any) => {
          callRef.current = call;
          const from =
            call?.parameters?.From ??
            call?.customParameters?.get?.("From") ??
            "Unknown caller";
          setIncomingFrom(String(from));
          setPhase("ringing");
        });
        device.on("error", (err: any) => {
          setError(err?.message ?? "Twilio softphone error");
          setPhase("error");
        });
        await device.register();
        setPhase("registered");
        return;
      }

      const sip: any = await import("sip.js");
      const SimpleUser = sip?.Web?.SimpleUser ?? sip?.SimpleUser;
      if (!SimpleUser) throw new Error("SIP.js failed to load");
      const audio = audioRef.current;
      const user = new SimpleUser({
        aor: next.sipUri,
        delegate: {
          onRegistered: () => {
            setPhase("registered");
            setNotice("SIP softphone registered through your trunk bridge.");
          },
          onUnregistered: () => {
            setPhase((p) => (p === "in-call" ? p : "idle"));
          },
          onServerDisconnect: (err?: Error) => {
            if (err) {
              setError(err.message || "SIP bridge disconnected");
              setPhase("error");
            }
          },
          onCallReceived: () => {
            const from =
              userRef.current?.session?.remoteIdentity?.uri?.user ??
              userRef.current?.session?.remoteIdentity?.displayName ??
              "Incoming caller";
            setIncomingFrom(String(from));
            setPhase("ringing");
          },
          onCallCreated: () => {
            setPhase("calling");
          },
          onCallAnswered: () => {
            setPhase("in-call");
            setIncomingFrom(null);
          },
          onCallHangup: () => {
            callRef.current = null;
            setIncomingFrom(null);
            setHeld(false);
            setMuted(false);
            setPhase("registered");
          },
        },
        media: {
          constraints: { audio: true, video: false },
          remote: audio ? { audio } : undefined,
        },
        userAgentOptions: {
          authorizationUsername: next.username,
          authorizationPassword: next.password,
          displayName: next.displayName ?? undefined,
          transportOptions: {
            server: next.wsUrl,
            ...(next.iceServers?.length
              ? { iceServers: next.iceServers }
              : {}),
          },
        },
      });
      userRef.current = user;
      await user.connect();
      await user.register();
      setPhase("registered");
    } catch (err: any) {
      teardown();
      setSession(null);
      setPhase("error");
      setError(err?.message ?? "Could not start the browser softphone");
    } finally {
      setBusy("");
    }
  }

  function stopSoftphone() {
    teardown();
    setSession(null);
    setPhase("idle");
    setIncomingFrom(null);
    setNotice("Softphone stopped.");
    setError("");
  }

  async function dial(e: React.FormEvent) {
    e.preventDefault();
    const to = destination.trim();
    if (!to) return;
    setError("");
    setBusy("dial");
    try {
      const current = sessionRef.current;
      if (!current) throw new Error("Start the softphone first");
      if (current.transport === "twilio-voice") {
        const device = deviceRef.current;
        if (!device) throw new Error("Softphone is not registered");
        if (!current.canDial)
          throw new Error(
            current.configurationHint ??
              "Outbound browser calling needs TWILIO_TWIML_APP_SID configured on the server.",
          );
        const call = await device.connect({
          params: { To: to, phoneNumberId: numberId },
        });
        callRef.current = call;
        call.on?.("disconnect", () => {
          callRef.current = null;
          setPhase("registered");
          setMuted(false);
        });
        setPhase("in-call");
      } else {
        const user = userRef.current;
        if (!user) throw new Error("Softphone is not connected");
        const target = to;
        await user.call(target);
      }
      setDestination("");
    } catch (err: any) {
      setError(err?.message ?? "Could not place the call");
    } finally {
      setBusy("");
    }
  }

  async function acceptIncoming() {
    setError("");
    setBusy("accept");
    try {
      const current = sessionRef.current;
      if (current?.transport === "twilio-voice") {
        await callRef.current?.accept?.();
        const call = callRef.current;
        call?.on?.("disconnect", () => {
          callRef.current = null;
          setIncomingFrom(null);
          setMuted(false);
          setPhase("registered");
        });
      } else {
        await userRef.current?.answer?.();
      }
      setIncomingFrom(null);
      setPhase("in-call");
    } catch (err: any) {
      setError(err?.message ?? "Could not answer the call");
    } finally {
      setBusy("");
    }
  }

  async function declineIncoming() {
    setError("");
    try {
      const current = sessionRef.current;
      if (current?.transport === "twilio-voice") {
        await callRef.current?.reject?.();
      } else {
        await userRef.current?.decline?.();
      }
    } catch {
      // ignore
    }
    callRef.current = null;
    setIncomingFrom(null);
    setPhase("registered");
  }

  async function hangup() {
    setError("");
    try {
      const current = sessionRef.current;
      if (current?.transport === "twilio-voice") {
        await callRef.current?.disconnect?.();
      } else {
        await userRef.current?.hangup?.();
      }
    } catch (err: any) {
      setError(err?.message ?? "Could not end the call");
    }
    callRef.current = null;
    setIncomingFrom(null);
    setMuted(false);
    setHeld(false);
    setPhase("registered");
  }

  function toggleMute() {
    const current = sessionRef.current;
    if (!current) return;
    const next = !muted;
    try {
      if (current.transport === "twilio-voice") {
        callRef.current?.mute?.(next);
      } else if (next) {
        userRef.current?.mute?.();
      } else {
        userRef.current?.unmute?.();
      }
      setMuted(next);
    } catch (err: any) {
      setError(err?.message ?? "Could not toggle mute");
    }
  }

  async function toggleHold() {
    const current = sessionRef.current;
    if (!current || current.transport !== "sipjs") return;
    try {
      if (held) await userRef.current?.unhold?.();
      else await userRef.current?.hold?.();
      setHeld(!held);
    } catch (err: any) {
      setError(err?.message ?? "Could not change hold state");
    }
  }

  const selected = candidates.find((n) => n.id === numberId) ?? null;
  const inCall = phase === "in-call" || phase === "calling";
  const connected = phase === "registered" || inCall || phase === "ringing";
  const ready = phase === "registered";

  return (
    <div className="space-y-4">
      <audio ref={audioRef} autoPlay playsInline className="hidden" />

      <Card className="!pt-0">
        <CardContent className="!pt-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Headset className="h-4 w-4" />
              </span>
              <div>
                <p className="text-sm font-semibold">Browser softphone</p>
                <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted-foreground">
                  Answer calls and dial from this browser using WebRTC. Twilio
                  numbers register with a short-lived Voice SDK token; SIP trunk
                  numbers connect over secure WebSocket through your trunk
                  bridge. Microphone audio never touches DeskNaija servers.
                </p>
              </div>
            </div>
            <Badge
              variant={
                phase === "registered"
                  ? "success"
                  : phase === "in-call" || phase === "calling"
                    ? "info"
                    : phase === "ringing"
                      ? "warning"
                      : phase === "error"
                        ? "destructive"
                        : "secondary"
              }
              size="sm"
              className="shrink-0"
            >
              {phase === "registered"
                ? "Registered"
                : phase === "calling"
                  ? "Calling"
                  : phase === "in-call"
                    ? "In call"
                    : phase === "ringing"
                      ? "Incoming"
                      : phase === "connecting"
                        ? "Connecting"
                        : phase === "error"
                          ? "Error"
                          : "Not connected"}
            </Badge>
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
      {!canManage && (
        <div className="rounded-lg border border-dashed px-4 py-2.5 text-xs text-muted-foreground">
          You can view this page, but placing and managing softphone calls needs
          the call.manage permission.
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="!pt-0 lg:col-span-1">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Device</CardTitle>
            <CardDescription>
              Choose a caller ID and connect your browser.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 pt-2">
            <div className="space-y-1.5">
              <Label htmlFor="softphone-number">Caller ID</Label>
              <select
                id="softphone-number"
                value={numberId}
                onChange={(e) => setNumberId(e.target.value)}
                disabled={connected || busy === "connect"}
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
              >
                {candidates.length === 0 && (
                  <option value="">No active phone numbers</option>
                )}
                {candidates.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.e164} · {providerLabel(n.provider)}
                    {n.friendlyName ? ` · ${n.friendlyName}` : ""}
                  </option>
                ))}
              </select>
            </div>
            {selected && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                {selected.provider === "sip_trunk" ? (
                  <CellSignalHigh className="h-3.5 w-3.5" />
                ) : (
                  <Phone className="h-3.5 w-3.5" />
                )}
                {selected.provider === "sip_trunk"
                  ? "SIP trunk WebRTC via your bridge"
                  : "Twilio Voice SDK (WebRTC)"}
              </p>
            )}
            {session && (
              <div className="rounded-lg border bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground">
                <p className="truncate">
                  Identity:{" "}
                  <span className="font-medium text-foreground">
                    {session.identity}
                  </span>
                </p>
                <p className="truncate">
                  Caller ID:{" "}
                  <span className="font-medium text-foreground">
                    {session.callerId}
                  </span>
                </p>
                {session.configurationHint && (
                  <p className="mt-1 text-warning">{session.configurationHint}</p>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {!connected ? (
                <Button
                  size="sm"
                  variant="brand"
                  onClick={startSoftphone}
                  disabled={
                    !canManage ||
                    busy === "connect" ||
                    phase === "connecting" ||
                    candidates.length === 0
                  }
                >
                  {busy === "connect" ? (
                    <CircleNotch className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Power className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  {phase === "connecting" ? "Connecting..." : "Start softphone"}
                </Button>
              ) : (
                <Button size="sm" variant="outline" onClick={stopSoftphone}>
                  <PhoneSlash className="mr-1.5 h-3.5 w-3.5" /> Stop
                </Button>
              )}
              {!micReady && canManage && candidates.length > 0 && (
                <span className="text-[11px] text-muted-foreground">
                  Microphone access is requested when you start.
                </span>
              )}
            </div>
            {candidates.length === 0 && (
              <p className="text-xs text-muted-foreground">
                Add an active phone number under Phone numbers first.
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="!pt-0 lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Calls</CardTitle>
            <CardDescription>
              Dial a number or answer an incoming call.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 pt-2">
            {phase === "ringing" && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning/10 px-3 py-3">
                <div className="flex items-center gap-2">
                  <PhoneIncoming className="h-4 w-4 text-warning" />
                  <div>
                    <p className="text-sm font-medium">Incoming call</p>
                    <p className="text-xs text-muted-foreground">
                      {incomingFrom ?? "Unknown caller"}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="brand"
                    onClick={acceptIncoming}
                    disabled={busy === "accept"}
                  >
                    {busy === "accept" ? (
                      <CircleNotch className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <PhoneCall className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    Answer
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={declineIncoming}
                  >
                    <PhoneSlash className="mr-1.5 h-3.5 w-3.5" /> Decline
                  </Button>
                </div>
              </div>
            )}

            {inCall ? (
              <div className="space-y-3 rounded-lg border px-3 py-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-success" />
                    <p className="text-sm font-medium">
                      {phase === "calling" ? "Calling..." : "Call in progress"}
                    </p>
                  </div>
                  <Badge variant="info" size="sm">
                    {session?.provider === "sip_trunk"
                      ? "SIP WebRTC"
                      : "Twilio WebRTC"}
                  </Badge>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={toggleMute}
                  >
                    {muted ? (
                      <MicrophoneSlash className="mr-1.5 h-3.5 w-3.5" />
                    ) : (
                      <Mic className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    {muted ? "Unmute" : "Mute"}
                  </Button>
                  {session?.provider === "sip_trunk" && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={toggleHold}
                    >
                      {held ? (
                        <PlayCircle className="mr-1.5 h-3.5 w-3.5" />
                      ) : (
                        <PauseCircle className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      {held ? "Resume" : "Hold"}
                    </Button>
                  )}
                  <Button size="sm" variant="destructive" onClick={hangup}>
                    <PhoneSlash className="mr-1.5 h-3.5 w-3.5" /> Hang up
                  </Button>
                </div>
              </div>
            ) : (
              <form onSubmit={dial} className="flex flex-wrap items-end gap-2">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Label htmlFor="softphone-dest">Number to dial</Label>
                  <Input
                    id="softphone-dest"
                    value={destination}
                    onChange={(e) => setDestination(e.target.value)}
                    placeholder="+2348012345678 or 08012345678"
                    disabled={!ready || !canManage}
                  />
                </div>
                <Button
                  type="submit"
                  variant="brand"
                  disabled={
                    !ready ||
                    !canManage ||
                    !destination.trim() ||
                    busy === "dial"
                  }
                >
                  {busy === "dial" ? (
                    <CircleNotch className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <PhoneCall className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Call
                </Button>
              </form>
            )}

            <div className="rounded-lg border border-dashed px-3 py-2.5 text-[11px] leading-relaxed text-muted-foreground">
              Incoming browser calls ring when an IVR route uses{" "}
              <span className="font-medium text-foreground">
                Ring browser softphone
              </span>{" "}
              (Twilio) or your SIP bridge routes to a registered WebRTC
              endpoint. Twilio outbound browser dialing also needs{" "}
              <code className="rounded bg-muted px-1 py-0.5">
                TWILIO_TWIML_APP_SID
              </code>{" "}
              pointing at{" "}
              <code className="rounded bg-muted px-1 py-0.5">
                /api/telephony/softphone
              </code>
              .
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
