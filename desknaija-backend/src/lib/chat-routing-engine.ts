/**
 * Tier 2 live chat routing engine (pure, no DB).
 *
 * Picks the highest-priority active rule matching a visitor's first message
 * and/or page URL, then describes how to choose an online agent. The DB
 * service applies the strategy against live availability + round-robin
 * cursors; this module stays deterministic and unit-testable.
 */
export const ROUTING_MATCH_MODES = ["any_match", "all_match"] as const;
export const ROUTING_STRATEGIES = ["round_robin", "least_loaded"] as const;

export type RoutingRule = {
  id: string;
  name: string;
  status: string;
  matchMode: string;
  keywords: string[];
  urlPattern: string | null;
  departmentId: string | null;
  groupId: string | null;
  strategy: string;
  priority: number;
};

export type VisitorRoutingSignal = {
  /** Visitor's first message (or subject), lower-cased for matching. */
  message?: string | null;
  /** Current page URL of the visitor. */
  pageUrl?: string | null;
};

/** Glob-style match: `*` matches any sequence of characters (case-insensitive). */
export function wildcardMatch(pattern: string, value: string): boolean {
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`, "i").test(value);
}

/** True when the rule's keywords and URL pattern match the visitor signal. */
export function evaluateRoutingRule(
  rule: RoutingRule,
  signal: VisitorRoutingSignal,
): boolean {
  if (rule.status !== "active") return false;

  const keywords = (rule.keywords ?? [])
    .map((k) => String(k).trim().toLowerCase())
    .filter(Boolean);
  const message = (signal.message ?? "").toLowerCase();
  const keywordHits = keywords.filter((kw) => message.includes(kw));
  const urlHit = rule.urlPattern
    ? wildcardMatch(rule.urlPattern, signal.pageUrl ?? "")
    : false;

  const hasConditions = keywords.length > 0 || Boolean(rule.urlPattern);
  if (!hasConditions) return false; // an empty rule matches nothing (no accidental catch-all)

  // Keywords within a field are alternatives: the keyword condition is
  // satisfied when at least one keyword matches. Match mode then decides
  // whether the keyword and URL conditions must *both* hold or either one.
  const keywordCondition = keywords.length > 0 ? keywordHits.length > 0 : false;
  const conditions = [keywordCondition, ...(rule.urlPattern ? [urlHit] : [])];
  return rule.matchMode === "all_match"
    ? conditions.every(Boolean)
    : conditions.some(Boolean);
}

/** Highest-priority matching rule wins (lowest priority value, then name). */
export function selectRoutingRule(
  rules: RoutingRule[],
  signal: VisitorRoutingSignal,
): RoutingRule | null {
  return (
    rules
      .filter((r) => evaluateRoutingRule(r, signal))
      .sort(
        (a, b) => a.priority - b.priority || a.name.localeCompare(b.name),
      )[0] ?? null
  );
}

export type RoutingCandidate = {
  userId: string;
  name: string;
  /** Round-robin cursor timestamp (null when never assigned by this rule). */
  lastAssignedAt: Date | string | null;
  /** Open/active chat load for least-loaded strategy. */
  load?: number;
};

/**
 * Choose an agent from candidates. `round_robin` picks the least recently
 * assigned (null cursors first), `least_loaded` picks the smallest chat load.
 * Ties break on name for stability. Returns null when there are no candidates.
 */
export function selectRoutingAgent(
  rule: RoutingRule,
  candidates: RoutingCandidate[],
  now: Date = new Date(),
): RoutingCandidate | null {
  if (!candidates.length) return null;
  const sorted = [...candidates];

  if (rule.strategy === "least_loaded") {
    sorted.sort((a, b) => {
      const loadDiff = (a.load ?? 0) - (b.load ?? 0);
      if (loadDiff !== 0) return loadDiff;
      // Equal load: break on name only, so the choice is stable regardless of
      // how recently an agent was assigned by a different rule.
      return a.name.localeCompare(b.name);
    });
  } else {
    sorted.sort((a, b) => {
      const timeDiff =
        cursorTime(a.lastAssignedAt) - cursorTime(b.lastAssignedAt);
      if (timeDiff !== 0) return timeDiff;
      return a.name.localeCompare(b.name);
    });
    void now;
  }
  return sorted[0];
}

function cursorTime(value: Date | string | null | undefined): number {
  if (value === null || value === undefined) return Number.NEGATIVE_INFINITY;
  const t = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(t) ? t : Number.NEGATIVE_INFINITY;
}

export type RoutingRuleInput = {
  name?: unknown;
  description?: unknown;
  matchMode?: unknown;
  keywords?: unknown;
  urlPattern?: unknown;
  departmentId?: unknown;
  groupId?: unknown;
  strategy?: unknown;
  status?: unknown;
  priority?: unknown;
};

export type RoutingRuleValue = {
  name?: string;
  description?: string | null;
  matchMode?: RoutingRule["matchMode"];
  keywords?: string[];
  urlPattern?: string | null;
  departmentId?: string | null;
  groupId?: string | null;
  strategy?: RoutingRule["strategy"];
  status?: string;
  priority?: number;
};

export type RuleValidation =
  { ok: true; value: RoutingRuleValue } | { ok: false; error: string };

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validate + normalise user-supplied routing-rule input. */
export function validateRoutingRule(
  input: unknown,
  partial = false,
): RuleValidation {
  if (!input || typeof input !== "object" || Array.isArray(input))
    return { ok: false, error: "Rule must be an object" };
  const i = input as RoutingRuleInput;

  const name =
    i.name === undefined && partial
      ? undefined
      : typeof i.name === "string"
        ? i.name.trim()
        : null;
  if (!partial && (!name || name!.length < 2 || name!.length > 150)) {
    return { ok: false, error: "Name must be 2-150 characters" };
  }
  if (
    partial &&
    name !== undefined &&
    (name!.length < 2 || name!.length > 150)
  ) {
    return { ok: false, error: "Name must be 2-150 characters" };
  }

  const matchMode =
    i.matchMode === undefined && partial
      ? undefined
      : (i.matchMode ?? "any_match");
  if (
    matchMode !== undefined &&
    !ROUTING_MATCH_MODES.includes(
      matchMode as (typeof ROUTING_MATCH_MODES)[number],
    )
  ) {
    return { ok: false, error: "matchMode must be any_match or all_match" };
  }

  const strategy =
    i.strategy === undefined && partial
      ? undefined
      : (i.strategy ?? "round_robin");
  if (
    strategy !== undefined &&
    !ROUTING_STRATEGIES.includes(
      strategy as (typeof ROUTING_STRATEGIES)[number],
    )
  ) {
    return { ok: false, error: "strategy must be round_robin or least_loaded" };
  }

  let keywords: string[] | undefined;
  if (i.keywords !== undefined) {
    if (!Array.isArray(i.keywords) || i.keywords.length > 50) {
      return {
        ok: false,
        error: "keywords must be a list of at most 50 strings",
      };
    }
    keywords = i.keywords
      .filter((k): k is string => typeof k === "string")
      .map((k) => k.trim().slice(0, 100))
      .filter(Boolean);
  } else if (!partial) {
    keywords = [];
  }

  const urlPattern =
    i.urlPattern === undefined && partial
      ? undefined
      : i.urlPattern === null || i.urlPattern === ""
        ? null
        : typeof i.urlPattern === "string" && i.urlPattern.length <= 1000
          ? i.urlPattern.trim()
          : null;
  if (
    i.urlPattern !== undefined &&
    i.urlPattern !== null &&
    i.urlPattern !== "" &&
    typeof i.urlPattern !== "string"
  ) {
    return { ok: false, error: "urlPattern must be a string" };
  }

  for (const field of ["departmentId", "groupId"] as const) {
    const v = i[field];
    if (
      v !== undefined &&
      v !== null &&
      v !== "" &&
      (typeof v !== "string" || !UUID_RE.test(v))
    ) {
      return { ok: false, error: `${field} must be a valid id` };
    }
  }

  const status =
    i.status === undefined && partial ? undefined : (i.status ?? "active");
  if (
    status !== undefined &&
    !["active", "disabled"].includes(String(status))
  ) {
    return { ok: false, error: "status must be active or disabled" };
  }

  const priority =
    i.priority === undefined && partial ? undefined : Number(i.priority ?? 100);
  if (
    priority !== undefined &&
    (!Number.isFinite(priority) || priority < 0 || priority > 100000)
  ) {
    return {
      ok: false,
      error: "priority must be a number between 0 and 100000",
    };
  }

  const description =
    i.description === undefined && partial
      ? undefined
      : i.description === null || i.description === ""
        ? null
        : typeof i.description === "string"
          ? i.description.trim().slice(0, 300)
          : null;
  if (
    i.description !== undefined &&
    i.description !== null &&
    typeof i.description !== "string"
  ) {
    return { ok: false, error: "description must be a string" };
  }

  return {
    ok: true,
    value: {
      ...(name !== undefined ? { name: name! } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(matchMode !== undefined
        ? { matchMode: matchMode as RoutingRule["matchMode"] }
        : {}),
      ...(keywords !== undefined ? { keywords } : {}),
      ...(urlPattern !== undefined ? { urlPattern } : {}),
      departmentId: (i.departmentId as string | null | undefined) ?? null,
      groupId: (i.groupId as string | null | undefined) ?? null,
      ...(strategy !== undefined
        ? { strategy: strategy as RoutingRule["strategy"] }
        : {}),
      ...(status !== undefined ? { status: status as string } : {}),
      ...(priority !== undefined ? { priority: Math.trunc(priority) } : {}),
    },
  };
}

/** Human-readable summary for the management UI. */
export function describeRoutingRule(rule: RoutingRule): string {
  const parts: string[] = [];
  if (rule.keywords.length) parts.push(`keywords: ${rule.keywords.join(", ")}`);
  if (rule.urlPattern) parts.push(`URL ${rule.urlPattern}`);
  const join = rule.matchMode === "all_match" ? " and " : " or ";
  return parts.length ? parts.join(join) : "No conditions";
}
