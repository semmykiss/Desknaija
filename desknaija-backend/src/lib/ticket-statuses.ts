/**
 * Editable ticket statuses: pure definitions shared by the service, API and UI.
 *
 * Every status has a stable `key` (stored on tickets), a display `label`, and
 * a workflow `stage` (open | pending | resolved | closed) that drives SLA,
 * automation and queue semantics. Tenants may add their own keys and rename
 * the built-ins.
 */
export type TicketStatusStage = "open" | "pending" | "resolved" | "closed";

export type TicketStatusDef = {
  id: string;
  tenantId: string;
  key: string;
  label: string;
  description: string | null;
  stage: TicketStatusStage;
  color: string;
  position: number;
  isActive: boolean;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export const STATUS_STAGES: TicketStatusStage[] = [
  "open",
  "pending",
  "resolved",
  "closed",
];

export const STATUS_STAGE_LABELS: Record<TicketStatusStage, string> = {
  open: "Open (active work)",
  pending: "Pending (waiting, SLA paused)",
  resolved: "Resolved (CSAT, may reopen)",
  closed: "Closed (done)",
};

export type DefaultStatusSeed = {
  key: string;
  label: string;
  stage: TicketStatusStage;
  color: string;
  position: number;
};

export const DEFAULT_TICKET_STATUSES: DefaultStatusSeed[] = [
  { key: "open", label: "Open", stage: "open", color: "#4C1D95", position: 0 },
  {
    key: "pending",
    label: "Pending",
    stage: "pending",
    color: "#8A5A0A",
    position: 1,
  },
  {
    key: "resolved",
    label: "Resolved",
    stage: "resolved",
    color: "#1D6B43",
    position: 2,
  },
  {
    key: "closed",
    label: "Closed",
    stage: "closed",
    color: "#635B76",
    position: 3,
  },
];

export function isTicketStatusStage(
  value: unknown,
): value is TicketStatusStage {
  return (
    typeof value === "string" && (STATUS_STAGES as string[]).includes(value)
  );
}

/** Normalise a user-entered status key to a stable lowercase slug. */
export function normalizeStatusKey(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
}

export function isValidStatusColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value.trim());
}

/** Fallback stage for a key when no catalogue is available (legacy defaults). */
export function fallbackStage(key: string): TicketStatusStage {
  if (key === "pending") return "pending";
  if (key === "resolved") return "resolved";
  if (key === "closed") return "closed";
  return "open";
}

export function statusLabelFromList(
  statuses: Array<{ key: string; label: string }>,
  key: string,
): string {
  return statuses.find((s) => s.key === key)?.label ?? key;
}
