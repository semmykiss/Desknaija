import {
  DEFAULT_BUSINESS_HOURS,
  type BusinessHours,
  type Holiday,
} from "@/lib/settings";

export type SlaResult = {
  dueAt: Date;
  firstResponseDueAt: Date;
  status: "on_track" | "at_risk" | "breached" | "met";
};

const WAT_OFFSET_MIN = 60; // West Africa Time is UTC+1 year-round (no DST)

function parseHHMM(value: string, fallback: number): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value ?? "");
  if (!m) return fallback;
  return Math.min(23, Number(m[1])) * 60 + Math.min(59, Number(m[2]));
}

function localDateKey(utc: Date): string {
  return new Date(utc.getTime() + WAT_OFFSET_MIN * 60000)
    .toISOString()
    .slice(0, 10);
}

/**
 * Add `minutes` of SLA time to `from`. When `businessHoursOnly` is true the clock
 * only runs during configured business hours (WAT) and skips holidays.
 */
export function addSlaMinutes(params: {
  from: Date;
  minutes: number;
  businessHoursOnly: boolean;
  businessHours?: BusinessHours;
  holidays?: Holiday[];
}): Date {
  const { from, minutes, businessHoursOnly } = params;
  if (!businessHoursOnly || minutes <= 0) {
    return new Date(from.getTime() + Math.max(minutes, 0) * 60000);
  }
  const bh = params.businessHours ?? DEFAULT_BUSINESS_HOURS;
  const holidaySet = new Set((params.holidays ?? []).map((h) => h.date));
  const open = parseHHMM(bh.start, 9 * 60);
  const close = parseHHMM(bh.end, 18 * 60);
  const days = bh.days.length
    ? new Set(bh.days)
    : new Set(DEFAULT_BUSINESS_HOURS.days);

  // Work in "local minutes since epoch" to keep wall-clock maths simple.
  let cursor = from.getTime() + WAT_OFFSET_MIN * 60000; // local timestamp
  let remaining = minutes;
  let guard = 0;

  while (remaining > 0 && guard < 100_000) {
    guard++;
    const local = new Date(cursor);
    const day = local.getUTCDay();
    const minsOfDay = local.getUTCHours() * 60 + local.getUTCMinutes();
    const dateKey = local.toISOString().slice(0, 10);

    if (!days.has(day) || holidaySet.has(dateKey)) {
      // jump to 00:00 next local day (plus open minutes handled next loop)
      const next = new Date(cursor);
      next.setUTCHours(0, 0, 0, 0);
      next.setUTCDate(next.getUTCDate() + 1);
      cursor = next.getTime();
      continue;
    }
    if (minsOfDay < open) {
      cursor += open - minsOfDay; // jump to opening
      continue;
    }
    if (minsOfDay >= close) {
      const next = new Date(cursor);
      next.setUTCHours(0, 0, 0, 0);
      next.setUTCDate(next.getUTCDate() + 1);
      cursor = next.getTime();
      continue;
    }
    const available = close - minsOfDay;
    const step = Math.min(remaining, available);
    cursor += step * 60000;
    remaining -= step;
  }

  return new Date(cursor - WAT_OFFSET_MIN * 60000);
}

export function resolveTargets(params: {
  priority?: string;
  firstResponseMinutes?: number;
  resolutionMinutes?: number;
  targets?: Record<string, { fr: number; res: number }> | null;
}): { fr: number; res: number } {
  const override = params.priority
    ? params.targets?.[params.priority]
    : undefined;
  return {
    fr: override?.fr ?? params.firstResponseMinutes ?? 60,
    res: override?.res ?? params.resolutionMinutes ?? 1440,
  };
}

export function calculateSla(params: {
  createdAt: Date;
  firstResponseMinutes: number;
  resolutionMinutes: number;
  priority?: string;
  targets?: Record<string, { fr: number; res: number }> | null;
  businessHoursOnly?: boolean;
  businessHours?: BusinessHours;
  holidays?: Holiday[];
}): SlaResult {
  const { fr, res } = resolveTargets({
    priority: params.priority,
    firstResponseMinutes: params.firstResponseMinutes,
    resolutionMinutes: params.resolutionMinutes,
    targets: params.targets,
  });
  const firstResponseDueAt = addSlaMinutes({
    from: params.createdAt,
    minutes: fr,
    businessHoursOnly: params.businessHoursOnly ?? true,
    businessHours: params.businessHours,
    holidays: params.holidays,
  });
  const dueAt = addSlaMinutes({
    from: params.createdAt,
    minutes: res,
    businessHoursOnly: params.businessHoursOnly ?? true,
    businessHours: params.businessHours,
    holidays: params.holidays,
  });
  return {
    dueAt,
    firstResponseDueAt,
    status: effectiveSlaStatus({
      status: "open",
      createdAt: params.createdAt,
      dueAt,
      firstResponseDueAt,
      firstResponseAt: null,
      resolvedAt: null,
    }),
  };
}

type SlaTicket = {
  status: string;
  /** Resolved workflow stage for editable custom statuses. */
  statusStage?: string | null;
  createdAt: Date | string;
  dueAt: Date | string | null;
  firstResponseAt: Date | string | null;
  firstResponseDueAt: Date | string | null;
  resolvedAt: Date | string | null;
  pendingAt?: Date | string | null;
};

const toDate = (v: Date | string | null | undefined): Date | null =>
  v ? (v instanceof Date ? v : new Date(v)) : null;

/**
 * Live SLA state derived from the clock, not just the stored column.
 * - resolved/closed → met or breached
 * - paused (pending) → on_track while paused
 * - unresolved → breached once past first-response or resolution deadline
 */
export function effectiveSlaStatus(
  t: SlaTicket,
  now: Date = new Date(),
): SlaResult["status"] {
  const dueAt = toDate(t.dueAt);
  const frDue = toDate(t.firstResponseDueAt);
  const resolvedAt = toDate(t.resolvedAt);
  const firstResponseAt = toDate(t.firstResponseAt);
  const createdAt = toDate(t.createdAt) ?? now;

  const stage =
    t.statusStage ??
    (t.status === "resolved" || t.status === "closed" || t.status === "pending"
      ? t.status
      : "open");
  if (stage === "resolved" || stage === "closed") {
    if (!dueAt) return "met";
    const end = resolvedAt ?? now;
    return end <= dueAt ? "met" : "breached";
  }
  if (stage === "pending") return "on_track";

  if (dueAt && now > dueAt) return "breached";
  if (!firstResponseAt && frDue && now > frDue) return "breached";

  if (dueAt) {
    const window = dueAt.getTime() - createdAt.getTime();
    const remaining = dueAt.getTime() - now.getTime();
    if (window > 0 && remaining / window <= 0.25) return "at_risk";
  }
  if (!firstResponseAt && frDue) {
    const window = frDue.getTime() - createdAt.getTime();
    const remaining = frDue.getTime() - now.getTime();
    if (window > 0 && remaining / window <= 0.25) return "at_risk";
  }
  return "on_track";
}

export function minutesUntil(
  date: Date | string | null | undefined,
  now: Date = new Date(),
): number | null {
  const d = toDate(date);
  if (!d) return null;
  return Math.round((d.getTime() - now.getTime()) / 60000);
}

export function formatCountdown(minutes: number | null): string {
  if (minutes === null) return "-";
  const abs = Math.abs(minutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  const label =
    h >= 24
      ? `${Math.floor(h / 24)}d ${h % 24}h`
      : h > 0
        ? `${h}h ${m}m`
        : `${m}m`;
  return minutes >= 0 ? `in ${label}` : `${label} overdue`;
}
