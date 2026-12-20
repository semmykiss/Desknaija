export type BusinessHours = {
  /** 0 = Sunday … 6 = Saturday */
  days: number[];
  /** "HH:MM" in West Africa Time (UTC+1) */
  start: string;
  end: string;
};

export type Holiday = { date: string; name: string };

export type SlaMonitorSettings = {
  /** Send in-app warnings/breach notifications at all (Phase 1a). */
  warningsEnabled?: boolean;
  /** Fire the at-risk warning when this fraction of the SLA window remains (0–1). */
  atRiskPercent?: number;
  /** On breach, also notify users with tenant-scoped ticket.assign (managers/admins). */
  escalateToManagers?: boolean;
};

export type WidgetSettings = {
  title?: string;
  greeting?: string;
  offlineMessage?: string;
  accentColor?: string | null;
  theme?: "light" | "dark" | "auto";
  position?: "bottom-right" | "bottom-left" | "top-right";
  proactiveEnabled?: boolean;
};

export type TenantSettings = {
  businessHours?: BusinessHours;
  holidays?: Holiday[];
  portal?: { welcome?: string; supportEmail?: string };
  sla?: SlaMonitorSettings;
  widget?: WidgetSettings;
};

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

/** Nigerian public holidays — used as defaults and kept editable per workspace. */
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
} {
  const s = (raw ?? {}) as TenantSettings;
  const slaRaw = s.sla ?? {};
  const pct = typeof slaRaw.atRiskPercent === "number" && slaRaw.atRiskPercent > 0 && slaRaw.atRiskPercent <= 1
    ? slaRaw.atRiskPercent
    : DEFAULT_SLA_MONITOR.atRiskPercent;
  return {
    ...s,
    businessHours: s.businessHours ?? DEFAULT_BUSINESS_HOURS,
    holidays: s.holidays ?? NIGERIAN_HOLIDAYS_2026,
    sla: {
      warningsEnabled: slaRaw.warningsEnabled ?? DEFAULT_SLA_MONITOR.warningsEnabled,
      atRiskPercent: pct,
      escalateToManagers: slaRaw.escalateToManagers ?? DEFAULT_SLA_MONITOR.escalateToManagers,
    },
  };
}

export const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
