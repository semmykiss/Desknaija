/**
 * Pure IVR menu engine.
 *
 * Given an IVR menu and a caller's digits, decide the next action. No DB or
 * network side effects - the service layer loads the menu and records the path.
 * Actions map to: create a ticket, route to a department, jump to another
 * menu, or hang up.
 */

export type IvrRoute = {
  type:
    | "ticket"
    | "department"
    | "menu"
    | "forward"
    | "voicemail"
    | "client"
    | "hangup";
  /** Department/menu id, or an E.164 number / `sip:` URI for `forward`. */
  target?: string;
  label?: string;
};

export type IvrMenu = {
  id: string;
  greeting: string;
  routes: Record<string, IvrRoute>;
  fallback: IvrRoute;
  status?: string;
};

export type IvrDecision = {
  route: IvrRoute;
  /** The key that matched, or null when the fallback was used. */
  matchedKey: string | null;
  /** True when the caller pressed something not in the menu. */
  usedFallback: boolean;
};

/** Normalize raw DTMF digits: strip whitespace/pause characters. */
export function normalizeDigits(input: string): string {
  return input.replace(/[\s*#Ww,]/g, "");
}

/**
 * Resolve a route from the pressed digits. Only the first significant digit
 * is used (menus are single-level by design; sub-menus are separate records).
 */
export function resolveIvrRoute(menu: IvrMenu, digits: string): IvrDecision {
  if (menu.status === "disabled") {
    return { route: { type: "hangup" }, matchedKey: null, usedFallback: true };
  }
  const key = normalizeDigits(digits).charAt(0);
  if (key && menu.routes[key]) {
    return { route: menu.routes[key], matchedKey: key, usedFallback: false };
  }
  return {
    route: menu.fallback ?? { type: "hangup" },
    matchedKey: null,
    usedFallback: true,
  };
}

/** Validate a route's shape. Returns an error string or null. */
export function validateIvrRoute(route: unknown): string | null {
  if (!route || typeof route !== "object") return "Route must be an object";
  const r = route as Partial<IvrRoute>;
  if (
    ![
      "ticket",
      "department",
      "menu",
      "forward",
      "voicemail",
      "client",
      "hangup",
    ].includes(r.type ?? "")
  ) {
    return "Route type must be ticket, department, menu, forward, voicemail, client or hangup";
  }
  // Department/menu need a record id; forward needs a phone number or SIP URI.
  // A `ticket` route just opens a ticket and `hangup` ends the call.
  if (
    (r.type === "department" || r.type === "menu") &&
    (!r.target || typeof r.target !== "string")
  ) {
    return "Route target is required for department and menu routes";
  }
  if (r.type === "forward") {
    const target = r.target?.trim();
    if (!target)
      return "Forward route requires a phone number or sip: address";
    const looksLikeSip = /^sips?:/i.test(target);
    const looksLikePhone = /^\+?[0-9][0-9\s().-]{5,18}$/.test(target);
    if (!looksLikeSip && !looksLikePhone)
      return "Forward target must be a phone number or sip: address";
  }
  return null;
}

/** Validate all routes in a menu definition. */
export function validateIvrMenu(
  routes: unknown,
  fallback: unknown,
): string | null {
  if (!routes || typeof routes !== "object" || Array.isArray(routes))
    return "routes must be an object";
  for (const [key, route] of Object.entries(
    routes as Record<string, unknown>,
  )) {
    if (!/^\d$/.test(key)) return `Route key "${key}" must be a single digit`;
    const error = validateIvrRoute(route);
    if (error) return `Route ${key}: ${error}`;
  }
  return validateIvrRoute(fallback);
}

/** Generate TwiML for a greeting + gather (kept as a helper - the service renders TwiML too). */
export function escapeTwiml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
