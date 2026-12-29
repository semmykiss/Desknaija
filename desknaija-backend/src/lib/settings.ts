import {
  DEFAULT_PORTAL_ACCENT,
  DEFAULT_PORTAL_WELCOME,
  normalizeAccentColor,
} from "./portal-shared";
import {
  normalizeWhatsAppSettings,
  type WhatsAppBusinessHours,
  type WhatsAppSettings,
} from "./channels/whatsapp-settings";

export type BusinessHours = {
  /** 0 = Sunday … 6 = Saturday */
  days: number[];
  /** "HH:MM" in West Africa Time (UTC+1) */
  start: string;
  end: string;
};

export type Holiday = { date: string; name: string };

export type SlaMonitorSettings = {
  /** Send in-app warnings/breach notifications at all. */
  warningsEnabled?: boolean;
  /** Fire the at-risk warning when this fraction of the SLA window remains (0-1). */
  atRiskPercent?: number;
  /** On breach, also notify users with tenant-scoped ticket.assign (managers/admins). */
  escalateToManagers?: boolean;
};

export type EmailNotificationSettings = {
  /** Master switch for notification email. Invites, password resets and test sends always go out. */
  enabled?: boolean;
  /** Email customers when an agent replies to their request. */
  replies?: boolean;
  /** Email customers an automation's auto-acknowledgement. */
  acknowledgements?: boolean;
  /** Email customers the CSAT survey when a request is resolved. */
  csat?: boolean;
  /** Also email agents/admins when they receive an in-app notification. */
  agentNotifications?: boolean;
};

export type EmailSettings = {
  /** Display name for the From header, e.g. "Acme Support". */
  fromName?: string;
  /** Sender address for outbound email (SMTP/Resend/stub; Graph uses its mailbox). */
  fromEmail?: string;
  notifications?: EmailNotificationSettings;
};

export const DEFAULT_EMAIL_NOTIFICATIONS: Required<EmailNotificationSettings> =
  {
    enabled: true,
    replies: true,
    acknowledgements: true,
    csat: true,
    agentNotifications: false,
  };

export type PortalSettings = {
  /** Welcome copy shown on the portal home hero. */
  welcome?: string;
  /** Public support address shown in the portal and used as Reply-To. */
  supportEmail?: string;
  /** Customer-facing brand name (defaults to the workspace name). */
  brandName?: string;
  tagline?: string;
  /** Logo image URL (http/https or a same-origin absolute path). */
  logoUrl?: string;
  /** Accent hex colour (#rrggbb); null/empty uses the default purple. */
  accentColor?: string | null;
};

export type WidgetSettings = {
  title?: string;
  greeting?: string;
  offlineMessage?: string;
  accentColor?: string | null;
  theme?: "light" | "dark" | "auto";
  position?: "bottom-right" | "bottom-left" | "top-right";
  proactiveEnabled?: boolean;
  /** Multilingual widget: default language + enabled languages + custom strings. */
  defaultLocale?: string;
  enabledLocales?: string[];
  translations?: Record<string, Partial<Record<string, string>>>;
};

export type CustomizationSettings = {
  /** Selected industry preset key (see src/lib/industry-presets.ts). */
  industry?: string | null;
  /** Workspace terminology overrides; normalised by src/lib/terminology.ts. */
  terminology?: Partial<import("./terminology").Terminology>;
  /** ISO timestamps of the last preset application per key. */
  appliedPresets?: Record<string, string>;
};

export type TenantSettings = {
  businessHours?: BusinessHours;
  holidays?: Holiday[];
  portal?: PortalSettings;
  sla?: SlaMonitorSettings;
  widget?: WidgetSettings;
  email?: EmailSettings;
  customization?: CustomizationSettings;
  whatsapp?: Partial<Omit<WhatsAppSettings, "businessHours">> & {
    businessHours?: Partial<WhatsAppBusinessHours>;
  };
};

export type { WhatsAppSettings };

export type NormalizedPortalSettings = {
  welcome: string;
  supportEmail: string;
  brandName: string;
  tagline: string;
  logoUrl: string;
  accentColor: string | null;
};

export { DEFAULT_PORTAL_ACCENT, DEFAULT_PORTAL_WELCOME };

export const DEFAULT_SLA_MONITOR: Required<SlaMonitorSettings> = {
  warningsEnabled: true,
  atRiskPercent: 0.25,
  escalateToManagers: true,
};

export const DEFAULT_BUSINESS_HOURS: BusinessHours = {
  days: [1, 2, 3, 4, 5],
  start: "09:00",
  end: "18:00",
};

/** Nigerian public holidays - used as defaults and kept editable per workspace. */
export const NIGERIAN_HOLIDAYS_2026: Holiday[] = [
  { date: "2026-01-01", name: "New Year's Day" },
  { date: "2026-03-20", name: "Eid al-Fitr (estimated)" },
  { date: "2026-04-03", name: "Good Friday" },
  { date: "2026-04-06", name: "Easter Monday" },
  { date: "2026-05-01", name: "Workers' Day" },
  { date: "2026-05-27", name: "Eid al-Adha (estimated)" },
  { date: "2026-06-12", name: "Democracy Day" },
  { date: "2026-10-01", name: "Independence Day" },
  { date: "2026-12-25", name: "Christmas Day" },
  { date: "2026-12-26", name: "Boxing Day" },
];

export function getSettings(raw: unknown): TenantSettings & {
  businessHours: BusinessHours;
  holidays: Holiday[];
  sla: Required<SlaMonitorSettings>;
  portal: NormalizedPortalSettings;
  email: {
    fromName?: string;
    fromEmail?: string;
    notifications: Required<EmailNotificationSettings>;
  };
  whatsapp: WhatsAppSettings;
} {
  const s = (raw ?? {}) as TenantSettings;
  const slaRaw = s.sla ?? {};
  const pct =
    typeof slaRaw.atRiskPercent === "number" &&
    slaRaw.atRiskPercent > 0 &&
    slaRaw.atRiskPercent <= 1
      ? slaRaw.atRiskPercent
      : DEFAULT_SLA_MONITOR.atRiskPercent;
  const emailRaw = s.email && typeof s.email === "object" ? s.email : {};
  const notifRaw =
    emailRaw.notifications && typeof emailRaw.notifications === "object"
      ? emailRaw.notifications
      : {};
  const fromName =
    typeof emailRaw.fromName === "string" ? emailRaw.fromName.trim() : "";
  const fromEmail =
    typeof emailRaw.fromEmail === "string"
      ? emailRaw.fromEmail.trim().toLowerCase()
      : "";
  const portalRaw = s.portal && typeof s.portal === "object" ? s.portal : {};
  const portalText = (value: unknown) =>
    typeof value === "string" ? value.trim() : "";
  return {
    ...s,
    businessHours: s.businessHours ?? DEFAULT_BUSINESS_HOURS,
    holidays: s.holidays ?? NIGERIAN_HOLIDAYS_2026,
    whatsapp: normalizeWhatsAppSettings(s.whatsapp),
    sla: {
      warningsEnabled:
        slaRaw.warningsEnabled ?? DEFAULT_SLA_MONITOR.warningsEnabled,
      atRiskPercent: pct,
      escalateToManagers:
        slaRaw.escalateToManagers ?? DEFAULT_SLA_MONITOR.escalateToManagers,
    },
    portal: {
      welcome: portalText(portalRaw.welcome),
      supportEmail: portalText(portalRaw.supportEmail),
      brandName: portalText(portalRaw.brandName),
      tagline: portalText(portalRaw.tagline),
      logoUrl: portalText(portalRaw.logoUrl),
      accentColor: normalizeAccentColor(portalRaw.accentColor),
    },
    email: {
      ...(fromName ? { fromName } : {}),
      ...(fromEmail ? { fromEmail } : {}),
      notifications: {
        enabled: notifRaw.enabled ?? DEFAULT_EMAIL_NOTIFICATIONS.enabled,
        replies: notifRaw.replies ?? DEFAULT_EMAIL_NOTIFICATIONS.replies,
        acknowledgements:
          notifRaw.acknowledgements ??
          DEFAULT_EMAIL_NOTIFICATIONS.acknowledgements,
        csat: notifRaw.csat ?? DEFAULT_EMAIL_NOTIFICATIONS.csat,
        agentNotifications:
          notifRaw.agentNotifications ??
          DEFAULT_EMAIL_NOTIFICATIONS.agentNotifications,
      },
    },
  };
}

export const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
