/**
 * Job-description module catalogue for direct per-agent access assignment.
 *
 * A module bundles the permission codes a person needs to use one area of the
 * product at "view" (read/participate) or "manage" (configure/lead) level.
 * Pure data + helpers: no DB or framework imports, shared by API, actor
 * resolution, UI and tests.
 */
import type { PermissionCode } from "./permissions";

export type ModuleAccessLevel = "view" | "manage";

export type ModuleSelection = {
  key: string;
  level: ModuleAccessLevel;
};

export type AccessModuleDef = {
  key: string;
  label: string;
  description: string;
  category: "Support" | "Customers" | "Content" | "Operations" | "Insights" | "People" | "Administration";
  /** Permissions granted at view level. */
  view: PermissionCode[];
  /** Extra permissions granted at manage level (manage also includes view). */
  manage?: PermissionCode[];
};

export const ACCESS_MODULES: AccessModuleDef[] = [
  {
    key: "tickets",
    label: "Tickets",
    description: "View, reply to, update, assign, transfer and close tickets.",
    category: "Support",
    view: ["ticket.view"],
    manage: [
      "ticket.create",
      "ticket.reply",
      "ticket.note",
      "ticket.update",
      "ticket.assign",
      "ticket.close",
      "ticket.transfer",
    ],
  },
  {
    key: "live_chat",
    label: "Live Chat",
    description: "Handle live chat conversations, routing and flows.",
    category: "Support",
    view: ["chat.view"],
    manage: ["chat.reply", "chat.manage"],
  },
  {
    key: "supervisor_monitor",
    label: "Supervisor Monitor",
    description:
      "Silently observe in-scope tickets and live chats for quality assurance and training, and leave staff-only internal notes for the handling agent.",
    category: "Support",
    view: ["monitor.view"],
    manage: ["monitor.note"],
  },
  // Note: monitor.view and monitor.note are also backfilled to existing
  // group_supervisor and tenant_admin system roles by services/rbac.ts.
  {
    key: "call_center",
    label: "Call Center",
    description: "Use the dialer, softphone, numbers, IVR menus and voicemail.",
    category: "Support",
    view: ["call.view"],
    manage: ["call.manage"],
  },
  {
    key: "customers",
    label: "Customers",
    description: "View customer records and edit contact details.",
    category: "Customers",
    view: ["customer.view"],
    manage: ["customer.edit"],
  },
  {
    key: "companies",
    label: "Companies",
    description: "View and manage B2B companies and their contacts.",
    category: "Customers",
    view: ["company.view"],
    manage: ["company.manage"],
  },
  {
    key: "web_forms",
    label: "Web Forms",
    description: "View and manage public web forms and submissions.",
    category: "Customers",
    view: ["form.view"],
    manage: ["form.manage"],
  },
  {
    key: "custom_modules",
    label: "Custom Modules",
    description: "View and manage records in custom modules.",
    category: "Customers",
    view: ["record.view"],
    manage: ["record.manage"],
  },
  {
    key: "knowledge",
    label: "Knowledge Base",
    description: "Read and manage help articles and service catalogue.",
    category: "Content",
    view: ["kb.view"],
    manage: ["kb.manage"],
  },
  {
    key: "canned_replies",
    label: "Canned Replies",
    description: "Use and manage canned replies and macros.",
    category: "Content",
    view: ["canned.view"],
    manage: ["canned.manage"],
  },
  {
    key: "analytics",
    label: "Reports & Analytics",
    description:
      "View standard reports, the branded Executive Report with PDF/Excel/PowerPoint exports, SLA performance and CSAT analytics.",
    category: "Insights",
    view: ["report.view", "report.executive"],
  },
  {
    key: "automations",
    label: "Automations",
    description: "View and manage automation rules.",
    category: "Operations",
    view: ["automation.view"],
    manage: ["automation.manage"],
  },
  {
    key: "workflows",
    label: "Workflows",
    description: "View and manage multi-step ticket workflows.",
    category: "Operations",
    view: ["workflow.view"],
    manage: ["workflow.manage"],
  },
  {
    key: "approvals",
    label: "Approvals",
    description: "View, request and decide ticket approvals.",
    category: "Operations",
    view: ["approval.view"],
    manage: ["approval.request", "approval.decide"],
  },
  {
    key: "sla",
    label: "SLA Policies",
    description: "View and manage response and resolution targets.",
    category: "Operations",
    view: ["sla.view"],
    manage: ["sla.manage"],
  },
  {
    key: "agents_teams",
    label: "Agents & Teams",
    description: "View people, manage members, teams and departments.",
    category: "People",
    view: ["user.view", "group.view", "department.view"],
    manage: ["user.manage", "group.manage", "department.manage"],
  },
  {
    key: "organisation",
    label: "Organisation & Roles",
    description: "View and administer roles, permissions and the audit log.",
    category: "People",
    view: ["role.view", "audit.view", "department.view", "group.view", "user.view"],
    manage: ["role.manage", "user.manage", "group.manage", "department.manage"],
  },
  {
    key: "workspace",
    label: "Workspace Studio",
    description: "Configure workspace branding, terminology and customisation.",
    category: "Administration",
    view: ["settings.view"],
    manage: ["settings.manage", "customize.manage"],
  },
  {
    key: "settings",
    label: "Settings",
    description: "View and change workspace settings.",
    category: "Administration",
    view: ["settings.view"],
    manage: ["settings.manage"],
  },
  {
    key: "integrations",
    label: "Channels, Webhooks & API",
    description: "Configure connected channels, webhooks, API keys and SCIM.",
    category: "Administration",
    view: [
      "settings.view",
      "channel.view",
      "webhook.view",
      "apikey.view",
      "scim.view",
    ],
    manage: [
      "channel.manage",
      "webhook.manage",
      "apikey.manage",
      "scim.manage",
    ],
  },
  {
    key: "data",
    label: "Import / Export",
    description: "Export workspace data and import CSV records.",
    category: "Administration",
    view: ["data.export"],
    manage: ["data.import"],
  },
  {
    key: "billing",
    label: "Billing & Plan",
    description: "View and manage the subscription, invoices and payment methods.",
    category: "Administration",
    view: ["billing.view"],
    manage: ["billing.manage"],
  },
  {
    key: "ai_copilot",
    label: "AI Copilot",
    description: "Use reply suggestions, summaries and knowledge-grounded answers.",
    category: "Support",
    view: ["ai.use"],
  },
];

export const ACCESS_MODULE_MAP: Record<string, AccessModuleDef> =
  Object.fromEntries(ACCESS_MODULES.map((m) => [m.key, m]));

export function getAccessModule(key: string): AccessModuleDef | null {
  return ACCESS_MODULE_MAP[key] ?? null;
}

export function permissionsForModule(
  module: AccessModuleDef,
  level: ModuleAccessLevel,
): PermissionCode[] {
  if (level === "manage" && module.manage?.length) {
    return [...new Set([...module.view, ...module.manage])];
  }
  return [...new Set(module.view)];
}

export function permissionsForSelection(
  modules: ModuleSelection[],
): PermissionCode[] {
  const codes = new Set<PermissionCode>();
  for (const selection of modules) {
    const module = getAccessModule(selection.key);
    if (!module) continue;
    const level: ModuleAccessLevel =
      selection.level === "manage" && module.manage?.length
        ? "manage"
        : "view";
    for (const code of permissionsForModule(module, level)) codes.add(code);
  }
  return [...codes];
}

export function moduleSupportsManage(module: AccessModuleDef): boolean {
  return Boolean(module.manage?.length);
}

export function normalizeModuleSelection(
  input: unknown,
):
  | { ok: true; value: ModuleSelection[] }
  | { ok: false; error: string } {
  if (!Array.isArray(input)) {
    return { ok: false, error: "modules must be an array" };
  }
  if (input.length > ACCESS_MODULES.length * 2) {
    return { ok: false, error: "Too many module entries" };
  }
  const seen = new Set<string>();
  const value: ModuleSelection[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { ok: false, error: "Each module must be { key, level }" };
    }
    const key = (raw as { key?: unknown }).key;
    const level = (raw as { level?: unknown }).level;
    if (typeof key !== "string" || !key.trim()) {
      return { ok: false, error: "Each module needs a key" };
    }
    if (level !== "view" && level !== "manage") {
      return { ok: false, error: `Invalid access level for ${key}` };
    }
    const module = getAccessModule(key);
    if (!module) return { ok: false, error: `Unknown module: ${key}` };
    if (level === "manage" && !moduleSupportsManage(module)) {
      return {
        ok: false,
        error: `${module.label} does not support manage access`,
      };
    }
    if (seen.has(key)) {
      return { ok: false, error: `Duplicate module: ${key}` };
    }
    seen.add(key);
    value.push({ key, level });
  }
  return { ok: true, value };
}

/**
 * Infer the closest module selection from a set of permissions. Used to show
 * role-based defaults before an agent has a custom module profile.
 */
export function deriveModuleSelectionFromPermissions(
  permissions: Iterable<string>,
): ModuleSelection[] {
  const held = permissions instanceof Set ? permissions : new Set(permissions);
  const selected: ModuleSelection[] = [];
  for (const module of ACCESS_MODULES) {
    if (!module.view.every((code) => held.has(code))) continue;
    if (
      module.manage?.length &&
      module.manage.every((code) => held.has(code))
    ) {
      selected.push({ key: module.key, level: "manage" });
    } else {
      selected.push({ key: module.key, level: "view" });
    }
  }
  return selected;
}

/**
 * Starter presets described by common job descriptions. The UI can apply a
 * preset then fine-tune any module before saving.
 */
export const MODULE_PRESETS: {
  key: string;
  label: string;
  description: string;
  modules: ModuleSelection[];
}[] = [
  {
    key: "support_agent",
    label: "Support Agent",
    description: "Tickets, knowledge and customer context for front-line support.",
    modules: [
      { key: "tickets", level: "manage" },
      { key: "customers", level: "view" },
      { key: "companies", level: "view" },
      { key: "knowledge", level: "view" },
      { key: "canned_replies", level: "view" },
      { key: "ai_copilot", level: "view" },
    ],
  },
  {
    key: "live_chat_agent",
    label: "Live Chat Agent",
    description: "Live chat, tickets and saved replies for chat-first roles.",
    modules: [
      { key: "tickets", level: "manage" },
      { key: "live_chat", level: "manage" },
      { key: "customers", level: "view" },
      { key: "canned_replies", level: "view" },
      { key: "ai_copilot", level: "view" },
    ],
  },
  {
    key: "call_center_agent",
    label: "Call Center Agent",
    description: "Softphone, IVR/voicemail and linked tickets.",
    modules: [
      { key: "tickets", level: "manage" },
      { key: "call_center", level: "manage" },
      { key: "customers", level: "view" },
      { key: "knowledge", level: "view" },
      { key: "ai_copilot", level: "view" },
    ],
  },
  {
    key: "team_lead",
    label: "Team Lead / Supervisor",
    description: "Run queues, chats, calls, approvals, SLAs and reports.",
    modules: [
      { key: "tickets", level: "manage" },
      { key: "live_chat", level: "manage" },
      { key: "supervisor_monitor", level: "manage" },
      { key: "call_center", level: "manage" },
      { key: "customers", level: "manage" },
      { key: "companies", level: "view" },
      { key: "knowledge", level: "manage" },
      { key: "canned_replies", level: "manage" },
      { key: "analytics", level: "view" },
      { key: "automations", level: "view" },
      { key: "workflows", level: "view" },
      { key: "approvals", level: "manage" },
      { key: "sla", level: "view" },
      { key: "agents_teams", level: "view" },
      { key: "ai_copilot", level: "view" },
    ],
  },
  {
    key: "analyst",
    label: "Analyst / Auditor",
    description: "Read-only visibility across support, customers and reports.",
    modules: [
      { key: "tickets", level: "view" },
      { key: "live_chat", level: "view" },
      { key: "supervisor_monitor", level: "view" },
      { key: "call_center", level: "view" },
      { key: "customers", level: "view" },
      { key: "companies", level: "view" },
      { key: "analytics", level: "view" },
      { key: "knowledge", level: "view" },
      { key: "canned_replies", level: "view" },
      { key: "sla", level: "view" },
      { key: "organisation", level: "view" },
    ],
  },
  {
    key: "workspace_admin",
    label: "Workspace Admin",
    description: "Full access to every workspace module.",
    modules: ACCESS_MODULES.map((m) => ({
      key: m.key,
      level: moduleSupportsManage(m) ? ("manage" as const) : ("view" as const),
    })),
  },
];
