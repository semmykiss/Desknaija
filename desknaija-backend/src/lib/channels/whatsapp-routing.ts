/**
 * Pure WhatsApp assignment engine (Phase 3).
 *
 * Decides whether a new inbound WhatsApp ticket should be assigned, applying:
 *  - configurable business hours in the tenant's timezone (default
 *    Mon-Fri 08:00-17:00 Africa/Lagos),
 *  - manual vs round-robin strategy,
 *  - online-only eligible agents,
 *  - a deterministic round-robin cursor for fairness,
 *  - an after-hours auto-reply and supervisor alert when unassigned.
 *
 * No database or network access: the service layer supplies candidates and
 * persisted state, which keeps the rules easy to unit test.
 */
import type {
  WhatsAppAssignmentStrategy,
  WhatsAppBusinessHours,
} from "./whatsapp-settings";

export type ZonedClock = {
  /** 0 = Sunday ... 6 = Saturday */
  weekday: number;
  /** Minutes since local midnight. */
  minutes: number;
};

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

/** Convert an instant into the weekday + local clock of an IANA timezone. */
export function zonedClock(
  now: Date,
  timeZone: string,
): ZonedClock {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  }
  const parts = formatter.formatToParts(now);
  const weekdayName = parts.find((p) => p.type === "weekday")?.value ?? "Sun";
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  const safeHour = hour === 24 ? 0 : hour;
  return {
    weekday: WEEKDAY_INDEX[weekdayName] ?? 0,
    minutes: safeHour * 60 + minute,
  };
}

export function parseHhMm(value: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return Number.NaN;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * True when `now` falls inside the configured business hours. Start is
 * inclusive, end is exclusive. Supports overnight ranges (e.g. 22:00-06:00).
 */
export function isWithinBusinessHours(
  now: Date,
  hours: WhatsAppBusinessHours,
): boolean {
  if (!hours.days.length) return false;
  const start = parseHhMm(hours.start);
  const end = parseHhMm(hours.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start === end) {
    return false;
  }
  const clock = zonedClock(now, hours.timezone);
  const day = clock.weekday;
  if (start < end) {
    return hours.days.includes(day) && clock.minutes >= start && clock.minutes < end;
  }
  // Overnight: the evening portion belongs to today, the morning portion to
  // the previous day's shift.
  const previousDay = (day + 6) % 7;
  if (clock.minutes >= start) return hours.days.includes(day);
  if (clock.minutes < end) return hours.days.includes(previousDay);
  return false;
}

export function normalizeCandidateIds(ids: string[]): string[] {
  return [...new Set(ids.filter((id) => typeof id === "string" && id.trim()))]
    .map((id) => id.trim())
    .sort((a, b) => a.localeCompare(b));
}

/**
 * Deterministic round-robin: pick the next candidate after the last assigned
 * id in sorted order, wrapping around. Cursor stable across restarts because
 * it is persisted per tenant + business-number connection.
 */
export function selectRoundRobinCandidate(
  candidates: string[],
  lastAssignedUserId: string | null | undefined,
): string | null {
  const sorted = normalizeCandidateIds(candidates);
  if (!sorted.length) return null;
  if (!lastAssignedUserId) return sorted[0];
  const next = sorted.find((id) => id.localeCompare(lastAssignedUserId) > 0);
  return next ?? sorted[0];
}

export type WhatsAppAssignmentReason =
  | "assigned"
  | "manual_mode"
  | "after_hours"
  | "no_online_agent";

export type WhatsAppAssignmentDecision = {
  outcome: "assigned" | "unassigned";
  reason: WhatsAppAssignmentReason;
  assigneeId: string | null;
  withinBusinessHours: boolean;
  /** Text to auto-send to the customer (after-hours), when configured. */
  afterHoursReply: string | null;
  /** Supervisors should be notified of an unassigned ticket needing attention. */
  alertSupervisors: boolean;
  strategy: WhatsAppAssignmentStrategy;
};

export type WhatsAppAssignmentInput = {
  strategy: WhatsAppAssignmentStrategy;
  businessHours: WhatsAppBusinessHours;
  /** Active tenant agents currently online and eligible for assignment. */
  onlineAgentIds: string[];
  lastAssignedUserId?: string | null;
  afterHoursMessage?: string | null;
  afterHoursAutoReply?: boolean;
  now?: Date;
};

export function decideWhatsAppAssignment(
  input: WhatsAppAssignmentInput,
  now: Date = input.now ?? new Date(),
): WhatsAppAssignmentDecision {
  const withinBusinessHours = isWithinBusinessHours(
    now,
    input.businessHours,
  );
  const message = (input.afterHoursMessage ?? "").trim();
  const afterHoursReply =
    input.afterHoursAutoReply !== false && message ? message.slice(0, 600) : null;

  if (!withinBusinessHours) {
    return {
      outcome: "unassigned",
      reason: "after_hours",
      assigneeId: null,
      withinBusinessHours: false,
      afterHoursReply,
      alertSupervisors: true,
      strategy: input.strategy,
    };
  }

  if (input.strategy === "manual") {
    return {
      outcome: "unassigned",
      reason: "manual_mode",
      assigneeId: null,
      withinBusinessHours: true,
      afterHoursReply: null,
      alertSupervisors: false,
      strategy: input.strategy,
    };
  }

  const assigneeId = selectRoundRobinCandidate(
    input.onlineAgentIds,
    input.lastAssignedUserId,
  );
  if (!assigneeId) {
    return {
      outcome: "unassigned",
      reason: "no_online_agent",
      assigneeId: null,
      withinBusinessHours: true,
      afterHoursReply: null,
      alertSupervisors: true,
      strategy: input.strategy,
    };
  }

  return {
    outcome: "assigned",
    reason: "assigned",
    assigneeId,
    withinBusinessHours: true,
    afterHoursReply: null,
    alertSupervisors: false,
    strategy: input.strategy,
  };
}
