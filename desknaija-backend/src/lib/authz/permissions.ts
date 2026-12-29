/**
 * Permission catalogue and default (system) roles - pure data, no DB imports,
 * so it can be unit-tested and shared by the seed/backfill.
 *
 * Deny by default: an actor only holds a permission if one of their active
 * role assignments' roles bundles it.
 */

export const PERMISSIONS = {
  "platform.operate": {
    category: "platform",
    description: "Operate the service across tenants (no ticket content)",
  },

  "ticket.view": {
    category: "tickets",
    description: "View and search tickets in scope",
  },
  "ticket.create": { category: "tickets", description: "Create tickets" },
  "ticket.reply": {
    category: "tickets",
    description: "Send public replies on tickets",
  },
  "ticket.note": {
    category: "tickets",
    description: "Add internal notes to tickets",
  },
  "ticket.update": {
    category: "tickets",
    description:
      "Change ticket subject, priority, type, category, tags, followers",
  },
  "ticket.assign": {
    category: "tickets",
    description: "Assign tickets to users and groups",
  },
  "ticket.close": {
    category: "tickets",
    description: "Resolve, close or reopen tickets",
  },
  "ticket.transfer": {
    category: "tickets",
    description: "Transfer tickets between departments / groups",
  },
  "ticket.merge": {
    category: "tickets",
    description: "Merge duplicate tickets",
  },

  "chat.view": {
    category: "chat",
    description: "View live chat conversations and visitors",
  },
  "chat.reply": {
    category: "chat",
    description: "Reply in live chat conversations",
  },
  "chat.manage": {
    category: "chat",
    description: "Assign, resolve and convert live chat conversations",
  },

  "monitor.view": {
    category: "monitor",
    description:
      "Silently observe tickets and live chats in scope for quality assurance and training (no agent or customer-visible signals)",
  },
  "monitor.note": {
    category: "monitor",
    description:
      "Leave staff-only internal notes on monitored live chats for the handling agent (never visible to the visitor; cannot send chat messages)",
  },

  "channel.view": {
    category: "channels",
    description:
      "View connected email, chat, social and messaging channels and their sync state",
  },
  "channel.manage": {
    category: "channels",
    description: "Connect, configure, sync and disconnect channels",
  },

  "call.view": {
    category: "calls",
    description: "View phone numbers, IVR menus, call logs and recordings",
  },
  "call.manage": {
    category: "calls",
    description: "Configure numbers/IVR, place calls and release recordings",
  },

  "webhook.view": {
    category: "webhooks",
    description: "View outbound webhooks and their delivery history",
  },
  "webhook.manage": {
    category: "webhooks",
    description: "Create, configure, rotate and disable outbound webhooks",
  },

  "apikey.view": {
    category: "api",
    description: "View API keys and their metadata (never the secret)",
  },
  "apikey.manage": {
    category: "api",
    description: "Create, configure and revoke public REST API keys",
  },

  "scim.view": {
    category: "identity",
    description:
      "View SCIM provisioning tokens and directory sync configuration",
  },
  "scim.manage": {
    category: "identity",
    description: "Create, configure and revoke SCIM provisioning tokens",
  },

  "data.export": {
    category: "data",
    description: "Export workspace data to CSV or JSON",
  },
  "data.import": {
    category: "data",
    description:
      "Bulk import customers, tickets and knowledge base articles from CSV",
  },

  "customer.view": {
    category: "customers",
    description: "View customer records",
  },
  "customer.edit": {
    category: "customers",
    description: "Edit customer contact details (name, email, phone, company)",
  },
  "company.view": {
    category: "customers",
    description: "View B2B companies / accounts and their contacts",
  },
  "company.manage": {
    category: "customers",
    description: "Create, edit and deactivate B2B companies / accounts",
  },
  "form.view": {
    category: "customers",
    description: "View public web forms and their submissions",
  },
  "form.manage": {
    category: "customers",
    description: "Create, edit, publish and delete public web forms",
  },
  "report.view": {
    category: "reports",
    description: "View analytics and reports",
  },
  "report.executive": {
    category: "reports",
    description:
      "View the branded Executive Report and export it to PDF, Excel and PowerPoint",
  },
  "audit.view": { category: "audit", description: "View the audit log" },

  "kb.view": {
    category: "knowledge",
    description: "View knowledge base articles",
  },
  "kb.manage": {
    category: "knowledge",
    description: "Create, edit, publish or delete knowledge base articles",
  },
  "canned.view": { category: "canned", description: "View canned replies" },
  "canned.manage": {
    category: "canned",
    description: "Create, edit or delete canned replies",
  },
  "macro.view": { category: "macros", description: "View macros" },
  "macro.manage": {
    category: "macros",
    description: "Create, edit or delete macros",
  },
  "sla.view": { category: "sla", description: "View SLA policies" },
  "sla.manage": {
    category: "sla",
    description: "Create, edit or delete SLA policies",
  },
  "automation.view": {
    category: "automations",
    description: "View automation rules",
  },
  "automation.manage": {
    category: "automations",
    description: "Create, edit or delete automation rules",
  },
  "workflow.view": {
    category: "workflows",
    description: "View ticket workflows and their run history",
  },
  "workflow.manage": {
    category: "workflows",
    description: "Create, edit, test or delete ticket workflows",
  },
  "approval.view": {
    category: "approvals",
    description: "View approval requests on tickets",
  },
  "approval.request": {
    category: "approvals",
    description: "Request approvals on tickets",
  },
  "approval.decide": {
    category: "approvals",
    description: "Approve or reject approval requests",
  },
  "task.view": {
    category: "tasks",
    description: "View tasks in scope",
  },
  "task.create": {
    category: "tasks",
    description: "Create tasks",
  },
  "task.manage": {
    category: "tasks",
    description: "Edit, assign, complete and delete tasks",
  },
  "category.manage": {
    category: "taxonomy",
    description: "Manage ticket categories",
  },
  "tag.manage": { category: "taxonomy", description: "Manage the tag library" },
  "customize.manage": {
    category: "customization",
    description:
      "Manage workspace industry presets, terminology and custom modules",
  },
  "record.view": {
    category: "customization",
    description: "View records in custom modules",
  },
  "record.manage": {
    category: "customization",
    description: "Create, edit and delete records in custom modules",
  },

  "department.view": {
    category: "organisation",
    description: "View departments",
  },
  "department.manage": {
    category: "organisation",
    description: "Create, edit and deactivate departments",
  },
  "group.view": {
    category: "organisation",
    description: "View groups (support teams)",
  },
  "group.manage": {
    category: "organisation",
    description: "Create, edit, deactivate groups and manage their members",
  },
  "user.view": {
    category: "organisation",
    description: "View workspace members",
  },
  "user.manage": {
    category: "organisation",
    description: "Invite, edit, deactivate and reactivate workspace members",
  },
  "role.view": {
    category: "organisation",
    description: "View roles, permissions and role assignments",
  },
  "role.manage": {
    category: "organisation",
    description: "Create roles and grant or revoke role assignments",
  },
  "settings.view": {
    category: "settings",
    description: "View workspace settings",
  },
  "settings.manage": {
    category: "settings",
    description: "Change workspace settings",
  },
  "billing.view": {
    category: "billing",
    description:
      "View the subscription, plan, invoices, usage and payment methods",
  },
  "billing.manage": {
    category: "billing",
    description:
      "Checkout, change or cancel the subscription, pay invoices and manage payment methods",
  },
  "ai.use": {
    category: "ai",
    description:
      "Generate reply suggestions, ticket summaries and knowledge-base answers (never auto-sent)",
  },
} as const satisfies Record<string, { category: string; description: string }>;

export type PermissionCode = keyof typeof PERMISSIONS;

export const PERMISSION_CODES = Object.keys(PERMISSIONS) as PermissionCode[];

export function isPermissionCode(value: string): value is PermissionCode {
  return Object.prototype.hasOwnProperty.call(PERMISSIONS, value);
}

export type ScopeType = "own" | "group" | "department" | "tenant";
export const SCOPE_TYPES: ScopeType[] = [
  "own",
  "group",
  "department",
  "tenant",
];

const ALL_TENANT_PERMISSIONS: PermissionCode[] = PERMISSION_CODES.filter(
  (c) => c !== "platform.operate",
);

export const ROLE_DEFS = {
  platform_admin: {
    name: "Platform admin",
    description:
      "Operates the service. No access to ticket content by default.",
    permissions: ["platform.operate"] as PermissionCode[],
    defaultScope: "tenant" as ScopeType,
  },
  tenant_admin: {
    name: "Tenant admin",
    description:
      "Administers this workspace: people, roles, settings and all support configuration.",
    permissions: ALL_TENANT_PERMISSIONS,
    defaultScope: "tenant" as ScopeType,
  },
  department_manager: {
    name: "Department manager",
    description:
      "Manages tickets, groups, SLAs and automations within a department.",
    permissions: [
      "ticket.view",
      "ticket.create",
      "ticket.reply",
      "ticket.note",
      "ticket.update",
      "ticket.assign",
      "ticket.close",
      "ticket.transfer",
      "chat.view",
      "chat.reply",
      "chat.manage",
      "channel.view",
      "webhook.view",
      "call.view",
      "call.manage",
      "ai.use",
      "customer.view",
      "customer.edit",
      "company.view",
      "company.manage",
      "form.view",
      "form.manage",
      "report.view",
      "report.executive",
      "data.export",
      "kb.view",
      "kb.manage",
      "canned.view",
      "canned.manage",
      "macro.view",
      "macro.manage",
      "sla.view",
      "sla.manage",
      "automation.view",
      "automation.manage",
      "workflow.view",
      "workflow.manage",
      "approval.view",
      "approval.request",
      "approval.decide",
      "task.view",
      "task.create",
      "task.manage",
      "category.manage",
      "tag.manage",
      "record.view",
      "record.manage",
      "department.view",
      "group.view",
      "group.manage",
      "user.view",
      "settings.view",
    ] as PermissionCode[],
    defaultScope: "department" as ScopeType,
  },
  group_supervisor: {
    name: "Group supervisor",
    description:
      "Leads a support group: assigns, replies, closes and configures group-level responses.",
    permissions: [
      "ticket.view",
      "ticket.create",
      "ticket.reply",
      "ticket.note",
      "ticket.update",
      "ticket.assign",
      "ticket.close",
      "ticket.transfer",
      "chat.view",
      "chat.reply",
      "chat.manage",
      "monitor.view",
      "monitor.note",
      "call.view",
      "ai.use",
      "customer.view",
      "company.view",
      "form.view",
      "report.view",
      "report.executive",
      "kb.view",
      "canned.view",
      "canned.manage",
      "macro.view",
      "macro.manage",
      "sla.view",
      "category.manage",
      "tag.manage",
      "record.view",
      "record.manage",
      "approval.view",
      "approval.request",
      "task.view",
      "task.create",
      "task.manage",
      "department.view",
      "group.view",
      "user.view",
    ] as PermissionCode[],
    defaultScope: "group" as ScopeType,
  },
  agent: {
    name: "Agent",
    description:
      "Works tickets and chats in their groups and departments. No user or workspace administration.",
    permissions: [
      "ticket.view",
      "ticket.create",
      "ticket.reply",
      "ticket.note",
      "ticket.update",
      "ticket.assign",
      "ticket.close",
      "ticket.transfer",
      "chat.view",
      "chat.reply",
      "call.view",
      "ai.use",
      "customer.view",
      "company.view",
      "form.view",
      "kb.view",
      "canned.view",
      "canned.manage",
      "macro.view",
      "macro.manage",
      "sla.view",
      "tag.manage",
      "record.view",
      "record.manage",
      "approval.view",
      "approval.request",
      "task.view",
      "task.create",
      "task.manage",
      "department.view",
      "group.view",
      "user.view",
    ] as PermissionCode[],
    defaultScope: "group" as ScopeType,
  },
  auditor: {
    name: "Auditor",
    description:
      "Read-only access to tickets, reports, configuration and the audit trail.",
    permissions: [
      "ticket.view",
      "chat.view",
      "customer.view",
      "company.view",
      "form.view",
      "report.view",
      "report.executive",
      "audit.view",
      "channel.view",
      "webhook.view",
      "apikey.view",
      "call.view",
      "data.export",
      "scim.view",
      "kb.view",
      "canned.view",
      "macro.view",
      "sla.view",
      "automation.view",
      "workflow.view",
      "approval.view",
      "task.view",
      "billing.view",
      "record.view",
      "department.view",
      "group.view",
      "user.view",
      "role.view",
      "settings.view",
    ] as PermissionCode[],
    defaultScope: "tenant" as ScopeType,
  },
  requester: {
    name: "Requester",
    description: "Customer using the portal. No dashboard permissions.",
    permissions: [] as PermissionCode[],
    defaultScope: "own" as ScopeType,
  },
} as const;

export type SystemRoleKey = keyof typeof ROLE_DEFS;
export const SYSTEM_ROLE_KEYS = Object.keys(ROLE_DEFS) as SystemRoleKey[];

/** Roles that may be granted through invitations / role-assignment UI. */
export const ASSIGNABLE_ROLE_KEYS: SystemRoleKey[] = [
  "tenant_admin",
  "department_manager",
  "group_supervisor",
  "agent",
  "auditor",
  "requester",
];

/** Permissions that are required to see anything in the dashboard at all. */
export const DASHBOARD_ENTRY_PERMISSIONS: PermissionCode[] = [
  "ticket.view",
  "chat.view",
  "monitor.view",
  "customer.view",
  "report.view",
  "report.executive",
  "audit.view",
  "user.manage",
  "user.view",
  "department.view",
  "role.view",
  "settings.view",
  "department.manage",
  "role.manage",
  "settings.manage",
  "data.export",
  "data.import",
  "workflow.view",
  "workflow.manage",
  "approval.view",
  "approval.request",
  "approval.decide",
  "task.view",
  "task.create",
  "task.manage",
  "billing.view",
  "billing.manage",
  "company.view",
  "company.manage",
  "form.view",
  "form.manage",
  "call.view",
  "kb.view",
  "canned.view",
  "automation.view",
  "sla.view",
  "record.view",
  "channel.view",
  "webhook.view",
  "apikey.view",
  "scim.view",
  "group.view",
  "group.manage",
  "customize.manage",
];
