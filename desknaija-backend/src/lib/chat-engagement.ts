/**
 * Proactive engagement engine.
 *
 * Pure evaluation helpers decide whether a trigger should fire for a visitor's
 * current page state; DB side effects (dedupe recording) live in the service.
 * No provider SDKs - everything is local logic over visitor context metadata.
 */

export type TriggerKind =
  "time_on_page" | "scroll_depth" | "exit_intent" | "page_views" | "url_match";

export type EngagementTrigger = {
  id: string;
  kind: string;
  status: string;
  config: Record<string, unknown>;
  message: string;
  priority: number;
};

export type VisitorSignal = {
  /** Seconds the visitor has been on the current page. */
  secondsOnPage?: number;
  /** 0-100 percentage of page scrolled. */
  scrollPercent?: number;
  /** True when an exit-intent gesture was detected. */
  exitIntent?: boolean;
  /** Number of pages viewed in this session. */
  pageViews?: number;
  /** Current page URL. */
  pageUrl?: string;
};

/**
 * Evaluate a single trigger against the visitor's signals.
 * Returns true only when the trigger's condition is met.
 */
export function evaluateTrigger(
  trigger: EngagementTrigger,
  signal: VisitorSignal,
): boolean {
  if (trigger.status !== "active") return false;
  const cfg = trigger.config ?? {};
  switch (trigger.kind as TriggerKind) {
    case "time_on_page": {
      const threshold = typeof cfg.seconds === "number" ? cfg.seconds : 30;
      return (signal.secondsOnPage ?? 0) >= threshold;
    }
    case "scroll_depth": {
      const threshold = typeof cfg.percent === "number" ? cfg.percent : 50;
      return (signal.scrollPercent ?? 0) >= threshold;
    }
    case "exit_intent":
      return signal.exitIntent === true;
    case "page_views": {
      const threshold = typeof cfg.count === "number" ? cfg.count : 3;
      return (signal.pageViews ?? 0) >= threshold;
    }
    case "url_match": {
      const pattern = typeof cfg.pattern === "string" ? cfg.pattern : null;
      if (!pattern || !signal.pageUrl) return false;
      return wildcardMatch(pattern, signal.pageUrl);
    }
    default:
      return false;
  }
}

/** Simple glob-style match: `*` matches any sequence of characters. */
export function wildcardMatch(pattern: string, value: string): boolean {
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`, "i").test(value);
}

/**
 * Pick the highest-priority matching trigger (lowest `priority` value wins).
 * Excludes triggers already fired for this visitor/page (caller supplies the set).
 */
export function selectEngagementTrigger(
  triggers: EngagementTrigger[],
  signal: VisitorSignal,
  alreadyFired: Set<string>,
): EngagementTrigger | null {
  return (
    triggers
      .filter((t) => !alreadyFired.has(t.id) && evaluateTrigger(t, signal))
      .sort((a, b) => a.priority - b.priority)[0] ?? null
  );
}

/** Validate a trigger's config shape for its kind. Returns a human-readable error or null. */
export function validateTriggerConfig(
  kind: string,
  config: Record<string, unknown>,
): string | null {
  switch (kind as TriggerKind) {
    case "time_on_page":
      return typeof config.seconds === "number" && config.seconds > 0
        ? null
        : "seconds must be a positive number";
    case "scroll_depth":
      return typeof config.percent === "number" &&
        config.percent > 0 &&
        config.percent <= 100
        ? null
        : "percent must be between 1 and 100";
    case "page_views":
      return typeof config.count === "number" && config.count > 0
        ? null
        : "count must be a positive number";
    case "url_match":
      return typeof config.pattern === "string" && config.pattern.length > 0
        ? null
        : "pattern must be a string";
    case "exit_intent":
      return null;
    default:
      return `Unknown trigger kind: ${kind}`;
  }
}

/** Available agent states and whether they count as "online" for the widget. */
export const AGENT_AVAILABILITY = {
  online: { online: true, label: "Available" },
  away: { online: false, label: "Away" },
  busy: { online: false, label: "Busy" },
  in_meeting: { online: false, label: "In a meeting" },
  focus: { online: false, label: "Focus time" },
} as const;

export type AgentAvailability = keyof typeof AGENT_AVAILABILITY;

export function isAvailabilityOnline(
  value: string | null | undefined,
): boolean {
  return value === "online" || value === null || value === undefined;
}
