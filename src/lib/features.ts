/**
 * Feature flags (Phase 0).
 *
 * Order of precedence:
 *   1. Environment override  FEATURE_<FLAG>=1|0  (for CI / staging / emergency kill-switch)
 *   2. Per-tenant setting    tenants.settings.features.<flag> === true
 *   3. Default               off
 *
 * New modules are always shipped behind a flag and default to off; the legacy
 * path stays intact so a flag can be switched off per tenant as a rollback.
 */

export type FeatureFlag =
  | "rbacV2"
  | "slaMonitor"
  | "customFields"
  | "attachments"
  | "ticketLinks"
  | "emailGraph"
  | "emailInbound"
  | "whatsapp"
  | "teams"
  | "webhooks"
  | "restApi"
  | "liveChat"
  | "callCenter";

export const FEATURE_FLAGS: Record<FeatureFlag, { env: string; description: string }> = {
  rbacV2: {
    env: "FEATURE_RBAC_V2",
    description: "Departments, groups and permission/scope RBAC (Phase 0)",
  },
  slaMonitor: {
    env: "FEATURE_SLA_MONITOR",
    description: "SLA at-risk warnings, breach escalation and SLA-event automations (Phase 1a)",
  },
  customFields: {
    env: "FEATURE_CUSTOM_FIELDS",
    description: "Editable ticket types and custom fields on tickets (Phase 1b)",
  },
  attachments: {
    env: "FEATURE_ATTACHMENTS",
    description: "File attachments on tickets with virus scanning (Phase 1c)",
  },
  ticketLinks: {
    env: "FEATURE_TICKET_LINKS",
    description: "Merge, parent/child links and duplicate detection (Phase 1d)",
  },
  emailGraph: {
    env: "FEATURE_EMAIL_GRAPH",
    description: "Microsoft Graph email channel — inbound ticket ingestion and outbound delivery (Phase 2a)",
  },
  emailInbound: {
    env: "FEATURE_EMAIL_INBOUND",
    description: "Inbound email channel - a forwarding address and signed webhook turn received mail into tickets (Phase 2)",
  },
  whatsapp: {
    env: "FEATURE_WHATSAPP",
    description: "WhatsApp Cloud API channel — inbound ticket ingestion and outbound delivery (Phase 2d)",
  },
  teams: {
    env: "FEATURE_TEAMS",
    description: "Microsoft Teams channel (bot / message extension) — inbound ticket ingestion (Phase 2e)",
  },
  webhooks: {
    env: "FEATURE_WEBHOOKS",
    description: "Signed outbound webhooks with a delivery ledger and retries (Phase 2b)",
  },
  restApi: {
    env: "FEATURE_REST_API",
    description: "Public REST API with scoped API keys, idempotency and rate limits (Phase 2c)",
  },
  liveChat: {
    env: "FEATURE_LIVE_CHAT",
    description: "Live chat widget with proactive engagement, visitor intelligence, and CSAT (Phase 3)",
  },
  callCenter: {
    env: "FEATURE_CALL_CENTER",
    description: "Cloud telephony: local numbers, IVR menus and consented call recording unified with tickets/chat (Phase 3)",
  },
};

const TRUTHY = new Set(["1", "true", "on", "yes"]);
const FALSY = new Set(["0", "false", "off", "no"]);

export function isFeatureEnabled(
  flag: FeatureFlag,
  tenantSettings: unknown,
  env: Record<string, string | undefined> = process.env
): boolean {
  const raw = env[FEATURE_FLAGS[flag].env];
  if (raw !== undefined && raw !== "") {
    const v = raw.trim().toLowerCase();
    if (TRUTHY.has(v)) return true;
    if (FALSY.has(v)) return false;
  }
  const features = (tenantSettings as { features?: Record<string, unknown> } | null | undefined)?.features;
  return features?.[flag] === true;
}

/** Returns a copy of tenant settings with the given feature flag set. */
export function withFeatureFlag(settings: unknown, flag: FeatureFlag, enabled: boolean): Record<string, unknown> {
  const base = (settings && typeof settings === "object" ? settings : {}) as Record<string, unknown>;
  const features = { ...((base.features as Record<string, unknown> | undefined) ?? {}), [flag]: enabled };
  return { ...base, features };
}
