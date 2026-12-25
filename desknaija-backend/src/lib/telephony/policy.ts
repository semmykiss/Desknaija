/**
 * Per-number outbound dial policy: call rate limits and monthly spend caps.
 * Pure module (no DB) so the rules can be unit-tested and reused by both the
 * REST dialer and the browser softphone.
 */

export type NumberDialPolicy = {
  maxCallsPerHour: number | null;
  maxCallsPerDay: number | null;
  monthlySpendCapCents: number | null;
  costPerMinuteCents: number;
};

export type DialUsage = {
  callsLastHour: number;
  callsLastDay: number;
  /** Sum of billed seconds for outbound calls this calendar month. */
  secondsThisMonth: number;
};

export type DialPolicyViolation = {
  allowed: false;
  code: "rate_hour" | "rate_day" | "spend_cap";
  message: string;
  limit: number;
  current: number;
};

export type DialPolicyDecision =
  | { allowed: true; estimatedSpendCents: number }
  | DialPolicyViolation;

export const MAX_COST_PER_MINUTE_CENTS = 10_000_000;

/** Format kobo/cents as naira, e.g. 250000 -> ₦2,500.00. */
export function formatNaira(cents: number): string {
  const naira = Math.max(0, cents) / 100;
  return `₦${naira.toLocaleString("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** Spend accrued for a number of billed seconds at a per-minute rate. */
export function estimateSpendCents(
  seconds: number,
  costPerMinuteCents: number,
): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  if (!Number.isFinite(costPerMinuteCents) || costPerMinuteCents <= 0)
    return 0;
  return Math.ceil((seconds * costPerMinuteCents) / 60);
}

/** Validate/normalize caller-supplied number controls. Blank => unlimited. */
export function parseNumberDialPolicy(input: {
  maxCallsPerHour?: unknown;
  maxCallsPerDay?: unknown;
  monthlySpendCapCents?: unknown;
  costPerMinuteCents?: unknown;
}): { ok: true; value: Partial<NumberDialPolicy> } | { ok: false; error: string } {
  const out: Partial<NumberDialPolicy> = {};

  const check = (
    key: keyof NumberDialPolicy,
    raw: unknown,
    opts: { min: number; max: number; label: string; nullable: boolean },
  ): string | null => {
    if (raw === undefined) return null;
    if (raw === null || raw === "") {
      if (opts.nullable) {
        (out as Record<string, unknown>)[key] = null;
        return null;
      }
      if (key === "costPerMinuteCents") {
        (out as Record<string, unknown>)[key] = 0;
        return null;
      }
      return `${opts.label} must be a whole number`;
    }
    const n = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isInteger(n) || n < opts.min || n > opts.max)
      return `${opts.label} must be a whole number between ${opts.min} and ${opts.max}`;
    (out as Record<string, unknown>)[key] = n;
    return null;
  };

  const errors = [
    check("maxCallsPerHour", input.maxCallsPerHour, {
      min: 1,
      max: 10_000,
      label: "Calls per hour",
      nullable: true,
    }),
    check("maxCallsPerDay", input.maxCallsPerDay, {
      min: 1,
      max: 100_000,
      label: "Calls per day",
      nullable: true,
    }),
    check("monthlySpendCapCents", input.monthlySpendCapCents, {
      min: 100,
      max: 10_000_000_000,
      label: "Monthly spend cap (in kobo)",
      nullable: true,
    }),
    check("costPerMinuteCents", input.costPerMinuteCents, {
      min: 0,
      max: MAX_COST_PER_MINUTE_CENTS,
      label: "Cost per minute (in kobo)",
      nullable: false,
    }),
  ].filter(Boolean) as string[];
  if (errors.length) return { ok: false, error: errors[0] };
  return { ok: true, value: out };
}

/**
 * Decide whether an outbound call is allowed for a saved number.
 * Checks rolling-hour/rolling-day call counts first, then the calendar-month
 * spend cap. A call is blocked when accrued spend already reaches the cap, or
 * when one more billed minute would cross it.
 */
export function evaluateDialPolicy(
  policy: NumberDialPolicy,
  usage: DialUsage,
): DialPolicyDecision {
  if (
    policy.maxCallsPerHour !== null &&
    usage.callsLastHour >= policy.maxCallsPerHour
  ) {
    return {
      allowed: false,
      code: "rate_hour",
      current: usage.callsLastHour,
      limit: policy.maxCallsPerHour,
      message: `This caller ID reached its limit of ${policy.maxCallsPerHour} outbound call${policy.maxCallsPerHour === 1 ? "" : "s"} per hour.`,
    };
  }
  if (
    policy.maxCallsPerDay !== null &&
    usage.callsLastDay >= policy.maxCallsPerDay
  ) {
    return {
      allowed: false,
      code: "rate_day",
      current: usage.callsLastDay,
      limit: policy.maxCallsPerDay,
      message: `This caller ID reached its limit of ${policy.maxCallsPerDay} outbound call${policy.maxCallsPerDay === 1 ? "" : "s"} per 24 hours.`,
    };
  }
  const spent = estimateSpendCents(
    usage.secondsThisMonth,
    policy.costPerMinuteCents,
  );
  if (policy.monthlySpendCapCents !== null) {
    const cap = policy.monthlySpendCapCents;
    const projected = Math.max(spent, 0) + Math.max(0, policy.costPerMinuteCents);
    if (spent >= cap || (policy.costPerMinuteCents > 0 && projected > cap)) {
      return {
        allowed: false,
        code: "spend_cap",
        current: spent,
        limit: cap,
        message: `This caller ID reached its monthly spend cap of ${formatNaira(cap)} (spent ${formatNaira(spent)}). Raise or clear the cap in Phone numbers to keep dialing.`,
      };
    }
  }
  return { allowed: true, estimatedSpendCents: spent };
}
