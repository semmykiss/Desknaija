import {
  pgTable,
  uuid,
  text,
  varchar,
  boolean,
  timestamp,
  integer,
  jsonb,
  index,
  uniqueIndex,
  primaryKey,
  pgEnum,
} from "drizzle-orm/pg-core";

// --------------------------- Enums ---------------------------------------
export const userRoleEnum = pgEnum("user_role", ["owner", "admin", "agent", "customer"]);
export const ticketStatusEnum = pgEnum("ticket_status", ["open", "pending", "resolved", "closed"]);
export const ticketPriorityEnum = pgEnum("ticket_priority", ["low", "medium", "high", "urgent"]);
export const ticketChannelEnum = pgEnum("ticket_channel", ["email", "portal", "chat", "call", "whatsapp", "api"]);
export const messageAuthorEnum = pgEnum("message_author", ["agent", "customer", "system"]);
export const slaStatusEnum = pgEnum("sla_status", ["on_track", "at_risk", "breached", "met"]);

export const TICKET_TYPES = ["question", "incident", "problem", "feature"] as const;
export type TicketType = (typeof TICKET_TYPES)[number];

// --------------------------- Tenants -------------------------------------
export const tenants = pgTable("tenants", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: varchar("name", { length: 200 }).notNull(),
  slug: varchar("slug", { length: 100 }).notNull().unique(),
  domain: varchar("domain", { length: 200 }),
  plan: varchar("plan", { length: 50 }).default("free").notNull(),
  settings: jsonb("settings").$type<Record<string, unknown>>().default({}).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

// --------------------------- Users ---------------------------------------
export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 200 }).notNull(),
  email: varchar("email", { length: 320 }).notNull(),
  passwordHash: text("password_hash"),
  role: userRoleEnum("role").default("customer").notNull(),
  title: varchar("title", { length: 150 }),
  availability: varchar("availability", { length: 20 }).default("online").notNull(),
  avatarUrl: text("avatar_url"),
  emailVerified: timestamp("email_verified", { withTimezone: true }),
  twoFactorEnabled: boolean("two_factor_enabled").default(false).notNull(),
  /** Phase 1f: TOTP MFA (base32 secret; enforced once mfaEnabledAt is set). */
  mfaSecret: varchar("mfa_secret", { length: 64 }),
  mfaEnabledAt: timestamp("mfa_enabled_at", { withTimezone: true }),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  /** Phase 0: deactivation replaces hard delete. Inactive users cannot sign in. */
  isActive: boolean("is_active").default(true).notNull(),
  deactivatedAt: timestamp("deactivated_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  uniqueIndex("users_tenant_email_idx").on(t.tenantId, t.email),
  index("users_tenant_idx").on(t.tenantId),
]);

// One-time tokens for agent invitations and password resets
export const inviteTokens = pgTable("invite_tokens", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  email: varchar("email", { length: 320 }).notNull(),
  name: varchar("name", { length: 200 }),
  role: userRoleEnum("role").default("agent").notNull(),
  token: varchar("token", { length: 128 }).notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  /** Phase 0: role + scope to grant on acceptance (roleKey defaults to "agent"). */
  roleKey: varchar("role_key", { length: 60 }),
  scopeType: varchar("scope_type", { length: 20 }),
  scopeId: uuid("scope_id"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// Phase 0 — Departments, groups, permission RBAC (see migrations/0001..0002)
// ---------------------------------------------------------------------------
export const departments = pgTable("departments", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  name: varchar("name", { length: 200 }).notNull(),
  slug: varchar("slug", { length: 100 }).notNull(),
  description: text("description"),
  /** Restricted departments (e.g. HR): tickets visible only to department members and the requester. */
  isRestricted: boolean("is_restricted").default(false).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  uniqueIndex("departments_tenant_slug_uq").on(t.tenantId, t.slug),
  index("departments_tenant_idx").on(t.tenantId),
]);

export const userDepartments = pgTable("user_departments", {
  departmentId: uuid("department_id").references(() => departments.id, { onDelete: "cascade" }).notNull(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }).notNull(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  primaryKey({ columns: [t.departmentId, t.userId] }),
  index("user_departments_user_idx").on(t.tenantId, t.userId),
]);

export const permissions = pgTable("permissions", {
  code: varchar("code", { length: 100 }).primaryKey(),
  description: varchar("description", { length: 300 }).notNull(),
  category: varchar("category", { length: 50 }).notNull(),
});

export const roles = pgTable("roles", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }),
  key: varchar("key", { length: 60 }).notNull(),
  name: varchar("name", { length: 120 }).notNull(),
  description: varchar("description", { length: 300 }),
  isSystem: boolean("is_system").default(false).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("roles_tenant_idx").on(t.tenantId)]);

export const rolePermissions = pgTable("role_permissions", {
  roleId: uuid("role_id").references(() => roles.id, { onDelete: "cascade" }).notNull(),
  permissionCode: varchar("permission_code", { length: 100 }).references(() => permissions.code, { onDelete: "cascade" }).notNull(),
}, (t) => [primaryKey({ columns: [t.roleId, t.permissionCode] })]);

export const roleAssignments = pgTable("role_assignments", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }).notNull(),
  roleId: uuid("role_id").references(() => roles.id, { onDelete: "restrict" }).notNull(),
  /** own | group | department | tenant */
  scopeType: varchar("scope_type", { length: 20 }).notNull(),
  scopeId: uuid("scope_id"),
  isActive: boolean("is_active").default(true).notNull(),
  assignedBy: uuid("assigned_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("role_assignments_user_idx").on(t.tenantId, t.userId, t.isActive)]);

export const categories = pgTable("categories", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  name: varchar("name", { length: 100 }).notNull(),
  description: varchar("description", { length: 300 }),
  departmentId: uuid("department_id").references(() => departments.id, { onDelete: "restrict" }),
  groupId: uuid("group_id").references(() => teams.id, { onDelete: "set null" }),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const ticketTransfers = pgTable("ticket_transfers", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  ticketId: uuid("ticket_id").references(() => tickets.id, { onDelete: "cascade" }).notNull(),
  fromDepartmentId: uuid("from_department_id").references(() => departments.id, { onDelete: "set null" }),
  toDepartmentId: uuid("to_department_id").references(() => departments.id, { onDelete: "set null" }),
  fromGroupId: uuid("from_group_id").references(() => teams.id, { onDelete: "set null" }),
  toGroupId: uuid("to_group_id").references(() => teams.id, { onDelete: "set null" }),
  fromAssigneeId: uuid("from_assignee_id"),
  toAssigneeId: uuid("to_assignee_id"),
  actorId: uuid("actor_id"),
  reason: text("reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("ticket_transfers_ticket_idx").on(t.ticketId)]);

// --------------------------- Ticket taxonomy (Phase 1b) --------------------
export type CustomFieldType = "text" | "textarea" | "number" | "date" | "select" | "multiselect" | "checkbox";

export const ticketTypes = pgTable("ticket_types", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  name: varchar("name", { length: 100 }).notNull(),
  slug: varchar("slug", { length: 100 }).notNull(),
  description: varchar("description", { length: 500 }),
  color: varchar("color", { length: 20 }).default("#6366f1").notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  /** null = tenant-wide; otherwise the type applies to this department only. */
  departmentId: uuid("department_id").references(() => departments.id, { onDelete: "restrict" }),
  position: integer("position").default(0).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index("ticket_types_tenant_idx").on(t.tenantId),
  uniqueIndex("ticket_types_tenant_slug_idx").on(t.tenantId, t.slug),
]);

export const customFields = pgTable("custom_fields", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  name: varchar("name", { length: 120 }).notNull(),
  slug: varchar("slug", { length: 120 }).notNull(),
  fieldType: varchar("field_type", { length: 20 }).$type<CustomFieldType>().notNull(),
  /** Options for select/multiselect: [{ value, label }] or ["a","b"]. */
  options: jsonb("options").$type<Array<{ value: string; label?: string } | string>>().default([]).notNull(),
  helpText: varchar("help_text", { length: 500 }),
  isRequired: boolean("is_required").default(false).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  departmentId: uuid("department_id").references(() => departments.id, { onDelete: "restrict" }),
  position: integer("position").default(0).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index("custom_fields_tenant_idx").on(t.tenantId),
  uniqueIndex("custom_fields_tenant_slug_idx").on(t.tenantId, t.slug),
]);

export const passwordResetTokens = pgTable("password_reset_tokens", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }).notNull(),
  token: varchar("token", { length: 128 }).notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// --------------------------- Teams --------------------------------------
export const teams = pgTable("teams", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  name: varchar("name", { length: 200 }).notNull(),
  description: text("description"),
  /** Phase 0: a team is a support group inside a department. */
  departmentId: uuid("department_id").references(() => departments.id, { onDelete: "restrict" }),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("teams_tenant_idx").on(t.tenantId)]);

export const teamMembers = pgTable("team_members", {
  teamId: uuid("team_id").references(() => teams.id, { onDelete: "cascade" }).notNull(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }).notNull(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }),
  isActive: boolean("is_active").default(true).notNull(),
}, (t) => [primaryKey({ columns: [t.teamId, t.userId] })]);

// --------------------------- Customers ----------------------------------
export const customers = pgTable("customers", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  name: varchar("name", { length: 200 }).notNull(),
  email: varchar("email", { length: 320 }),
  phone: varchar("phone", { length: 50 }),
  company: varchar("company", { length: 200 }),
  avatarUrl: text("avatar_url"),
  locale: varchar("locale", { length: 20 }).default("en").notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index("customers_tenant_idx").on(t.tenantId),
  uniqueIndex("customers_tenant_email_idx").on(t.tenantId, t.email),
]);

// --------------------------- Tickets -------------------------------------
export const tickets = pgTable("tickets", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  number: integer("number").notNull(),
  subject: varchar("subject", { length: 300 }).notNull(),
  status: ticketStatusEnum("status").default("open").notNull(),
  priority: ticketPriorityEnum("priority").default("medium").notNull(),
  /** Ticket type slug (Phase 1b catalogue; widened from 20 to 60 chars). */
  type: varchar("type", { length: 60 }).default("question").notNull(),
  category: varchar("category", { length: 100 }),
  channel: ticketChannelEnum("channel").default("portal").notNull(),
  customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
  assigneeId: uuid("assignee_id").references(() => users.id, { onDelete: "set null" }),
  teamId: uuid("team_id").references(() => teams.id, { onDelete: "set null" }),
  /** Phase 0: owning department (always set by services) + optional group (mirrors team_id). */
  departmentId: uuid("department_id").references(() => departments.id, { onDelete: "restrict" }),
  groupId: uuid("group_id").references(() => teams.id, { onDelete: "set null" }),
  /** Phase 1d: child→parent link and merge target (set on duplicates after merge). */
  parentTicketId: uuid("parent_ticket_id").references((): any => tickets.id, { onDelete: "set null" }),
  mergedIntoId: uuid("merged_into_id").references((): any => tickets.id, { onDelete: "set null" }),
  mergedAt: timestamp("merged_at", { withTimezone: true }),
  /** Phase 1g: the catalogue service this ticket was filed for. */
  serviceId: uuid("service_id").references((): any => services.id, { onDelete: "set null" }),
  slaPolicyId: uuid("sla_policy_id").references(() => slaPolicies.id, { onDelete: "set null" }),
  firstResponseAt: timestamp("first_response_at", { withTimezone: true }),
  firstResponseDueAt: timestamp("first_response_due_at", { withTimezone: true }),
  pendingAt: timestamp("pending_at", { withTimezone: true }),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  dueAt: timestamp("due_at", { withTimezone: true }),
  slaStatus: slaStatusEnum("sla_status").default("on_track").notNull(),
  satisfactionScore: integer("satisfaction_score"),
  csatComment: text("csat_comment"),
  csatToken: varchar("csat_token", { length: 64 }),
  csatSentAt: timestamp("csat_sent_at", { withTimezone: true }),
  portalToken: varchar("portal_token", { length: 64 }),
  reopenedCount: integer("reopened_count").default(0).notNull(),
  followers: jsonb("followers").$type<string[]>().default([]).notNull(),
  customFields: jsonb("custom_fields").$type<Record<string, unknown>>().default({}).notNull(),
  tags: text("tags").array().default([]).notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index("tickets_tenant_idx").on(t.tenantId),
  index("tickets_tenant_status_idx").on(t.tenantId, t.status),
  index("tickets_tenant_assignee_idx").on(t.tenantId, t.assigneeId),
  uniqueIndex("tickets_tenant_number_idx").on(t.tenantId, t.number),
]);

// --------------------------- Messages ------------------------------------
export const messages = pgTable("messages", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  ticketId: uuid("ticket_id").references(() => tickets.id, { onDelete: "cascade" }).notNull(),
  authorType: messageAuthorEnum("author_type").notNull(),
  authorId: uuid("author_id"),
  authorName: varchar("author_name", { length: 200 }).notNull(),
  body: text("body").notNull(),
  isInternal: boolean("is_internal").default(false).notNull(),
  attachments: jsonb("attachments").$type<Array<{ name: string; url: string; size: number }>>().default([]).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("messages_ticket_idx").on(t.ticketId)]);

// --------------------------- Ticket events (change history) --------------
export const ticketEvents = pgTable("ticket_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  ticketId: uuid("ticket_id").references(() => tickets.id, { onDelete: "cascade" }).notNull(),
  type: varchar("type", { length: 50 }).notNull(),
  actorId: uuid("actor_id"),
  actorName: varchar("actor_name", { length: 200 }),
  message: text("message").notNull(),
  meta: jsonb("meta").$type<Record<string, unknown>>().default({}).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("ticket_events_ticket_idx").on(t.ticketId)]);

// --------------------------- SLA alert ledger (Phase 1) -------------------
// Idempotency ledger: a (ticket_id, kind) pair is only ever announced once.
export const slaAlerts = pgTable("sla_alerts", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  ticketId: uuid("ticket_id").references(() => tickets.id, { onDelete: "cascade" }).notNull(),
  kind: varchar("kind", { length: 30 }).notNull(),
  sentAt: timestamp("sent_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  uniqueIndex("sla_alerts_ticket_kind_idx").on(t.ticketId, t.kind),
  index("sla_alerts_tenant_idx").on(t.tenantId),
]);

// --------------------------- Attachments (Phase 1c) ------------------------
export const attachments = pgTable("attachments", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  ticketId: uuid("ticket_id").references(() => tickets.id, { onDelete: "cascade" }).notNull(),
  messageId: uuid("message_id").references(() => messages.id, { onDelete: "set null" }),
  uploaderId: uuid("uploader_id").references(() => users.id, { onDelete: "set null" }),
  fileName: varchar("file_name", { length: 255 }).notNull(),
  mimeType: varchar("mime_type", { length: 150 }).notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  sha256: varchar("sha256", { length: 64 }).notNull(),
  storageKey: varchar("storage_key", { length: 500 }).notNull(),
  scanStatus: varchar("scan_status", { length: 20 }).$type<"pending" | "clean" | "infected" | "rejected" | "failed">().default("pending").notNull(),
  scanDetail: varchar("scan_detail", { length: 500 }),
  scannedAt: timestamp("scanned_at", { withTimezone: true }),
  isDeleted: boolean("is_deleted").default(false).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index("attachments_ticket_idx").on(t.ticketId),
  index("attachments_tenant_idx").on(t.tenantId),
  uniqueIndex("attachments_storage_key_idx").on(t.storageKey),
]);

// --------------------------- Tags ----------------------------------------
export const tags = pgTable("tags", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  name: varchar("name", { length: 100 }).notNull(),
  color: varchar("color", { length: 20 }).default("#6366f1").notNull(),
  departmentId: uuid("department_id").references(() => departments.id, { onDelete: "restrict" }),
}, (t) => [uniqueIndex("tags_tenant_name_idx").on(t.tenantId, t.name)]);

// --------------------------- Canned replies & macros ---------------------
export const cannedReplies = pgTable("canned_replies", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  title: varchar("title", { length: 200 }).notNull(),
  shortcut: varchar("shortcut", { length: 50 }),
  category: varchar("category", { length: 100 }),
  body: text("body").notNull(),
  departmentId: uuid("department_id").references(() => departments.id, { onDelete: "restrict" }),
  groupId: uuid("group_id").references(() => teams.id, { onDelete: "set null" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("canned_tenant_idx").on(t.tenantId)]);

export type MacroAction =
  | { type: "set_status"; value: string }
  | { type: "set_priority"; value: string }
  | { type: "set_type"; value: string }
  | { type: "add_tag"; value: string }
  | { type: "assign_me" }
  | { type: "assign_user"; value: string }
  | { type: "reply"; value: string };

export const macros = pgTable("macros", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  name: varchar("name", { length: 200 }).notNull(),
  description: varchar("description", { length: 300 }),
  body: text("body").default("").notNull(),
  actions: jsonb("actions").$type<MacroAction[]>().default([]).notNull(),
  useCount: integer("use_count").default(0).notNull(),
  departmentId: uuid("department_id").references(() => departments.id, { onDelete: "restrict" }),
  groupId: uuid("group_id").references(() => teams.id, { onDelete: "set null" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("macros_tenant_idx").on(t.tenantId)]);

// --------------------------- SLA Policies --------------------------------
export const slaPolicies = pgTable("sla_policies", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  name: varchar("name", { length: 200 }).notNull(),
  description: varchar("description", { length: 300 }),
  firstResponseMinutes: integer("first_response_minutes").default(60).notNull(),
  resolutionMinutes: integer("resolution_minutes").default(1440).notNull(),
  /** Per-priority overrides: { urgent: { fr: 15, res: 240 }, ... } */
  targets: jsonb("targets").$type<Record<string, { fr: number; res: number }>>().default({}).notNull(),
  businessHoursOnly: boolean("business_hours_only").default(true).notNull(),
  pauseOnPending: boolean("pause_on_pending").default(true).notNull(),
  isDefault: boolean("is_default").default(false).notNull(),
  departmentId: uuid("department_id").references(() => departments.id, { onDelete: "restrict" }),
  groupId: uuid("group_id").references(() => teams.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("sla_tenant_idx").on(t.tenantId)]);

// --------------------------- Automation rules ----------------------------
export type AutomationCondition = {
  field: "priority" | "channel" | "subject" | "body" | "type" | "customerCompany" | "tag" | "customerEmailDomain";
  op: "is" | "is_not" | "contains" | "not_contains" | "in";
  value: string;
};

export type AutomationAction =
  | { type: "assign_least_loaded"; value?: string } // optional teamId
  | { type: "assign_user"; value: string }
  | { type: "assign_team"; value: string }
  | { type: "set_priority"; value: string }
  | { type: "set_status"; value: string }
  | { type: "add_tag"; value: string }
  | { type: "set_type"; value: string }
  | { type: "notify_team"; value?: string }
  | { type: "auto_reply"; value: string };

export const automationRules = pgTable("automation_rules", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  name: varchar("name", { length: 200 }).notNull(),
  description: varchar("description", { length: 300 }),
  event: varchar("event", { length: 50 }).default("ticket.created").notNull(),
  conditions: jsonb("conditions").$type<AutomationCondition[]>().default([]).notNull(),
  actions: jsonb("actions").$type<AutomationAction[]>().default([]).notNull(),
  active: boolean("active").default(true).notNull(),
  position: integer("position").default(0).notNull(),
  runCount: integer("run_count").default(0).notNull(),
  departmentId: uuid("department_id").references(() => departments.id, { onDelete: "restrict" }),
  groupId: uuid("group_id").references(() => teams.id, { onDelete: "set null" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("automation_tenant_idx").on(t.tenantId)]);

// --------------------------- Live Chat -----------------------------------
export const chatVisitors = pgTable("chat_visitors", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  sessionId: varchar("session_id", { length: 128 }).notNull().unique(),
  name: varchar("name", { length: 200 }),
  email: varchar("email", { length: 320 }),
  phone: varchar("phone", { length: 50 }),
  company: varchar("company", { length: 200 }),
  country: varchar("country", { length: 100 }),
  city: varchar("city", { length: 100 }),
  device: varchar("device", { length: 100 }),
  browser: varchar("browser", { length: 100 }),
  ipAddress: varchar("ip_address", { length: 50 }),
  userAgent: text("user_agent"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index("chat_visitors_tenant_idx").on(t.tenantId),
  index("chat_visitors_session_idx").on(t.sessionId),
]);

export const chatConversations = pgTable("chat_conversations", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  visitorId: uuid("visitor_id").references(() => chatVisitors.id, { onDelete: "cascade" }).notNull(),
  ticketId: uuid("ticket_id").references(() => tickets.id, { onDelete: "set null" }),
  assigneeId: uuid("assignee_id").references(() => users.id, { onDelete: "set null" }),
  status: varchar("status", { length: 20 }).default("open").notNull(), // open, pending, resolved, closed
  subject: varchar("subject", { length: 300 }),
  unreadCount: integer("unread_count").default(0).notNull(),
  // Offline messaging: true when the visitor left a message outside business/agent hours
  offline: boolean("offline").default(false).notNull(),
  // Chat CSAT (SalesIQ-style feedback after resolution)
  csatRating: integer("csat_rating"),
  csatComment: text("csat_comment"),
  csatAt: timestamp("csat_at", { withTimezone: true }),
  lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index("chat_conversations_tenant_idx").on(t.tenantId),
  index("chat_conversations_visitor_idx").on(t.visitorId),
  index("chat_conversations_assignee_idx").on(t.assigneeId),
  index("chat_conversations_status_idx").on(t.status),
]);

export const chatMessages = pgTable("chat_messages", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  conversationId: uuid("conversation_id").references(() => chatConversations.id, { onDelete: "cascade" }).notNull(),
  authorType: messageAuthorEnum("author_type").notNull(), // agent | customer | system
  authorId: uuid("author_id"),
  authorName: varchar("author_name", { length: 200 }).notNull(),
  body: text("body").notNull(),
  isInternal: boolean("is_internal").default(false).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index("chat_messages_conversation_idx").on(t.conversationId),
  index("chat_messages_tenant_idx").on(t.tenantId),
]);

// --------------------------- Live chat vision (Phase 3) -------------------
export const chatEngagementTriggers = pgTable("chat_engagement_triggers", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  name: varchar("name", { length: 150 }).notNull(),
  /** time_on_page | scroll_depth | exit_intent | page_views | url_match */
  kind: varchar("kind", { length: 30 }).notNull(),
  status: varchar("status", { length: 20 }).default("active").notNull(),
  config: jsonb("config").$type<Record<string, unknown>>().default({}).notNull(),
  message: varchar("message", { length: 500 }).notNull().default("Need a hand? We're here to help."),
  priority: integer("priority").default(100).notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("chat_engagement_triggers_tenant_idx").on(t.tenantId, t.status, t.priority)]);

export const chatEngagementFires = pgTable("chat_engagement_fires", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  triggerId: uuid("trigger_id").references(() => chatEngagementTriggers.id, { onDelete: "cascade" }).notNull(),
  visitorId: uuid("visitor_id").references(() => chatVisitors.id, { onDelete: "cascade" }).notNull(),
  pageUrl: varchar("page_url", { length: 1000 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index("chat_engagement_fires_visitor_idx").on(t.visitorId, t.createdAt),
  uniqueIndex("chat_engagement_fires_unique_idx").on(t.triggerId, t.visitorId, t.pageUrl),
]);

// --------------------------- Call center (Phase 3) ------------------------
export const phoneNumbers = pgTable("phone_numbers", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  /** E.164 number, e.g. +2348012345678. */
  e164: varchar("e164", { length: 30 }).notNull(),
  friendlyName: varchar("friendly_name", { length: 150 }),
  /** Twilio IncomingPhoneNumber SID (not a secret). */
  twilioSid: varchar("twilio_sid", { length: 64 }),
  status: varchar("status", { length: 20 }).default("active").notNull(), // active | disabled
  ivrMenuId: uuid("ivr_menu_id").references(() => ivrMenus.id, { onDelete: "set null" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  uniqueIndex("phone_numbers_tenant_e164_idx").on(t.tenantId, t.e164),
  index("phone_numbers_tenant_idx").on(t.tenantId),
]);

/** An IVR route: pressing a key dispatches to a ticket, department, menu or hangup. */
export type IvrRoute = {
  type: "ticket" | "department" | "menu" | "hangup";
  target?: string;
  label?: string;
};

export const ivrMenus = pgTable("ivr_menus", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  name: varchar("name", { length: 150 }).notNull(),
  greeting: text("greeting").notNull(),
  /** key -> route map, e.g. { "1": { type: "department", target: "<id>" } }. */
  routes: jsonb("routes").$type<Record<string, IvrRoute>>().default({}).notNull(),
  fallback: jsonb("fallback").$type<IvrRoute>().default({ type: "hangup" }).notNull(),
  status: varchar("status", { length: 20 }).default("active").notNull(), // active | disabled
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("ivr_menus_tenant_idx").on(t.tenantId, t.status)]);

export const callLog = pgTable("call_log", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  phoneNumberId: uuid("phone_number_id").references(() => phoneNumbers.id, { onDelete: "set null" }),
  /** Twilio Call SID — idempotency key for webhook retries. */
  callSid: varchar("call_sid", { length: 64 }).notNull(),
  direction: varchar("direction", { length: 10 }).notNull(), // inbound | outbound
  fromNumber: varchar("from_number", { length: 30 }),
  toNumber: varchar("to_number", { length: 30 }),
  status: varchar("status", { length: 30 }).default("queued").notNull(),
  durationSeconds: integer("duration_seconds"),
  /** True only after the caller explicitly consented to recording. */
  recordingConsent: boolean("recording_consent").default(false).notNull(),
  consentAt: timestamp("consent_at", { withTimezone: true }),
  /** Unified with tickets + chat. */
  ticketId: uuid("ticket_id").references(() => tickets.id, { onDelete: "set null" }),
  conversationId: uuid("conversation_id"),
  customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
  ivrMenuId: uuid("ivr_menu_id").references(() => ivrMenus.id, { onDelete: "set null" }),
  ivrPath: text("ivr_path").array().notNull().default([]),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  uniqueIndex("call_log_tenant_sid_idx").on(t.tenantId, t.callSid),
  index("call_log_tenant_created_idx").on(t.tenantId, t.createdAt),
  index("call_log_ticket_idx").on(t.ticketId),
]);

export const callRecordings = pgTable("call_recordings", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  callLogId: uuid("call_log_id").references(() => callLog.id, { onDelete: "cascade" }).notNull(),
  /** Twilio Recording SID. */
  recordingSid: varchar("recording_sid", { length: 64 }).notNull(),
  storageRef: text("storage_ref"),
  durationSeconds: integer("duration_seconds"),
  status: varchar("status", { length: 20 }).default("available").notNull(), // available | deleted (soft release)
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [uniqueIndex("call_recordings_sid_idx").on(t.tenantId, t.recordingSid)]);

// --------------------------- Saved ticket views --------------------------
export const savedViews = pgTable("saved_views", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }).notNull(),
  name: varchar("name", { length: 150 }).notNull(),
  filters: jsonb("filters").$type<Record<string, string>>().default({}).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("saved_views_tenant_idx").on(t.tenantId)]);

// --------------------------- Service catalogue (Phase 1g) ------------------
export const services = pgTable("services", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  name: varchar("name", { length: 150 }).notNull(),
  slug: varchar("slug", { length: 150 }).notNull(),
  description: varchar("description", { length: 1000 }),
  /** null = offered workspace-wide; otherwise scoped to the department. */
  departmentId: uuid("department_id").references(() => departments.id, { onDelete: "restrict" }),
  isActive: boolean("is_active").default(true).notNull(),
  position: integer("position").default(0).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index("services_tenant_idx").on(t.tenantId),
  uniqueIndex("services_tenant_slug_idx").on(t.tenantId, t.slug),
]);

export const kbCategories = pgTable("kb_categories", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  name: varchar("name", { length: 120 }).notNull(),
  slug: varchar("slug", { length: 120 }).notNull(),
  position: integer("position").default(0).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index("kb_categories_tenant_idx").on(t.tenantId),
  uniqueIndex("kb_categories_tenant_slug_idx").on(t.tenantId, t.slug),
]);

// --------------------------- Shared queues (Phase 1e) ----------------------
export const queues = pgTable("queues", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  name: varchar("name", { length: 150 }).notNull(),
  description: varchar("description", { length: 300 }),
  /** null = tenant-wide queue; otherwise scoped to the department. */
  departmentId: uuid("department_id").references(() => departments.id, { onDelete: "restrict" }),
  groupId: uuid("group_id").references(() => teams.id, { onDelete: "set null" }),
  /** Ticket list filter keys: status, priority, type, tag, assigneeId, channel, sort. */
  filters: jsonb("filters").$type<Record<string, string>>().default({}).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  position: integer("position").default(0).notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("queues_tenant_idx").on(t.tenantId)]);

// --------------------------- Channel connections (Phase 2a) ---------------
// One row per tenant channel. Graph credentials are stored encrypted in
// `secret`; everything else (app tenant/client id, mailbox) is plain config.
export const channelConnections = pgTable("channel_connections", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  /** email_graph today; whatsapp / teams / etc. later. */
  type: varchar("type", { length: 40 }).notNull(),
  name: varchar("name", { length: 150 }).notNull(),
  /** Mailbox UPN (email_graph) or phone-number id (whatsapp). */
  address: varchar("address", { length: 320 }).notNull(),
  status: varchar("status", { length: 20 }).default("active").notNull(),
  config: jsonb("config").$type<Record<string, unknown>>().default({}).notNull(),
  /** AES-256-GCM ciphertext, never returned by the API. */
  secret: text("secret"),
  deltaLink: text("delta_link"),
  subscriptionId: varchar("subscription_id", { length: 200 }),
  subscriptionExpiresAt: timestamp("subscription_expires_at", { withTimezone: true }),
  clientState: varchar("client_state", { length: 128 }),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  lastError: text("last_error"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index("channel_connections_tenant_idx").on(t.tenantId),
  uniqueIndex("channel_connections_tenant_type_address_uq").on(t.tenantId, t.type, t.address),
]);

export const channelMessages = pgTable("channel_messages", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  connectionId: uuid("connection_id").references(() => channelConnections.id, { onDelete: "cascade" }).notNull(),
  /** Provider id (Graph message id, or our generated Message-ID for outbound). */
  externalId: varchar("external_id", { length: 512 }).notNull(),
  internetMessageId: varchar("internet_message_id", { length: 512 }),
  conversationId: varchar("conversation_id", { length: 512 }),
  direction: varchar("direction", { length: 10 }).notNull(),
  ticketId: uuid("ticket_id").references(() => tickets.id, { onDelete: "set null" }),
  fromAddress: varchar("from_address", { length: 320 }),
  subject: varchar("subject", { length: 400 }),
  status: varchar("status", { length: 20 }).default("processed").notNull(),
  error: text("error"),
  receivedAt: timestamp("received_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index("channel_messages_tenant_idx").on(t.tenantId),
  index("channel_messages_ticket_idx").on(t.tenantId, t.ticketId),
  index("channel_messages_conversation_idx").on(t.tenantId, t.connectionId, t.conversationId),
  index("channel_messages_internet_idx").on(t.tenantId, t.internetMessageId),
  uniqueIndex("channel_messages_connection_external_uq").on(t.connectionId, t.externalId),
]);

// --------------------------- Knowledge Base ------------------------------
export const kbArticles = pgTable("kb_articles", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  title: varchar("title", { length: 300 }).notNull(),
  slug: varchar("slug", { length: 300 }).notNull(),
  body: text("body").notNull(),
  /** Legacy free-text category (kept for display compatibility). */
  category: varchar("category", { length: 200 }),
  /** Phase 1g: structured category reference. */
  categoryId: uuid("category_id").references(() => kbCategories.id, { onDelete: "set null" }),
  published: boolean("published").default(false).notNull(),
  viewCount: integer("view_count").default(0).notNull(),
  authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index("kb_tenant_idx").on(t.tenantId),
  uniqueIndex("kb_tenant_slug_idx").on(t.tenantId, t.slug),
]);

// --------------------------- Notifications -------------------------------
export const notifications = pgTable("notifications", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }).notNull(),
  title: varchar("title", { length: 300 }).notNull(),
  body: text("body"),
  type: varchar("type", { length: 50 }).default("ticket").notNull(),
  read: boolean("read").default(false).notNull(),
  link: text("link"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("notifications_user_idx").on(t.userId)]);

// --------------------------- Audit Log -----------------------------------
export const auditLogs = pgTable("audit_logs", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  actorId: uuid("actor_id"),
  actorName: varchar("actor_name", { length: 200 }),
  action: varchar("action", { length: 100 }).notNull(),
  entityType: varchar("entity_type", { length: 100 }).notNull(),
  entityId: uuid("entity_id"),
  details: jsonb("details").$type<Record<string, unknown>>().default({}).notNull(),
  ipAddress: varchar("ip_address", { length: 50 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("audit_tenant_idx").on(t.tenantId)]);

// --------------------------- Email outbox --------------------------------
// Every outbound email is recorded; with a placeholder Resend key it is logged
// as "stub" so the team can preview what would have been sent.
export const emailLog = pgTable("email_log", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  to: varchar("to", { length: 320 }).notNull(),
  subject: varchar("subject", { length: 400 }).notNull(),
  body: text("body").notNull(),
  kind: varchar("kind", { length: 50 }).default("notification").notNull(),
  status: varchar("status", { length: 20 }).default("stub").notNull(),
  /** Delivery provider: graph | resend | stub (Phase 2a). */
  provider: varchar("provider", { length: 30 }).default("resend").notNull(),
  error: text("error"),
  ticketId: uuid("ticket_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("email_log_tenant_idx").on(t.tenantId)]);

// --------------------------- Outbound webhooks (Phase 2b) ----------------
// Soft-disabled (`status = disabled`), never hard-deleted, so the delivery
// ledger below stays auditable. `secret` is AES-256-GCM encrypted.
export const webhooks = pgTable("webhooks", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  name: varchar("name", { length: 150 }).notNull(),
  url: varchar("url", { length: 2000 }).notNull(),
  description: varchar("description", { length: 500 }),
  events: jsonb("events").$type<string[]>().default([]).notNull(),
  secret: text("secret").notNull(),
  status: varchar("status", { length: 20 }).default("active").notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index("webhooks_tenant_idx").on(t.tenantId),
  index("webhooks_tenant_status_idx").on(t.tenantId, t.status),
]);

export const webhookDeliveries = pgTable("webhook_deliveries", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  webhookId: uuid("webhook_id").references(() => webhooks.id, { onDelete: "cascade" }).notNull(),
  eventId: uuid("event_id").notNull(),
  eventType: varchar("event_type", { length: 80 }).notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  status: varchar("status", { length: 20 }).default("pending").notNull(),
  attempts: integer("attempts").default(0).notNull(),
  maxAttempts: integer("max_attempts").default(6).notNull(),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).defaultNow().notNull(),
  responseStatus: integer("response_status"),
  responseBody: text("response_body"),
  error: text("error"),
  durationMs: integer("duration_ms"),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index("webhook_deliveries_tenant_idx").on(t.tenantId, t.createdAt),
  index("webhook_deliveries_webhook_idx").on(t.webhookId, t.createdAt),
  index("webhook_deliveries_due_idx").on(t.status, t.nextAttemptAt),
]);

// --------------------------- Public REST API (Phase 2c) ------------------
// `secretHash` is a SHA-256 hash of the secret half (with the public key id as
// context); the full key is shown exactly once at creation. Keys are revoked
// (soft), never hard-deleted, so request history stays attributable.
export const apiKeys = pgTable("api_keys", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  name: varchar("name", { length: 150 }).notNull(),
  description: varchar("description", { length: 500 }),
  keyId: varchar("key_id", { length: 40 }).notNull().unique(),
  prefix: varchar("prefix", { length: 60 }).notNull(),
  secretHash: varchar("secret_hash", { length: 128 }).notNull(),
  scopes: jsonb("scopes").$type<string[]>().default([]).notNull(),
  rateLimitPerMinute: integer("rate_limit_per_minute").default(60).notNull(),
  status: varchar("status", { length: 20 }).default("active").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("api_keys_tenant_idx").on(t.tenantId, t.createdAt)]);

export const apiIdempotencyKeys = pgTable("api_idempotency_keys", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }).notNull(),
  apiKeyId: uuid("api_key_id").references(() => apiKeys.id, { onDelete: "cascade" }).notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 255 }).notNull(),
  requestHash: varchar("request_hash", { length: 64 }).notNull(),
  status: varchar("status", { length: 20 }).default("processing").notNull(),
  responseStatus: integer("response_status"),
  responseBody: text("response_body"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (t) => [
  uniqueIndex("api_idempotency_keys_unique_idx").on(t.apiKeyId, t.idempotencyKey),
  index("api_idempotency_keys_expires_idx").on(t.expiresAt),
]);

export const apiRateLimitWindows = pgTable("api_rate_limit_windows", {
  apiKeyId: uuid("api_key_id").references(() => apiKeys.id, { onDelete: "cascade" }).notNull(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  count: integer("count").default(0).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  primaryKey({ columns: [t.apiKeyId, t.windowStart] }),
  index("api_rate_limit_windows_window_idx").on(t.windowStart),
]);

export type Tenant = typeof tenants.$inferSelect;
export type NewTenant = typeof tenants.$inferInsert;
export type User = typeof users.$inferSelect;
export type Ticket = typeof tickets.$inferSelect;
export type NewTicket = typeof tickets.$inferInsert;
export type Message = typeof messages.$inferSelect;
export type Customer = typeof customers.$inferSelect;
export type TicketEvent = typeof ticketEvents.$inferSelect;
export type SlaPolicy = typeof slaPolicies.$inferSelect;
export type AutomationRule = typeof automationRules.$inferSelect;
export type CannedReply = typeof cannedReplies.$inferSelect;
export type Macro = typeof macros.$inferSelect;
export type CallLog = typeof callLog.$inferSelect;
export type PhoneNumber = typeof phoneNumbers.$inferSelect;
export type IvrMenu = typeof ivrMenus.$inferSelect;
export type CallRecording = typeof callRecordings.$inferSelect;
export type KbArticle = typeof kbArticles.$inferSelect;
export type ChatVisitor = typeof chatVisitors.$inferSelect;
export type NewChatVisitor = typeof chatVisitors.$inferInsert;
export type ChatConversation = typeof chatConversations.$inferSelect;
export type NewChatConversation = typeof chatConversations.$inferInsert;
export type ChatMessage = typeof chatMessages.$inferSelect;
export type NewChatMessage = typeof chatMessages.$inferInsert;
export type Department = typeof departments.$inferSelect;
export type Role = typeof roles.$inferSelect;
export type RoleAssignment = typeof roleAssignments.$inferSelect;
export type TicketTransfer = typeof ticketTransfers.$inferSelect;
