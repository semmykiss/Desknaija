export type CallTab =
  | "overview"
  | "softphone"
  | "dialer"
  | "trunks"
  | "numbers"
  | "ivr"
  | "voicemails"
  | "log";

export type IvrRouteView = {
  type:
    | "ticket"
    | "department"
    | "menu"
    | "forward"
    | "voicemail"
    | "client"
    | "hangup";
  target?: string;
  label?: string;
};

export type NumberRow = {
  id: string;
  e164: string;
  friendlyName: string | null;
  twilioSid: string | null;
  provider: string;
  sipTrunkId: string | null;
  maxCallsPerHour: number | null;
  maxCallsPerDay: number | null;
  monthlySpendCapCents: number | null;
  costPerMinuteCents: number;
  status: string;
  ivrMenuId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type VoicemailRow = {
  id: string;
  callLogId: string;
  callSid: string | null;
  phoneNumberId: string | null;
  trunkId: string | null;
  fromNumber: string | null;
  durationSeconds: number | null;
  recordingSid: string | null;
  hasRecording: boolean;
  transcript: string | null;
  transcriptStatus: "pending" | "completed" | "unavailable" | "failed" | string;
  transcriptProvider: string | null;
  transcriptModel: string | null;
  transcriptError: string | null;
  status: "new" | "read" | "archived" | string;
  heardAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type SoftphoneSession =
  | {
      provider: "twilio";
      transport: "twilio-voice";
      token: string;
      callerId: string;
      canDial: boolean;
      canReceive: boolean;
      identity: string;
      expiresAt: string | null;
      configurationHint: string | null;
    }
  | {
      provider: "sip_trunk";
      transport: "sipjs";
      callerId: string;
      canDial: boolean;
      canReceive: boolean;
      identity: string;
      wsUrl: string;
      sipUri: string;
      username: string;
      password: string;
      displayName: string | null;
      iceServers: { urls: string | string[]; username?: string; credential?: string }[];
      expiresAt: string | null;
      configurationHint: string | null;
    };

export type CallDetailVoicemail = {
  id: string;
  fromNumber: string | null;
  durationSeconds: number | null;
  transcript: string | null;
  transcriptStatus: string;
  status: string;
  hasRecording: boolean;
};

export type MenuRow = {
  id: string;
  name: string;
  greeting: string;
  routes: Record<string, IvrRouteView>;
  fallback: IvrRouteView;
  status: string;
  createdAt: string;
  updatedAt: string;
};

export type CallRow = {
  id: string;
  callSid: string;
  direction: string;
  fromNumber: string | null;
  toNumber: string | null;
  status: string;
  durationSeconds: number | null;
  recordingConsent: boolean;
  consentAt?: string | null;
  ticketId: string | null;
  conversationId?: string | null;
  customerId?: string | null;
  phoneNumberId?: string | null;
  trunkId: string | null;
  ivrMenuId?: string | null;
  handledBy?: string | null;
  disposition?: string | null;
  notes?: string | null;
  ivrPath: string[];
  metadata?: Record<string, unknown>;
  endedAt?: string | null;
  createdAt: string;
  updatedAt?: string;
};

export type CallEventRow = {
  id: string;
  callLogId: string;
  type: string;
  actorId: string | null;
  actorName: string | null;
  detail: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type CallRecordingRow = {
  id: string;
  recordingSid: string;
  storageRef: string | null;
  durationSeconds: number | null;
  status: string;
  createdAt: string;
};

export type CallDetail = CallRow & {
  events: CallEventRow[];
  recordings: CallRecordingRow[];
  voicemail?: CallDetailVoicemail | null;
};

export type TrunkRow = {
  id: string;
  name: string;
  provider: string;
  country: string;
  sipServer: string;
  sipPort: number;
  transport: string;
  outboundProxy: string | null;
  authUsername: string | null;
  hasAuthPassword: boolean;
  callerId: string | null;
  didNumbers: string[];
  codec: string;
  gatewayUrl: string | null;
  hasGatewaySecret: boolean;
  hasWebhookSecret: boolean;
  webhookSecret: string | null;
  status: string;
  settings: Record<string, unknown>;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Stats = {
  numbers: number;
  menus: number;
  calls: number;
  trunks: number;
  activeCalls: number;
  inbound: number;
  outbound: number;
  today: number;
  voicemails: number;
  newVoicemails: number;
};

export type DepartmentOption = {
  id: string;
  name: string;
  slug: string;
};

export const DISPOSITIONS = [
  { value: "connected", label: "Connected" },
  { value: "voicemail", label: "Voicemail" },
  { value: "missed", label: "Missed" },
  { value: "follow_up", label: "Follow-up needed" },
  { value: "resolved", label: "Resolved" },
  { value: "spam", label: "Spam" },
  { value: "other", label: "Other" },
] as const;

export function callStatusVariant(
  status: string,
): "success" | "info" | "warning" | "destructive" | "secondary" {
  const s = status.toLowerCase();
  if (s === "completed" || s === "answered") return "success";
  if (s === "in-progress") return "info";
  if (
    s === "queued" ||
    s === "initiated" ||
    s === "ringing" ||
    s === "unknown"
  )
    return "warning";
  if (
    s === "busy" ||
    s === "failed" ||
    s === "no-answer" ||
    s === "canceled" ||
    s === "cancelled"
  )
    return "destructive";
  return "secondary";
}

export function isTerminalCallStatus(status: string): boolean {
  return ["completed", "canceled", "cancelled", "failed", "busy", "no-answer"].includes(
    status.toLowerCase(),
  );
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return "-";
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return `${m}m ${rest}s`;
}

export function providerLabel(provider: string): string {
  return provider === "sip_trunk" ? "SIP trunk" : "Twilio";
}

export function formatNairaFromCents(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "Unlimited";
  const naira = Math.max(0, cents) / 100;
  return `₦${naira.toLocaleString("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
