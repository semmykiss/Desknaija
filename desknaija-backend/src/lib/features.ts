/**
 * Feature flags.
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
  | "socialChannels"
  | "sms"
  | "webhooks"
  | "restApi"
  | "liveChat"
  | "callCenter"
  | "importExport"
  | "scim"
  | "workflowBuilder"
  | "chatRouting"
  | "billing"
  | "aiCopilot"
  | "platformConsole";

export const FEATURE_FLAGS: Record<
  FeatureFlag,
  { env: string; description: string }
> = {
  rbacV2: {
    env: "FEATURE_RBAC_V2",
    description: "Departments, groups and permission/scope RBAC",
  },
  slaMonitor: {
    env: "FEATURE_SLA_MONITOR",
    description:
      "SLA at-risk warnings, breach escalation and SLA-event automations",
  },
  customFields: {
    env: "FEATURE_CUSTOM_FIELDS",
    description: "Editable ticket types and custom fields on tickets",
  },
  attachments: {
    env: "FEATURE_ATTACHMENTS",
    description: "File attachments on tickets with virus scanning",
  },
  ticketLinks: {
    env: "FEATURE_TICKET_LINKS",
    description: "Merge, parent/child links and duplicate detection",
  },
  emailGraph: {
    env: "FEATURE_EMAIL_GRAPH",
    description:
      "Email channels - OAuth support mailboxes (Microsoft 365 / Outlook, Google / Google Workspace, Zoho Mail), IMAP/SMTP mailboxes, Microsoft Graph app mailboxes and generic SMTP connections (ZeptoMail, Brevo, ...), plus inbound ingestion",
  },
  emailInbound: {
    env: "FEATURE_EMAIL_INBOUND",
    description:
      "Inbound email channel - a forwarding address and signed webhook turn received mail into tickets",
  },
  whatsapp: {
    env: "FEATURE_WHATSAPP",
    description:
      "WhatsApp Cloud API channel - inbound ticket ingestion and outbound delivery",
  },
  teams: {
    env: "FEATURE_TEAMS",
    description:
      "Microsoft Teams channel (bot / message extension) - inbound ticket ingestion",
  },
  socialChannels: {
    env: "FEATURE_SOCIAL_CHANNELS",
    description:
      "Facebook, Instagram and X channels - webhook delivery turns customer messages into tickets",
  },
  sms: {
    env: "FEATURE_SMS",
    description:
      "SMS gateways - TextBee Android devices and generic HTTP SMS providers for inbound tickets and outbound replies",
  },
  webhooks: {
    env: "FEATURE_WEBHOOKS",
    description: "Signed outbound webhooks with a delivery ledger and retries",
  },
  restApi: {
    env: "FEATURE_REST_API",
    description:
      "Public REST API with scoped API keys, idempotency and rate limits",
  },
  liveChat: {
    env: "FEATURE_LIVE_CHAT",
    description:
      "Live chat widget with proactive engagement, visitor context and CSAT",
  },
  callCenter: {
    env: "FEATURE_CALL_CENTER",
    description:
      "Cloud telephony: local numbers, IVR menus and consented call recording, connected to tickets and chat",
  },
  importExport: {
    env: "FEATURE_IMPORT_EXPORT",
    description:
      "Bulk CSV/JSON export and CSV import for customers, tickets and knowledge base articles",
  },
  scim: {
    env: "FEATURE_SCIM",
    description:
      "SCIM 2.0 user/group provisioning for identity providers such as Entra ID and Okta",
  },
  workflowBuilder: {
    env: "FEATURE_WORKFLOW_BUILDER",
    description:
      "Multi-step ticket workflow builder with dry-run testing and approval requests",
  },
  chatRouting: {
    env: "FEATURE_CHAT_ROUTING",
    description:
      "Per-tenant live chat routing rules (keyword/URL to department + round-robin assignment to online agents)",
  },
  billing: {
    env: "FEATURE_BILLING",
    description:
      "Self-serve billing and subscriptions: plan checkout, proration, invoices, dunning and payment methods",
  },
  aiCopilot: {
    env: "FEATURE_AI_COPILOT",
    description:
      "Reply suggestions for agents: knowledge-base-grounded drafts, ticket summaries and suggested answers",
  },
  platformConsole: {
    env: "FEATURE_PLATFORM_CONSOLE",
    description:
      "Operator-only platform console: tenant provisioning with subdomains, licensing and platform owners",
  },
};

const TRUTHY = new Set(["1", "true", "on", "yes"]);
const FALSY = new Set(["0", "false", "off", "no"]);

export function isFeatureEnabled(
  flag: FeatureFlag,
  tenantSettings: unknown,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const raw = env[FEATURE_FLAGS[flag].env];
  if (raw !== undefined && raw !== "") {
    const v = raw.trim().toLowerCase();
    if (TRUTHY.has(v)) return true;
    if (FALSY.has(v)) return false;
  }
  const features = (
    tenantSettings as { features?: Record<string, unknown> } | null | undefined
  )?.features;
  return features?.[flag] === true;
}

/** Returns a copy of tenant settings with the given feature flag set. */
export function withFeatureFlag(
  settings: unknown,
  flag: FeatureFlag,
  enabled: boolean,
): Record<string, unknown> {
  const base = (
    settings && typeof settings === "object" ? settings : {}
  ) as Record<string, unknown>;
  const features = {
    ...((base.features as Record<string, unknown> | undefined) ?? {}),
    [flag]: enabled,
  };
  return { ...base, features };
}
