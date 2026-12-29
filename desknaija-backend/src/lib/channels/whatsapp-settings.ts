/**
 * Per-tenant WhatsApp routing settings (stored in `tenants.settings.whatsapp`).
 *
 * Pure parsing/defaults so both the settings API and the routing engine agree
 * on the same shape. Defaults match the product requirement: Mon-Fri
 * 08:00-17:00 Africa/Lagos, round-robin assignment, after-hours auto-reply.
 */
export type WhatsAppAssignmentStrategy = "manual" | "round_robin";

export type WhatsAppBusinessHours = {
  /** 0 = Sunday ... 6 = Saturday, in the configured timezone. */
  days: number[];
  /** "HH:MM" local time, inclusive start. */
  start: string;
  /** "HH:MM" local time, exclusive end. */
  end: string;
  /** IANA timezone name. */
  timezone: string;
};

export type WhatsAppBotMenuItem = {
  /** Digit/word the customer replies with (matched case-insensitively). */
  key: string;
  /** Human-readable option shown in the menu message. */
  label: string;
};

export type WhatsAppBotSettings = {
  /** Triage bot is enabled by default; tenants can disable it. */
  enabled: boolean;
  /** Editable menu options, e.g. 1 Sales / 2 Support / 3 Accounts / 4 agent. */
  menu: WhatsAppBotMenuItem[];
  /** Replies matching any of these (case-insensitive) hand over to a human. */
  handoverKeywords: string[];
  /** Hand over after this many unrecognised replies in a row. */
  unrecognizedLimit: number;
};

export type WhatsAppRetentionSettings = {
  /** Months after ticket resolution before WhatsApp media is purged. */
  months: number;
};

export type WhatsAppSettings = {
  assignment: WhatsAppAssignmentStrategy;
  businessHours: WhatsAppBusinessHours;
  afterHoursMessage: string;
  afterHoursAutoReply: boolean;
  bot: WhatsAppBotSettings;
  retention: WhatsAppRetentionSettings;
};

export const DEFAULT_WHATSAPP_BUSINESS_HOURS: WhatsAppBusinessHours = {
  days: [1, 2, 3, 4, 5],
  start: "08:00",
  end: "17:00",
  timezone: "Africa/Lagos",
};

export const DEFAULT_WHATSAPP_AFTER_HOURS_MESSAGE =
  "Thanks for messaging us. Our team is currently offline and will reply during business hours (Mon-Fri, 08:00-17:00 WAT).";

export const WHATSAPP_ASSIGNMENT_STRATEGIES: WhatsAppAssignmentStrategy[] = [
  "manual",
  "round_robin",
];

export const DEFAULT_WHATSAPP_BOT_MENU: WhatsAppBotMenuItem[] = [
  { key: "1", label: "Sales" },
  { key: "2", label: "Support" },
  { key: "3", label: "Accounts" },
  { key: "4", label: "Talk to an agent" },
];

export const DEFAULT_WHATSAPP_BOT_HANDOVER_KEYWORDS = [
  "4",
  "agent",
  "human",
];

export const DEFAULT_WHATSAPP_BOT: WhatsAppBotSettings = {
  enabled: true,
  menu: DEFAULT_WHATSAPP_BOT_MENU,
  handoverKeywords: DEFAULT_WHATSAPP_BOT_HANDOVER_KEYWORDS,
  unrecognizedLimit: 2,
};

export const DEFAULT_WHATSAPP_RETENTION_MONTHS = 24;
export const MIN_WHATSAPP_RETENTION_MONTHS = 1;
export const MAX_WHATSAPP_RETENTION_MONTHS = 120;

function normaliseBotMenu(raw: unknown): WhatsAppBotMenuItem[] {
  if (!Array.isArray(raw)) return [...DEFAULT_WHATSAPP_BOT.menu];
  const items: WhatsAppBotMenuItem[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    const key =
      typeof item.key === "string" ? item.key.trim().toLowerCase() : "";
    const label =
      typeof item.label === "string" ? item.label.trim() : "";
    if (!key || !label || key.length > 20 || label.length > 80) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ key, label });
    if (items.length >= 9) break;
  }
  return items.length ? items : [...DEFAULT_WHATSAPP_BOT.menu];
}

function normaliseBot(raw: unknown): WhatsAppBotSettings {
  const input =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const keywordsRaw = Array.isArray(input.handoverKeywords)
    ? input.handoverKeywords
    : null;
  const keywords = keywordsRaw
    ? [
        ...new Set(
          keywordsRaw
            .filter((k): k is string => typeof k === "string")
            .map((k) => k.trim().toLowerCase())
            .filter((k) => k && k.length <= 40),
        ),
      ]
    : [...DEFAULT_WHATSAPP_BOT.handoverKeywords];
  const limitRaw = input.unrecognizedLimit;
  const unrecognizedLimit =
    typeof limitRaw === "number" &&
    Number.isInteger(limitRaw) &&
    limitRaw >= 1 &&
    limitRaw <= 5
      ? limitRaw
      : DEFAULT_WHATSAPP_BOT.unrecognizedLimit;
  return {
    enabled:
      typeof input.enabled === "boolean"
        ? input.enabled
        : DEFAULT_WHATSAPP_BOT.enabled,
    menu: normaliseBotMenu(input.menu),
    handoverKeywords: keywords.length
      ? keywords
      : [...DEFAULT_WHATSAPP_BOT.handoverKeywords],
    unrecognizedLimit,
  };
}

function normaliseRetention(raw: unknown): WhatsAppRetentionSettings {
  const input =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const months =
    typeof input.months === "number" &&
    Number.isInteger(input.months) &&
    input.months >= MIN_WHATSAPP_RETENTION_MONTHS &&
    input.months <= MAX_WHATSAPP_RETENTION_MONTHS
      ? input.months
      : DEFAULT_WHATSAPP_RETENTION_MONTHS;
  return { months };
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function normaliseBusinessHours(raw: unknown): WhatsAppBusinessHours {
  const input =
    raw && typeof raw === "object"
      ? (raw as Record<string, unknown>)
      : {};
  const daysRaw = Array.isArray(input.days) ? input.days : null;
  const days = daysRaw
    ? [...new Set(daysRaw.filter((d): d is number =>
        typeof d === "number" && Number.isInteger(d) && d >= 0 && d <= 6,
      ))].sort((a, b) => a - b)
    : [...DEFAULT_WHATSAPP_BUSINESS_HOURS.days];
  const start =
    typeof input.start === "string" && TIME_RE.test(input.start.trim())
      ? input.start.trim()
      : DEFAULT_WHATSAPP_BUSINESS_HOURS.start;
  const end =
    typeof input.end === "string" && TIME_RE.test(input.end.trim())
      ? input.end.trim()
      : DEFAULT_WHATSAPP_BUSINESS_HOURS.end;
  const tzRaw =
    typeof input.timezone === "string" ? input.timezone.trim() : "";
  const timezone = tzRaw && isValidTimeZone(tzRaw)
    ? tzRaw
    : DEFAULT_WHATSAPP_BUSINESS_HOURS.timezone;
  return { days, start, end, timezone };
}

export function normalizeWhatsAppSettings(raw: unknown): WhatsAppSettings {
  const input =
    raw && typeof raw === "object"
      ? (raw as Record<string, unknown>)
      : {};
  const assignment =
    input.assignment === "manual" || input.assignment === "round_robin"
      ? input.assignment
      : "round_robin";
  // Saved string wins (an empty/whitespace string disables the message);
  // missing value uses the default; explicit null disables it.
  const afterHoursMessage =
    typeof input.afterHoursMessage === "string"
      ? input.afterHoursMessage.trim().slice(0, 600)
      : input.afterHoursMessage === null
        ? ""
        : DEFAULT_WHATSAPP_AFTER_HOURS_MESSAGE;
  return {
    assignment,
    businessHours: normaliseBusinessHours(input.businessHours),
    afterHoursMessage,
    afterHoursAutoReply:
      typeof input.afterHoursAutoReply === "boolean"
        ? input.afterHoursAutoReply
        : true,
    bot: normaliseBot(input.bot),
    retention: normaliseRetention(input.retention),
  };
}

/** Merge a validated partial update into the current normalised settings. */
export function mergeWhatsAppSettings(
  currentRaw: unknown,
  patch: {
    assignment?: WhatsAppAssignmentStrategy;
    businessHours?: Partial<WhatsAppBusinessHours>;
    afterHoursMessage?: string | null;
    afterHoursAutoReply?: boolean;
    bot?: {
      enabled?: boolean;
      menu?: WhatsAppBotMenuItem[];
      handoverKeywords?: string[];
      unrecognizedLimit?: number;
    };
    retention?: { months?: number };
  },
): WhatsAppSettings {
  const current = normalizeWhatsAppSettings(currentRaw);
  const hoursPatch = patch.businessHours ?? {};
  const botPatch = patch.bot ?? {};
  const bot = {
    enabled: botPatch.enabled ?? current.bot.enabled,
    menu: botPatch.menu ?? current.bot.menu,
    handoverKeywords:
      botPatch.handoverKeywords ?? current.bot.handoverKeywords,
    unrecognizedLimit:
      botPatch.unrecognizedLimit ?? current.bot.unrecognizedLimit,
  };
  return normalizeWhatsAppSettings({
    ...current,
    ...(patch.assignment !== undefined
      ? { assignment: patch.assignment }
      : {}),
    ...(patch.afterHoursMessage !== undefined
      ? { afterHoursMessage: patch.afterHoursMessage }
      : {}),
    ...(patch.afterHoursAutoReply !== undefined
      ? { afterHoursAutoReply: patch.afterHoursAutoReply }
      : {}),
    businessHours: {
      ...current.businessHours,
      ...hoursPatch,
    },
    bot,
    retention: {
      ...current.retention,
      ...(patch.retention?.months !== undefined
        ? { months: patch.retention.months }
        : {}),
    },
  });
}

