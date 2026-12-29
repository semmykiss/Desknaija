import { sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  varchar,
  boolean,
  timestamp,
  integer,
  jsonb,
  numeric,
  index,
  uniqueIndex,
  primaryKey,
  pgEnum,
} from "drizzle-orm/pg-core";

// --------------------------- Enums ---------------------------------------
export const userRoleEnum = pgEnum("user_role", [
  "owner",
  "admin",
  "agent",
  "customer",
]);
export const ticketStatusEnum = pgEnum("ticket_status", [
  "open",
  "pending",
  "resolved",
  "closed",
]);
export const ticketPriorityEnum = pgEnum("ticket_priority", [
  "low",
  "medium",
  "high",
  "urgent",
]);
export const ticketChannelEnum = pgEnum("ticket_channel", [
  "email",
  "portal",
  "chat",
  "call",
  "whatsapp",
  "api",
  "facebook",
  "instagram",
  "x",
  "sms",
]);
export const messageAuthorEnum = pgEnum("message_author", [
  "agent",
  "customer",
  "system",
]);
export const slaStatusEnum = pgEnum("sla_status", [
  "on_track",
  "at_risk",
  "breached",
  "met",
]);

export const TICKET_TYPES = [
  "question",
  "incident",
  "problem",
  "feature",
] as const;
export type TicketType = (typeof TICKET_TYPES)[number];

// --------------------------- Tenants -------------------------------------
export const tenants = pgTable("tenants", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: varchar("name", { length: 200 }).notNull(),
  slug: varchar("slug", { length: 100 }).notNull().unique(),
  domain: varchar("domain", { length: 200 }),
  plan: varchar("plan", { length: 50 }).default("free").notNull(),
  settings: jsonb("settings")
    .$type<Record<string, unknown>>()
    .default({})
    .notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

// --------------------------- Users ---------------------------------------
export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").references(() => tenants.id, {
      onDelete: "cascade",
    }),
    name: varchar("name", { length: 200 }).notNull(),
    email: varchar("email", { length: 320 }).notNull(),
    passwordHash: text("password_hash"),
    role: userRoleEnum("role").default("customer").notNull(),
    title: varchar("title", { length: 150 }),
    availability: varchar("availability", { length: 20 })
      .default("online")
      .notNull(),
    avatarUrl: text("avatar_url"),
    /** Self-service profile fields (editable from /dashboard/profile). */
    displayName: varchar("display_name", { length: 120 }),
    pronouns: varchar("pronouns", { length: 40 }),
    bio: varchar("bio", { length: 600 }),
    phone: varchar("phone", { length: 40 }),
    location: varchar("location", { length: 120 }),
    timezone: varchar("timezone", { length: 80 }),
    locale: varchar("locale", { length: 20 }),
    profileColor: varchar("profile_color", { length: 20 }),
    signature: varchar("signature", { length: 1000 }),
    emailVerified: timestamp("email_verified", { withTimezone: true }),
    twoFactorEnabled: boolean("two_factor_enabled").default(false).notNull(),
    /** TOTP MFA (base32 secret; enforced once mfaEnabledAt is set). */
    mfaSecret: varchar("mfa_secret", { length: 64 }),
    mfaEnabledAt: timestamp("mfa_enabled_at", { withTimezone: true }),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    /** deactivation replaces hard delete. Inactive users cannot sign in. */
    isActive: boolean("is_active").default(true).notNull(),
    deactivatedAt: timestamp("deactivated_at", { withTimezone: true }),
    /** provider-assigned externalId for SCIM-provisioned members. */
    scimExternalId: varchar("scim_external_id", { length: 255 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("users_tenant_email_idx").on(t.tenantId, t.email),
    index("users_tenant_idx").on(t.tenantId),
  ],
);

// One-time tokens for agent invitations and password resets
export const inviteTokens = pgTable("invite_tokens", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id")
    .references(() => tenants.id, { onDelete: "cascade" })
    .notNull(),
  email: varchar("email", { length: 320 }).notNull(),
  name: varchar("name", { length: 200 }),
  role: userRoleEnum("role").default("agent").notNull(),
  token: varchar("token", { length: 128 }).notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  /** role + scope to grant on acceptance (roleKey defaults to "agent"). */
  roleKey: varchar("role_key", { length: 60 }),
  scopeType: varchar("scope_type", { length: 20 }),
  scopeId: uuid("scope_id"),
  /** Optional direct module selection to apply on acceptance (overrides role permissions). */
  modules: jsonb("modules"),
  jobDescription: text("job_description"),
  createdBy: uuid("created_by").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

// ---------------------------------------------------------------------------
// Departments, groups, permission RBAC (see migrations/0001..0002)
// ---------------------------------------------------------------------------
export const departments = pgTable(
  "departments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    slug: varchar("slug", { length: 100 }).notNull(),
    description: text("description"),
    /** Restricted departments (e.g. HR): tickets visible only to department members and the requester. */
    isRestricted: boolean("is_restricted").default(false).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("departments_tenant_slug_uq").on(t.tenantId, t.slug),
    index("departments_tenant_idx").on(t.tenantId),
  ],
);

export const userDepartments = pgTable(
  "user_departments",
  {
    departmentId: uuid("department_id")
      .references(() => departments.id, { onDelete: "cascade" })
      .notNull(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.departmentId, t.userId] }),
    index("user_departments_user_idx").on(t.tenantId, t.userId),
  ],
);

export const permissions = pgTable("permissions", {
  code: varchar("code", { length: 100 }).primaryKey(),
  description: varchar("description", { length: 300 }).notNull(),
  category: varchar("category", { length: 50 }).notNull(),
});

export const roles = pgTable(
  "roles",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").references(() => tenants.id, {
      onDelete: "cascade",
    }),
    key: varchar("key", { length: 60 }).notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    description: varchar("description", { length: 300 }),
    isSystem: boolean("is_system").default(false).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("roles_tenant_idx").on(t.tenantId)],
);

export const rolePermissions = pgTable(
  "role_permissions",
  {
    roleId: uuid("role_id")
      .references(() => roles.id, { onDelete: "cascade" })
      .notNull(),
    permissionCode: varchar("permission_code", { length: 100 })
      .references(() => permissions.code, { onDelete: "cascade" })
      .notNull(),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permissionCode] })],
);

export const roleAssignments = pgTable(
  "role_assignments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    roleId: uuid("role_id")
      .references(() => roles.id, { onDelete: "restrict" })
      .notNull(),
    /** own | group | department | tenant */
    scopeType: varchar("scope_type", { length: 20 }).notNull(),
    scopeId: uuid("scope_id"),
    isActive: boolean("is_active").default(true).notNull(),
    assignedBy: uuid("assigned_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("role_assignments_user_idx").on(t.tenantId, t.userId, t.isActive),
  ],
);

/**
 * Per-agent module access profile. When present, its selected modules are the
 * permission set used for the agent's active role assignments (scopes and
 * memberships are unchanged). Absent = use the assigned role's permissions.
 */
export const agentAccessProfiles = pgTable(
  "agent_access_profiles",
  {
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    modules: jsonb("modules").default([]).notNull(),
    jobDescription: text("job_description"),
    updatedBy: uuid("updated_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.userId] }),
    index("agent_access_profiles_tenant_idx").on(t.tenantId),
  ],
);

export const categories = pgTable("categories", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id")
    .references(() => tenants.id, { onDelete: "cascade" })
    .notNull(),
  name: varchar("name", { length: 100 }).notNull(),
  description: varchar("description", { length: 300 }),
  departmentId: uuid("department_id").references(() => departments.id, {
    onDelete: "restrict",
  }),
  groupId: uuid("group_id").references(() => teams.id, {
    onDelete: "set null",
  }),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const ticketTransfers = pgTable(
  "ticket_transfers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    ticketId: uuid("ticket_id")
      .references(() => tickets.id, { onDelete: "cascade" })
      .notNull(),
    fromDepartmentId: uuid("from_department_id").references(
      () => departments.id,
      { onDelete: "set null" },
    ),
    toDepartmentId: uuid("to_department_id").references(() => departments.id, {
      onDelete: "set null",
    }),
    fromGroupId: uuid("from_group_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    toGroupId: uuid("to_group_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    fromAssigneeId: uuid("from_assignee_id"),
    toAssigneeId: uuid("to_assignee_id"),
    actorId: uuid("actor_id"),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("ticket_transfers_ticket_idx").on(t.ticketId)],
);

// --------------------------- Ticket taxonomy --------------------
export type CustomFieldType =
  | "text"
  | "textarea"
  | "number"
  | "date"
  | "select"
  | "multiselect"
  | "checkbox";

export const ticketTypes = pgTable(
  "ticket_types",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 100 }).notNull(),
    slug: varchar("slug", { length: 100 }).notNull(),
    description: varchar("description", { length: 500 }),
    color: varchar("color", { length: 20 }).default("#4C1D95").notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    /** null = tenant-wide; otherwise the type applies to this department only. */
    departmentId: uuid("department_id").references(() => departments.id, {
      onDelete: "restrict",
    }),
    position: integer("position").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("ticket_types_tenant_idx").on(t.tenantId),
    uniqueIndex("ticket_types_tenant_slug_idx").on(t.tenantId, t.slug),
  ],
);

export const customFields = pgTable(
  "custom_fields",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    slug: varchar("slug", { length: 120 }).notNull(),
    fieldType: varchar("field_type", { length: 20 })
      .$type<CustomFieldType>()
      .notNull(),
    /** Options for select/multiselect: [{ value, label }] or ["a","b"]. */
    options: jsonb("options")
      .$type<Array<{ value: string; label?: string } | string>>()
      .default([])
      .notNull(),
    helpText: varchar("help_text", { length: 500 }),
    isRequired: boolean("is_required").default(false).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    departmentId: uuid("department_id").references(() => departments.id, {
      onDelete: "restrict",
    }),
    position: integer("position").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("custom_fields_tenant_idx").on(t.tenantId),
    uniqueIndex("custom_fields_tenant_slug_idx").on(t.tenantId, t.slug),
  ],
);

export const passwordResetTokens = pgTable("password_reset_tokens", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .references(() => users.id, { onDelete: "cascade" })
    .notNull(),
  token: varchar("token", { length: 128 }).notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

// --------------------------- Teams --------------------------------------
export const teams = pgTable(
  "teams",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    description: text("description"),
    /** a team is a support group inside a department. */
    departmentId: uuid("department_id").references(() => departments.id, {
      onDelete: "restrict",
    }),
    /** provider-assigned externalId for SCIM-provisioned groups. */
    scimExternalId: varchar("scim_external_id", { length: 255 }),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("teams_tenant_idx").on(t.tenantId)],
);

export const teamMembers = pgTable(
  "team_members",
  {
    teamId: uuid("team_id")
      .references(() => teams.id, { onDelete: "cascade" })
      .notNull(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    tenantId: uuid("tenant_id").references(() => tenants.id, {
      onDelete: "cascade",
    }),
    isActive: boolean("is_active").default(true).notNull(),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.userId] })],
);

// --------------------------- Companies / B2B accounts -------------------
export const companies = pgTable(
  "companies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    domain: varchar("domain", { length: 255 }),
    industry: varchar("industry", { length: 120 }),
    website: varchar("website", { length: 500 }),
    email: varchar("email", { length: 320 }),
    phone: varchar("phone", { length: 50 }),
    address: varchar("address", { length: 500 }),
    city: varchar("city", { length: 120 }),
    country: varchar("country", { length: 120 }),
    notes: text("notes"),
    isActive: boolean("is_active").default(true).notNull(),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("companies_tenant_idx").on(t.tenantId),
    uniqueIndex("companies_tenant_name_idx").on(t.tenantId, t.name),
  ],
);

// --------------------------- Customers ----------------------------------
export const customers = pgTable(
  "customers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    email: varchar("email", { length: 320 }),
    phone: varchar("phone", { length: 50 }),
    company: varchar("company", { length: 200 }),
    companyId: uuid("company_id").references(() => companies.id, {
      onDelete: "set null",
    }),
    avatarUrl: text("avatar_url"),
    locale: varchar("locale", { length: 20 }).default("en").notNull(),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("customers_tenant_idx").on(t.tenantId),
    uniqueIndex("customers_tenant_email_idx").on(t.tenantId, t.email),
  ],
);

// --------------------------- Tickets -------------------------------------
export const tickets = pgTable(
  "tickets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    number: integer("number").notNull(),
    subject: varchar("subject", { length: 300 }).notNull(),
    status: varchar("status", { length: 60 }).default("open").notNull(),
    priority: ticketPriorityEnum("priority").default("medium").notNull(),
    /** Ticket type slug (catalogue key, up to 60 chars). */
    type: varchar("type", { length: 60 }).default("question").notNull(),
    category: varchar("category", { length: 100 }),
    channel: ticketChannelEnum("channel").default("portal").notNull(),
    customerId: uuid("customer_id").references(() => customers.id, {
      onDelete: "set null",
    }),
    assigneeId: uuid("assignee_id").references(() => users.id, {
      onDelete: "set null",
    }),
    teamId: uuid("team_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    /** owning department (always set by services) + optional group (mirrors team_id). */
    departmentId: uuid("department_id").references(() => departments.id, {
      onDelete: "restrict",
    }),
    groupId: uuid("group_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    /** child→parent link and merge target (set on duplicates after merge). */
    parentTicketId: uuid("parent_ticket_id").references((): any => tickets.id, {
      onDelete: "set null",
    }),
    mergedIntoId: uuid("merged_into_id").references((): any => tickets.id, {
      onDelete: "set null",
    }),
    mergedAt: timestamp("merged_at", { withTimezone: true }),
    /** the catalogue service this ticket was filed for. */
    serviceId: uuid("service_id").references((): any => services.id, {
      onDelete: "set null",
    }),
    slaPolicyId: uuid("sla_policy_id").references(() => slaPolicies.id, {
      onDelete: "set null",
    }),
    firstResponseAt: timestamp("first_response_at", { withTimezone: true }),
    firstResponseDueAt: timestamp("first_response_due_at", {
      withTimezone: true,
    }),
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
    /** Per-ticket requester email override; falls back to the customer's email. */
    requesterEmail: varchar("requester_email", { length: 320 }),
    /** CC addresses kept on the ticket for Reply All. */
    ccs: jsonb("ccs").$type<string[]>().default([]).notNull(),
    followers: jsonb("followers").$type<string[]>().default([]).notNull(),
    customFields: jsonb("custom_fields")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    tags: text("tags").array().default([]).notNull(),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("tickets_tenant_idx").on(t.tenantId),
    index("tickets_tenant_status_idx").on(t.tenantId, t.status),
    index("tickets_tenant_assignee_idx").on(t.tenantId, t.assigneeId),
    index("tickets_tenant_updated_idx").on(t.tenantId, t.updatedAt),
    index("tickets_tenant_status_updated_idx").on(
      t.tenantId,
      t.status,
      t.updatedAt,
    ),
    index("tickets_tenant_assignee_status_idx").on(
      t.tenantId,
      t.assigneeId,
      t.status,
    ),
    index("tickets_tenant_due_idx").on(t.tenantId, t.dueAt),
    uniqueIndex("tickets_tenant_number_idx").on(t.tenantId, t.number),
  ],
);

// --------------------------- Messages ------------------------------------
export const messages = pgTable(
  "messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    ticketId: uuid("ticket_id")
      .references(() => tickets.id, { onDelete: "cascade" })
      .notNull(),
    authorType: messageAuthorEnum("author_type").notNull(),
    authorId: uuid("author_id"),
    authorName: varchar("author_name", { length: 200 }).notNull(),
    body: text("body").notNull(),
    isInternal: boolean("is_internal").default(false).notNull(),
    /** Recipient snapshot for public replies (requester address(es)). */
    toAddresses: jsonb("to_addresses").$type<string[]>().default([]).notNull(),
    /** CC snapshot for public replies (Reply All / inbound CC). */
    ccAddresses: jsonb("cc_addresses").$type<string[]>().default([]).notNull(),
    attachments: jsonb("attachments")
      .$type<Array<{ name: string; url: string; size: number }>>()
      .default([])
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("messages_ticket_idx").on(t.ticketId),
    index("messages_ticket_created_idx").on(t.ticketId, t.createdAt),
  ],
);

// --------------------------- Ticket events (change history) --------------
export const ticketEvents = pgTable(
  "ticket_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    ticketId: uuid("ticket_id")
      .references(() => tickets.id, { onDelete: "cascade" })
      .notNull(),
    type: varchar("type", { length: 50 }).notNull(),
    actorId: uuid("actor_id"),
    actorName: varchar("actor_name", { length: 200 }),
    message: text("message").notNull(),
    meta: jsonb("meta").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("ticket_events_ticket_idx").on(t.ticketId),
    index("ticket_events_ticket_created_idx").on(t.ticketId, t.createdAt),
  ],
);

// --------------------------- SLA alert ledger -------------------
// Idempotency ledger: a (ticket_id, kind) pair is only ever announced once.
export const slaAlerts = pgTable(
  "sla_alerts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    ticketId: uuid("ticket_id")
      .references(() => tickets.id, { onDelete: "cascade" })
      .notNull(),
    kind: varchar("kind", { length: 30 }).notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("sla_alerts_ticket_kind_idx").on(t.ticketId, t.kind),
    index("sla_alerts_tenant_idx").on(t.tenantId),
  ],
);

// --------------------------- Attachments ------------------------
export const attachments = pgTable(
  "attachments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    ticketId: uuid("ticket_id")
      .references(() => tickets.id, { onDelete: "cascade" })
      .notNull(),
    messageId: uuid("message_id").references(() => messages.id, {
      onDelete: "set null",
    }),
    uploaderId: uuid("uploader_id").references(() => users.id, {
      onDelete: "set null",
    }),
    fileName: varchar("file_name", { length: 255 }).notNull(),
    mimeType: varchar("mime_type", { length: 150 }).notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: varchar("sha256", { length: 64 }).notNull(),
    storageKey: varchar("storage_key", { length: 500 }).notNull(),
    scanStatus: varchar("scan_status", { length: 20 })
      .$type<"pending" | "clean" | "infected" | "rejected" | "failed">()
      .default("pending")
      .notNull(),
    scanDetail: varchar("scan_detail", { length: 500 }),
    scannedAt: timestamp("scanned_at", { withTimezone: true }),
    isDeleted: boolean("is_deleted").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("attachments_ticket_idx").on(t.ticketId),
    index("attachments_tenant_idx").on(t.tenantId),
    uniqueIndex("attachments_storage_key_idx").on(t.storageKey),
  ],
);

// --------------------------- Tags ----------------------------------------
export const tags = pgTable(
  "tags",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 100 }).notNull(),
    color: varchar("color", { length: 20 }).default("#4C1D95").notNull(),
    departmentId: uuid("department_id").references(() => departments.id, {
      onDelete: "restrict",
    }),
  },
  (t) => [uniqueIndex("tags_tenant_name_idx").on(t.tenantId, t.name)],
);

// --------------------------- Canned replies & macros ---------------------
export const cannedReplies = pgTable(
  "canned_replies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    shortcut: varchar("shortcut", { length: 50 }),
    category: varchar("category", { length: 100 }),
    body: text("body").notNull(),
    departmentId: uuid("department_id").references(() => departments.id, {
      onDelete: "restrict",
    }),
    groupId: uuid("group_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("canned_tenant_idx").on(t.tenantId)],
);

export type MacroAction =
  | { type: "set_status"; value: string }
  | { type: "set_priority"; value: string }
  | { type: "set_type"; value: string }
  | { type: "add_tag"; value: string }
  | { type: "assign_me" }
  | { type: "assign_user"; value: string }
  | { type: "reply"; value: string };

export const macros = pgTable(
  "macros",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    description: varchar("description", { length: 300 }),
    body: text("body").default("").notNull(),
    actions: jsonb("actions").$type<MacroAction[]>().default([]).notNull(),
    useCount: integer("use_count").default(0).notNull(),
    departmentId: uuid("department_id").references(() => departments.id, {
      onDelete: "restrict",
    }),
    groupId: uuid("group_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("macros_tenant_idx").on(t.tenantId)],
);

// --------------------------- SLA Policies --------------------------------
export const slaPolicies = pgTable(
  "sla_policies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    description: varchar("description", { length: 300 }),
    firstResponseMinutes: integer("first_response_minutes")
      .default(60)
      .notNull(),
    resolutionMinutes: integer("resolution_minutes").default(1440).notNull(),
    /** Per-priority overrides: { urgent: { fr: 15, res: 240 }, ... } */
    targets: jsonb("targets")
      .$type<Record<string, { fr: number; res: number }>>()
      .default({})
      .notNull(),
    businessHoursOnly: boolean("business_hours_only").default(true).notNull(),
    pauseOnPending: boolean("pause_on_pending").default(true).notNull(),
    isDefault: boolean("is_default").default(false).notNull(),
    departmentId: uuid("department_id").references(() => departments.id, {
      onDelete: "restrict",
    }),
    groupId: uuid("group_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("sla_tenant_idx").on(t.tenantId)],
);

// --------------------------- Automation rules ----------------------------
export type AutomationCondition = {
  field:
    | "priority"
    | "channel"
    | "subject"
    | "body"
    | "type"
    | "customerCompany"
    | "tag"
    | "customerEmailDomain";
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
  | { type: "auto_reply"; value: string }
  | { type: "route_to_department"; value: string } // route to department by ID
  | { type: "route_to_group"; value: string } // route to group by ID
  | { type: "transfer_call"; value?: string } // transfer call to another agent;
                                                 // value optional teamId for least-loaded target

export const automationRules = pgTable(
  "automation_rules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    description: varchar("description", { length: 300 }),
    event: varchar("event", { length: 50 }).default("ticket.created").notNull(),
    conditions: jsonb("conditions")
      .$type<AutomationCondition[]>()
      .default([])
      .notNull(),
    actions: jsonb("actions").$type<AutomationAction[]>().default([]).notNull(),
    active: boolean("active").default(true).notNull(),
    position: integer("position").default(0).notNull(),
    runCount: integer("run_count").default(0).notNull(),
    departmentId: uuid("department_id").references(() => departments.id, {
      onDelete: "restrict",
    }),
    groupId: uuid("group_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("automation_tenant_idx").on(t.tenantId)],
);

// --------------------- Workflow builder -------------------------
// Multi-step successor to the simple automation rules: a trigger event, a
// nested condition group and an ordered list of steps. Runs are recorded in
// `workflow_runs` so agents can see what fired and why.
export type WorkflowConditionRule = {
  field:
    | "priority"
    | "channel"
    | "subject"
    | "body"
    | "type"
    | "tag"
    | "status"
    | "customerCompany"
    | "customerEmailDomain";
  op: "is" | "is_not" | "contains" | "not_contains" | "in";
  value: string;
};

export type WorkflowConditionGroup = {
  match: "all" | "any";
  rules: Array<WorkflowConditionRule | WorkflowConditionGroup>;
};

export type WorkflowStep =
  | { type: "assign_least_loaded"; teamId?: string }
  | { type: "assign_user"; userId: string }
  | { type: "assign_team"; teamId: string }
  | { type: "set_priority"; priority: string }
  | { type: "set_status"; status: string }
  | { type: "set_type"; ticketType: string }
  | { type: "set_department"; departmentId: string }
  | { type: "set_group"; teamId: string }
  | { type: "add_tag"; tag: string }
  | { type: "notify_team" }
  | { type: "notify_users"; userIds: string[] }
  | { type: "internal_note"; text: string }
  | { type: "auto_reply"; text: string }
  | { type: "create_approval"; title: string; amount?: number | null };

export const workflowRules = pgTable(
  "workflow_rules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    description: varchar("description", { length: 300 }),
    /** ticket.created | ticket.updated | sla.at_risk | sla.breached */
    event: varchar("event", { length: 50 }).default("ticket.created").notNull(),
    /** Nested condition group; null/empty means "every ticket". */
    conditions: jsonb("conditions").$type<WorkflowConditionGroup | null>(),
    steps: jsonb("steps").$type<WorkflowStep[]>().default([]).notNull(),
    active: boolean("active").default(true).notNull(),
    position: integer("position").default(0).notNull(),
    runCount: integer("run_count").default(0).notNull(),
    departmentId: uuid("department_id").references(() => departments.id, {
      onDelete: "restrict",
    }),
    groupId: uuid("group_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("workflow_tenant_idx").on(t.tenantId)],
);

export type WorkflowRunStepResult = {
  type: string;
  status: "applied" | "skipped" | "failed";
  detail: string;
};

export const workflowRuns = pgTable(
  "workflow_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    workflowId: uuid("workflow_id").references(() => workflowRules.id, {
      onDelete: "set null",
    }),
    ticketId: uuid("ticket_id").references(() => tickets.id, {
      onDelete: "set null",
    }),
    event: varchar("event", { length: 50 }).notNull(),
    /** completed | failed | skipped (conditions did not match) */
    status: varchar("status", { length: 20 }).default("completed").notNull(),
    stepResults: jsonb("step_results")
      .$type<WorkflowRunStepResult[]>()
      .default([])
      .notNull(),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("workflow_runs_tenant_idx").on(t.tenantId, t.createdAt),
    index("workflow_runs_workflow_idx").on(t.workflowId),
  ],
);

export const approvalRequests = pgTable(
  "approval_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    ticketId: uuid("ticket_id").references(() => tickets.id, {
      onDelete: "set null",
    }),
    title: varchar("title", { length: 200 }).notNull(),
    reason: text("reason"),
    /** Optional monetary amount (e.g. refund ceiling). Drizzle returns numeric as string. */
    amount: numeric("amount", { precision: 12, scale: 2 }),
    /** pending | approved | rejected | expired | cancelled */
    status: varchar("status", { length: 20 }).default("pending").notNull(),
    requestedBy: uuid("requested_by").references(() => users.id, {
      onDelete: "set null",
    }),
    requestedAt: timestamp("requested_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    decidedBy: uuid("decided_by").references(() => users.id, {
      onDelete: "set null",
    }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
  },
  (t) => [
    index("approval_requests_tenant_idx").on(t.tenantId, t.status),
    index("approval_requests_ticket_idx").on(t.ticketId),
  ],
);

export type WorkflowRule = typeof workflowRules.$inferSelect;
export type WorkflowRun = typeof workflowRuns.$inferSelect;
export type ApprovalRequest = typeof approvalRequests.$inferSelect;

// --------------------------- Live Chat -----------------------------------
export const chatVisitors = pgTable(
  "chat_visitors",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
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
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("chat_visitors_tenant_idx").on(t.tenantId),
    index("chat_visitors_session_idx").on(t.sessionId),
  ],
);

export const chatConversations = pgTable(
  "chat_conversations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    visitorId: uuid("visitor_id")
      .references(() => chatVisitors.id, { onDelete: "cascade" })
      .notNull(),
    ticketId: uuid("ticket_id").references(() => tickets.id, {
      onDelete: "set null",
    }),
    assigneeId: uuid("assignee_id").references(() => users.id, {
      onDelete: "set null",
    }),
    status: varchar("status", { length: 20 }).default("open").notNull(), // open, pending, resolved, closed
    priority: varchar("priority", { length: 20 }).default("medium"), // low, medium, high, urgent
    subject: varchar("subject", { length: 300 }),
    // Agent-side fork: this conversation was branched from another chat at a message.
    forkedFromConversationId: uuid("forked_from_conversation_id"),
    forkedFromMessageId: uuid("forked_from_message_id"),
    unreadCount: integer("unread_count").default(0).notNull(),
    // Offline messaging: true when the visitor left a message outside business/agent hours
    offline: boolean("offline").default(false).notNull(),
    // Chat CSAT (SalesIQ-style feedback after resolution)
    csatRating: integer("csat_rating"),
    csatComment: text("csat_comment"),
    csatAt: timestamp("csat_at", { withTimezone: true }),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("chat_conversations_tenant_idx").on(t.tenantId),
    index("chat_conversations_visitor_idx").on(t.visitorId),
    index("chat_conversations_assignee_idx").on(t.assigneeId),
    index("chat_conversations_status_idx").on(t.status),
  ],
);

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    conversationId: uuid("conversation_id")
      .references(() => chatConversations.id, { onDelete: "cascade" })
      .notNull(),
    authorType: messageAuthorEnum("author_type").notNull(), // agent | customer | system
    authorId: uuid("author_id"),
    authorName: varchar("author_name", { length: 200 }).notNull(),
    body: text("body").notNull(),
    isInternal: boolean("is_internal").default(false).notNull(),
    // Quoted reply target inside the same conversation (FK lives in migration 0025).
    replyToMessageId: uuid("reply_to_message_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("chat_messages_conversation_idx").on(t.conversationId),
    index("chat_messages_tenant_idx").on(t.tenantId),
  ],
);

// --------------------------- Live chat vision -------------------
export const chatEngagementTriggers = pgTable(
  "chat_engagement_triggers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 150 }).notNull(),
    /** time_on_page | scroll_depth | exit_intent | page_views | url_match */
    kind: varchar("kind", { length: 30 }).notNull(),
    status: varchar("status", { length: 20 }).default("active").notNull(),
    config: jsonb("config")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    message: varchar("message", { length: 500 })
      .notNull()
      .default("Need a hand? We're here to help."),
    priority: integer("priority").default(100).notNull(),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("chat_engagement_triggers_tenant_idx").on(
      t.tenantId,
      t.status,
      t.priority,
    ),
  ],
);

export const chatEngagementFires = pgTable(
  "chat_engagement_fires",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    triggerId: uuid("trigger_id")
      .references(() => chatEngagementTriggers.id, { onDelete: "cascade" })
      .notNull(),
    visitorId: uuid("visitor_id")
      .references(() => chatVisitors.id, { onDelete: "cascade" })
      .notNull(),
    pageUrl: varchar("page_url", { length: 1000 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("chat_engagement_fires_visitor_idx").on(t.visitorId, t.createdAt),
    uniqueIndex("chat_engagement_fires_unique_idx").on(
      t.triggerId,
      t.visitorId,
      t.pageUrl,
    ),
  ],
);

// ------------------- Live chat routing rules (Tier 2) ---------------------
// Per-tenant rules matching a visitor's first message / page URL to a
// department and assigning to the least-recently-assigned online agent.
export const chatRoutingRules = pgTable(
  "chat_routing_rules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 150 }).notNull(),
    description: varchar("description", { length: 300 }),
    /** any_match | all_match - how the keyword/URL conditions combine. */
    matchMode: varchar("match_mode", { length: 20 })
      .default("any_match")
      .notNull(),
    /** Comma-separated keywords matched against the visitor's first message (case-insensitive). */
    keywords: jsonb("keywords").$type<string[]>().default([]).notNull(),
    /** Glob pattern matched against the visitor's current page URL (* is a wildcard). */
    urlPattern: varchar("url_pattern", { length: 1000 }),
    /** Optional department hint applied to the resulting ticket on chat -> ticket conversion. */
    departmentId: uuid("department_id").references(() => departments.id, {
      onDelete: "set null",
    }),
    /** Optional group the matched agents must belong to. */
    groupId: uuid("group_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    /** round_robin | least_loaded - how an online agent is picked. */
    strategy: varchar("strategy", { length: 20 })
      .default("round_robin")
      .notNull(),
    status: varchar("status", { length: 20 }).default("active").notNull(),
    priority: integer("priority").default(100).notNull(),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("chat_routing_rules_tenant_idx").on(t.tenantId, t.status, t.priority),
  ],
);

/** Last-assignment cursor per rule+agent, so round-robin survives restarts. */
export const chatRoutingCursors = pgTable(
  "chat_routing_cursors",
  {
    ruleId: uuid("rule_id")
      .references(() => chatRoutingRules.id, { onDelete: "cascade" })
      .notNull(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    lastAssignedAt: timestamp("last_assigned_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [primaryKey({ columns: [t.ruleId, t.userId] })],
);

/** Audit-ish ledger of routing decisions, so agents can see why a chat was assigned. */
export const chatRoutingDecisions = pgTable(
  "chat_routing_decisions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    conversationId: uuid("conversation_id").references(
      () => chatConversations.id,
      { onDelete: "set null" },
    ),
    ruleId: uuid("rule_id").references(() => chatRoutingRules.id, {
      onDelete: "set null",
    }),
    assigneeId: uuid("assignee_id").references(() => users.id, {
      onDelete: "set null",
    }),
    reason: varchar("reason", { length: 300 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("chat_routing_decisions_tenant_idx").on(t.tenantId, t.createdAt),
  ],
);

// --------------------------- Call center ------------------------
/**
 * Generic SIP trunk profile (Nigeria-first). Credentials are stored as
 * AES-256-GCM ciphertext via `encryptSecret` and never returned by the API.
 * Calls are originated/controlled through the optional HTTP SIP bridge, or an
 * existing PBX/SBC posts signed events to `/api/telephony/sip`.
 */
export const sipTrunks = pgTable(
  "sip_trunks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 150 }).notNull(),
    provider: varchar("provider", { length: 40 })
      .default("generic_sip")
      .notNull(),
    country: varchar("country", { length: 2 }).default("NG").notNull(),
    sipServer: varchar("sip_server", { length: 255 }).notNull(),
    sipPort: integer("sip_port").default(5060).notNull(),
    transport: varchar("transport", { length: 10 }).default("udp").notNull(),
    outboundProxy: varchar("outbound_proxy", { length: 255 }),
    authUsername: varchar("auth_username", { length: 150 }),
    /** AES-256-GCM ciphertext of the SIP auth password. */
    authPassword: text("auth_password"),
    callerId: varchar("caller_id", { length: 30 }),
    didNumbers: text("did_numbers").array().notNull().default([]),
    codec: varchar("codec", { length: 120 })
      .default("opus,g711a,g711u")
      .notNull(),
    gatewayUrl: varchar("gateway_url", { length: 500 }),
    /** AES-256-GCM ciphertext of the bridge bearer token. */
    gatewaySecret: text("gateway_secret"),
    /** HMAC-SHA256 secret the SIP bridge uses to sign inbound webhook events. */
    webhookSecret: varchar("webhook_secret", { length: 128 }),
    status: varchar("status", { length: 20 }).default("active").notNull(), // active | disabled
    settings: jsonb("settings")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    lastTestedAt: timestamp("last_tested_at", { withTimezone: true }),
    lastTestOk: boolean("last_test_ok"),
    lastError: text("last_error"),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("sip_trunks_tenant_name_idx").on(t.tenantId, t.name),
    index("sip_trunks_tenant_status_idx").on(t.tenantId, t.status),
  ],
);

export const phoneNumbers = pgTable(
  "phone_numbers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    /** E.164 number, e.g. +2348012345678. */
    e164: varchar("e164", { length: 30 }).notNull(),
    friendlyName: varchar("friendly_name", { length: 150 }),
    /** Twilio IncomingPhoneNumber SID (not a secret). */
    twilioSid: varchar("twilio_sid", { length: 64 }),
    provider: varchar("provider", { length: 20 }).default("twilio").notNull(), // twilio | sip_trunk
    sipTrunkId: uuid("sip_trunk_id").references(() => sipTrunks.id, {
      onDelete: "set null",
    }),
    /** Outbound call cap per rolling hour; null = unlimited. */
    maxCallsPerHour: integer("max_calls_per_hour"),
    /** Outbound call cap per rolling 24 hours; null = unlimited. */
    maxCallsPerDay: integer("max_calls_per_day"),
    /** Calendar-month outbound spend cap in minor units (kobo/cents). */
    monthlySpendCapCents: integer("monthly_spend_cap_cents"),
    /** Blended cost per answered minute in minor units used for spend caps. */
    costPerMinuteCents: integer("cost_per_minute_cents").default(0).notNull(),
    status: varchar("status", { length: 20 }).default("active").notNull(), // active | disabled
    ivrMenuId: uuid("ivr_menu_id").references(() => ivrMenus.id, {
      onDelete: "set null",
    }),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("phone_numbers_tenant_e164_idx").on(t.tenantId, t.e164),
    index("phone_numbers_tenant_idx").on(t.tenantId),
    index("phone_numbers_sip_trunk_idx").on(t.sipTrunkId),
  ],
);

/** An IVR route: pressing a key dispatches to a ticket, department, menu, forward target or hangup. */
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

export const ivrMenus = pgTable(
  "ivr_menus",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 150 }).notNull(),
    greeting: text("greeting").notNull(),
    /** key -> route map, e.g. { "1": { type: "department", target: "<id>" } }. */
    routes: jsonb("routes")
      .$type<Record<string, IvrRoute>>()
      .default({})
      .notNull(),
    fallback: jsonb("fallback")
      .$type<IvrRoute>()
      .default({ type: "hangup" })
      .notNull(),
    status: varchar("status", { length: 20 }).default("active").notNull(), // active | disabled
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("ivr_menus_tenant_idx").on(t.tenantId, t.status)],
);

export const callLog = pgTable(
  "call_log",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    phoneNumberId: uuid("phone_number_id").references(() => phoneNumbers.id, {
      onDelete: "set null",
    }),
    trunkId: uuid("trunk_id").references(() => sipTrunks.id, {
      onDelete: "set null",
    }),
    /** Twilio Call SID or SIP bridge call id - idempotency key for webhook retries. */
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
    ticketId: uuid("ticket_id").references(() => tickets.id, {
      onDelete: "set null",
    }),
    conversationId: uuid("conversation_id"),
    customerId: uuid("customer_id").references(() => customers.id, {
      onDelete: "set null",
    }),
    ivrMenuId: uuid("ivr_menu_id").references(() => ivrMenus.id, {
      onDelete: "set null",
    }),
    handledBy: uuid("handled_by").references(() => users.id, {
      onDelete: "set null",
    }),
    disposition: varchar("disposition", { length: 40 }),
    notes: text("notes"),
    ivrPath: text("ivr_path").array().notNull().default([]),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("call_log_tenant_sid_idx").on(t.tenantId, t.callSid),
    index("call_log_tenant_created_idx").on(t.tenantId, t.createdAt),
    index("call_log_ticket_idx").on(t.ticketId),
    index("call_log_trunk_idx").on(t.trunkId),
  ],
);

export const callEvents = pgTable(
  "call_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    callLogId: uuid("call_log_id")
      .references(() => callLog.id, { onDelete: "cascade" })
      .notNull(),
    type: varchar("type", { length: 40 }).notNull(),
    actorId: uuid("actor_id").references(() => users.id, {
      onDelete: "set null",
    }),
    actorName: varchar("actor_name", { length: 200 }),
    detail: text("detail"),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("call_events_call_idx").on(t.tenantId, t.callLogId, t.createdAt),
  ],
);

export const callRecordings = pgTable(
  "call_recordings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    callLogId: uuid("call_log_id")
      .references(() => callLog.id, { onDelete: "cascade" })
      .notNull(),
    /** Twilio Recording SID. */
    recordingSid: varchar("recording_sid", { length: 64 }).notNull(),
    storageRef: text("storage_ref"),
    durationSeconds: integer("duration_seconds"),
    status: varchar("status", { length: 20 }).default("available").notNull(), // available | deleted (soft release)
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("call_recordings_sid_idx").on(t.tenantId, t.recordingSid),
  ],
);

export const voicemailMessages = pgTable(
  "voicemail_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    callLogId: uuid("call_log_id")
      .references(() => callLog.id, { onDelete: "cascade" })
      .notNull(),
    phoneNumberId: uuid("phone_number_id").references(() => phoneNumbers.id, {
      onDelete: "set null",
    }),
    trunkId: uuid("trunk_id").references(() => sipTrunks.id, {
      onDelete: "set null",
    }),
    fromNumber: varchar("from_number", { length: 30 }),
    durationSeconds: integer("duration_seconds"),
    /** Twilio RecordingSid or SIP bridge recording id. */
    recordingSid: varchar("recording_sid", { length: 128 }),
    recordingUrl: text("recording_url"),
    transcript: text("transcript"),
    transcriptStatus: varchar("transcript_status", { length: 20 })
      .default("pending")
      .notNull(), // pending | completed | unavailable | failed
    transcriptProvider: varchar("transcript_provider", { length: 40 }),
    transcriptModel: varchar("transcript_model", { length: 120 }),
    transcriptError: text("transcript_error"),
    status: varchar("status", { length: 20 }).default("new").notNull(), // new | read | archived
    heardAt: timestamp("heard_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("voicemail_messages_tenant_idx").on(
      t.tenantId,
      t.status,
      t.createdAt,
    ),
    index("voicemail_messages_call_idx").on(t.callLogId),
  ],
);

// --------------------------- Saved ticket views --------------------------
export const savedViews = pgTable(
  "saved_views",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 150 }).notNull(),
    filters: jsonb("filters")
      .$type<Record<string, string>>()
      .default({})
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("saved_views_tenant_idx").on(t.tenantId)],
);

// --------------------------- Service catalogue ------------------
export const services = pgTable(
  "services",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 150 }).notNull(),
    slug: varchar("slug", { length: 150 }).notNull(),
    description: varchar("description", { length: 1000 }),
    /** null = offered workspace-wide; otherwise scoped to the department. */
    departmentId: uuid("department_id").references(() => departments.id, {
      onDelete: "restrict",
    }),
    isActive: boolean("is_active").default(true).notNull(),
    position: integer("position").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("services_tenant_idx").on(t.tenantId),
    uniqueIndex("services_tenant_slug_idx").on(t.tenantId, t.slug),
  ],
);

export const kbCategories = pgTable(
  "kb_categories",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    slug: varchar("slug", { length: 120 }).notNull(),
    position: integer("position").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("kb_categories_tenant_idx").on(t.tenantId),
    uniqueIndex("kb_categories_tenant_slug_idx").on(t.tenantId, t.slug),
  ],
);

// --------------------------- Shared queues ----------------------
export const queues = pgTable(
  "queues",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 150 }).notNull(),
    description: varchar("description", { length: 300 }),
    /** null = tenant-wide queue; otherwise scoped to the department. */
    departmentId: uuid("department_id").references(() => departments.id, {
      onDelete: "restrict",
    }),
    groupId: uuid("group_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    /** Ticket list filter keys: status, priority, type, tag, assigneeId, channel, sort. */
    filters: jsonb("filters")
      .$type<Record<string, string>>()
      .default({})
      .notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    position: integer("position").default(0).notNull(),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("queues_tenant_idx").on(t.tenantId)],
);

// --------------------------- Channel connections ---------------
// One row per tenant channel. Graph credentials are stored encrypted in
// `secret`; everything else (app tenant/client id, mailbox) is plain config.
export const channelConnections = pgTable(
  "channel_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    /** email_graph today; whatsapp / teams / etc. later. */
    type: varchar("type", { length: 40 }).notNull(),
    name: varchar("name", { length: 150 }).notNull(),
    /** Mailbox UPN (email_graph) or phone-number id (whatsapp). */
    address: varchar("address", { length: 320 }).notNull(),
    status: varchar("status", { length: 20 }).default("active").notNull(),
    config: jsonb("config")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    /** AES-256-GCM ciphertext, never returned by the API. */
    secret: text("secret"),
    deltaLink: text("delta_link"),
    subscriptionId: varchar("subscription_id", { length: 200 }),
    subscriptionExpiresAt: timestamp("subscription_expires_at", {
      withTimezone: true,
    }),
    clientState: varchar("client_state", { length: 128 }),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("channel_connections_tenant_idx").on(t.tenantId),
    uniqueIndex("channel_connections_tenant_type_address_uq").on(
      t.tenantId,
      t.type,
      t.address,
    ),
  ],
);

// --------------------------- Social OAuth handshakes --------------------
// Holds the signed state, PKCE verifier, encrypted provider tokens and
// candidate accounts between "Connect" -> provider -> account picker. Rows
// expire quickly and are single-use; no provider token is ever put in a URL.
export const socialOAuthStates = pgTable(
  "social_oauth_states",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    platform: varchar("platform", { length: 20 }).notNull(),
    stateHash: varchar("state_hash", { length: 64 }).notNull(),
    codeVerifier: text("code_verifier"),
    accounts: jsonb("accounts").$type<unknown[]>().default([]).notNull(),
    tokenSecret: text("token_secret"),
    status: varchar("status", { length: 20 }).default("pending").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("social_oauth_states_state_hash_uq").on(t.stateHash),
    index("social_oauth_states_tenant_idx").on(
      t.tenantId,
      t.status,
      t.createdAt,
    ),
  ],
);

// --------------------------- Email OAuth handshakes ---------------------
// Single-use OAuth state for support mailbox connections (Microsoft 365,
// Google / Google Workspace, Zoho Mail). Mirrors social_oauth_states but holds
// one mailbox per handshake.
export const emailOAuthStates = pgTable(
  "email_oauth_states",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    /** microsoft | google | google_workspace | zoho */
    provider: varchar("provider", { length: 30 }).notNull(),
    stateHash: varchar("state_hash", { length: 64 }).notNull(),
    codeVerifier: text("code_verifier"),
    account: jsonb("account")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    tokenSecret: text("token_secret"),
    status: varchar("status", { length: 20 }).default("pending").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("email_oauth_states_state_hash_uq").on(t.stateHash),
    index("email_oauth_states_tenant_idx").on(
      t.tenantId,
      t.status,
      t.createdAt,
    ),
  ],
);

export const channelMessages = pgTable(
  "channel_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    connectionId: uuid("connection_id")
      .references(() => channelConnections.id, { onDelete: "cascade" })
      .notNull(),
    /** Provider id (Graph message id, or our generated Message-ID for outbound). */
    externalId: varchar("external_id", { length: 512 }).notNull(),
    internetMessageId: varchar("internet_message_id", { length: 512 }),
    conversationId: varchar("conversation_id", { length: 512 }),
    direction: varchar("direction", { length: 10 }).notNull(),
    ticketId: uuid("ticket_id").references(() => tickets.id, {
      onDelete: "set null",
    }),
    fromAddress: varchar("from_address", { length: 320 }),
    subject: varchar("subject", { length: 400 }),
    /** To / Cc addresses observed on inbound mail or used on outbound mail. */
    toAddresses: jsonb("to_addresses").$type<string[]>().default([]).notNull(),
    ccAddresses: jsonb("cc_addresses").$type<string[]>().default([]).notNull(),
    status: varchar("status", { length: 20 }).default("processed").notNull(),
    error: text("error"),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("channel_messages_tenant_idx").on(t.tenantId),
    index("channel_messages_ticket_idx").on(t.tenantId, t.ticketId),
    index("channel_messages_conversation_idx").on(
      t.tenantId,
      t.connectionId,
      t.conversationId,
    ),
    index("channel_messages_internet_idx").on(t.tenantId, t.internetMessageId),
    uniqueIndex("channel_messages_connection_external_uq").on(
      t.connectionId,
      t.externalId,
    ),
  ],
);

// --------------------------- WhatsApp service desk ----------------------
// Raw webhook deliveries. Written before acknowledging Meta (fast 200) and
// processed asynchronously by the worker, which makes Redis restarts safe.
export const whatsappWebhookEvents = pgTable(
  "whatsapp_webhook_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    object: varchar("object", { length: 40 }),
    field: varchar("field", { length: 80 }),
    phoneNumberId: varchar("phone_number_id", { length: 200 }),
    payloadSha256: varchar("payload_sha256", { length: 64 }).notNull(),
    rawBody: text("raw_body").notNull(),
    /** pending | processing | processed | ignored | failed */
    status: varchar("status", { length: 20 }).default("pending").notNull(),
    attempts: integer("attempts").default(0).notNull(),
    error: text("error"),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("whatsapp_webhook_events_status_idx").on(t.status, t.receivedAt),
    index("whatsapp_webhook_events_phone_idx").on(t.phoneNumberId),
    uniqueIndex("whatsapp_webhook_events_payload_uq").on(t.payloadSha256),
  ],
);

// Per-tenant WhatsApp message ledger (inbound and outbound) linked to the
// shared tickets/messages tables. Provider ids are unique per connection so
// webhook retries and polling can never create duplicate tickets/replies.
export const whatsappMessages = pgTable(
  "whatsapp_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    connectionId: uuid("connection_id")
      .references(() => channelConnections.id, { onDelete: "cascade" })
      .notNull(),
    ticketId: uuid("ticket_id").references(() => tickets.id, {
      onDelete: "set null",
    }),
    webhookEventId: uuid("webhook_event_id").references(
      () => whatsappWebhookEvents.id,
      { onDelete: "set null" },
    ),
    /** Internal ticket message id (messages.id) for UI/status correlation. */
    messageId: uuid("message_id").references(() => messages.id, {
      onDelete: "set null",
    }),
    /** Provider message id (wamid). Null for queued outbound rows. */
    externalId: varchar("external_id", { length: 512 }),
    /** inbound | outbound */
    direction: varchar("direction", { length: 10 }).notNull(),
    /** text | image | document | audio | video | location | interactive | ... */
    messageType: varchar("message_type", { length: 30 })
      .default("text")
      .notNull(),
    fromWaId: varchar("from_wa_id", { length: 50 }),
    toWaId: varchar("to_wa_id", { length: 50 }),
    /** Business-scoped user id (BSUID) when Meta provides it. */
    bsuid: varchar("bsuid", { length: 120 }),
    body: text("body"),
    /**
     * Inbound: received | processed | failed.
     * Outbound: queued | sent | delivered | read | failed.
     */
    status: varchar("status", { length: 20 }).default("received").notNull(),
    error: text("error"),
    /** Delivery attempts (outbound sends). */
    attempts: integer("attempts").default(0).notNull(),
    replyToExternalId: varchar("reply_to_external_id", { length: 512 }),
    waTimestamp: timestamp("wa_timestamp", { withTimezone: true }),
    pricing: jsonb("pricing").$type<Record<string, unknown>>(),
    raw: jsonb("raw").$type<Record<string, unknown>>(),
    templateId: uuid("template_id").references(() => whatsappTemplates.id, {
      onDelete: "set null",
    }),
    templateName: varchar("template_name", { length: 512 }),
    templateLanguage: varchar("template_language", { length: 32 }),
    templateParameters: jsonb("template_parameters").$type<unknown[]>(),
    mediaAttachmentId: uuid("media_attachment_id").references(
      () => attachments.id,
      { onDelete: "set null" },
    ),
    mediaStatus: varchar("media_status", { length: 20 }),
    mediaError: varchar("media_error", { length: 500 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("whatsapp_messages_tenant_ticket_idx").on(
      t.tenantId,
      t.ticketId,
      t.createdAt,
    ),
    index("whatsapp_messages_tenant_from_idx").on(
      t.tenantId,
      t.connectionId,
      t.fromWaId,
      t.createdAt,
    ),
    uniqueIndex("whatsapp_messages_connection_external_uq").on(
      t.connectionId,
      t.externalId,
    ),
    index("whatsapp_messages_outbound_queue_idx")
      .on(t.status, t.createdAt)
      .where(sql`direction = 'outbound' and status = 'queued'`),
  ],
);

// Cached Meta message templates per tenant + business-number connection.
// Synced on demand from the official Graph API; sending uses the cached
// approved template name/language and only passes approved body parameters.
export const whatsappTemplates = pgTable(
  "whatsapp_templates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    connectionId: uuid("connection_id")
      .references(() => channelConnections.id, { onDelete: "cascade" })
      .notNull(),
    externalId: varchar("external_id", { length: 200 }),
    name: varchar("name", { length: 512 }).notNull(),
    language: varchar("language", { length: 32 }).notNull(),
    category: varchar("category", { length: 60 }),
    status: varchar("status", { length: 40 }).default("pending").notNull(),
    parameterFormat: varchar("parameter_format", { length: 20 }),
    components: jsonb("components")
      .$type<Array<Record<string, unknown>>>()
      .default([])
      .notNull(),
    rejectedReason: text("rejected_reason"),
    qualityScore: jsonb("quality_score").$type<Record<string, unknown>>(),
    isActive: boolean("is_active").default(true).notNull(),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("whatsapp_templates_name_uq").on(
      t.tenantId,
      t.connectionId,
      t.name,
      t.language,
    ),
    index("whatsapp_templates_tenant_idx").on(
      t.tenantId,
      t.isActive,
      t.status,
      t.name,
    ),
  ],
);

// Durable inbound media download/storage jobs (processed by the whatsapp-media
// worker queue). Unique per connection + provider message id absorbs retries.
export const whatsappMediaJobs = pgTable(
  "whatsapp_media_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    connectionId: uuid("connection_id")
      .references(() => channelConnections.id, { onDelete: "cascade" })
      .notNull(),
    ticketId: uuid("ticket_id").references(() => tickets.id, {
      onDelete: "set null",
    }),
    messageId: uuid("message_id").references(() => messages.id, {
      onDelete: "set null",
    }),
    whatsappMessageId: uuid("whatsapp_message_id").references(
      () => whatsappMessages.id,
      { onDelete: "set null" },
    ),
    externalMessageId: varchar("external_message_id", { length: 512 }).notNull(),
    mediaId: varchar("media_id", { length: 512 }).notNull(),
    mediaType: varchar("media_type", { length: 30 }).notNull(),
    mimeType: varchar("mime_type", { length: 150 }),
    fileName: varchar("file_name", { length: 255 }),
    fileSize: integer("file_size"),
    caption: text("caption"),
    /** pending | processing | processed | failed */
    status: varchar("status", { length: 20 }).default("pending").notNull(),
    attempts: integer("attempts").default(0).notNull(),
    error: varchar("error", { length: 500 }),
    attachmentId: uuid("attachment_id").references(() => attachments.id, {
      onDelete: "set null",
    }),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("whatsapp_media_jobs_message_uq").on(
      t.connectionId,
      t.externalMessageId,
    ),
    index("whatsapp_media_jobs_queue_idx").on(t.status, t.createdAt),
    index("whatsapp_media_jobs_tenant_idx").on(t.tenantId, t.ticketId),
  ],
);

// Idempotent ledger of provider delivery status transitions. The unique key
// (connection, provider message id, status) absorbs duplicate webhooks/failures.
export const whatsappStatusUpdates = pgTable(
  "whatsapp_status_updates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    connectionId: uuid("connection_id")
      .references(() => channelConnections.id, { onDelete: "cascade" })
      .notNull(),
    webhookEventId: uuid("webhook_event_id").references(
      () => whatsappWebhookEvents.id,
      { onDelete: "set null" },
    ),
    messageExternalId: varchar("message_external_id", { length: 512 }).notNull(),
    status: varchar("status", { length: 20 }).notNull(),
    eventTimestamp: timestamp("event_timestamp", { withTimezone: true }),
    recipientId: varchar("recipient_id", { length: 50 }),
    errors: jsonb("errors"),
    raw: jsonb("raw").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("whatsapp_status_updates_uq").on(
      t.connectionId,
      t.messageExternalId,
      t.status,
    ),
    index("whatsapp_status_updates_tenant_idx").on(
      t.tenantId,
      t.messageExternalId,
      t.createdAt,
    ),
  ],
);
// Active WhatsApp conversation slot: exactly one non-resolved ticket per
// (tenant, business-number connection, customer wa_id). Durable unique key is
// what prevents duplicate tickets when Meta retries or workers race.
export const whatsappActiveConversations = pgTable(
  "whatsapp_active_conversations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    connectionId: uuid("connection_id")
      .references(() => channelConnections.id, { onDelete: "cascade" })
      .notNull(),
    waId: varchar("wa_id", { length: 50 }).notNull(),
    ticketId: uuid("ticket_id").references(() => tickets.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("whatsapp_active_conversations_key_uq").on(
      t.tenantId,
      t.connectionId,
      t.waId,
    ),
    uniqueIndex("whatsapp_active_conversations_ticket_uq")
      .on(t.ticketId)
      .where(sql`${t.ticketId} is not null`),
    index("whatsapp_active_conversations_ticket_idx").on(t.ticketId),
  ],
);

// Durable round-robin cursor per tenant + business-number connection.
export const whatsappRoutingCursors = pgTable(
  "whatsapp_routing_cursors",
  {
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    connectionId: uuid("connection_id")
      .references(() => channelConnections.id, { onDelete: "cascade" })
      .notNull(),
    lastAssignedUserId: uuid("last_assigned_user_id").references(
      () => users.id,
      { onDelete: "set null" },
    ),
    lastAssignedAt: timestamp("last_assigned_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.connectionId] })],
);

// Append-only log of WhatsApp assignment decisions (assigned / unassigned and
// the reason: after_hours, no_online_agent, manual_mode, ...).
export const whatsappRoutingDecisions = pgTable(
  "whatsapp_routing_decisions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    connectionId: uuid("connection_id")
      .references(() => channelConnections.id, { onDelete: "cascade" })
      .notNull(),
    ticketId: uuid("ticket_id").references(() => tickets.id, {
      onDelete: "set null",
    }),
    strategy: varchar("strategy", { length: 20 }).notNull(),
    outcome: varchar("outcome", { length: 20 }).notNull(),
    reason: varchar("reason", { length: 40 }).notNull(),
    assigneeId: uuid("assignee_id").references(() => users.id, {
      onDelete: "set null",
    }),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("whatsapp_routing_decisions_tenant_idx").on(
      t.tenantId,
      t.createdAt,
    ),
    index("whatsapp_routing_decisions_ticket_idx").on(
      t.ticketId,
      t.createdAt,
    ),
  ],
);

// WhatsApp marketing consent (Phase 5). One row per contact per business
// number. A whole-message STOP / UNSUBSCRIBE / OPT OUT inbound sets
// opted_out_at; business-initiated sends are blocked while it is set.
export const whatsappConsents = pgTable(
  "whatsapp_consents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    connectionId: uuid("connection_id")
      .references(() => channelConnections.id, { onDelete: "cascade" })
      .notNull(),
    waId: varchar("wa_id", { length: 50 }).notNull(),
    optedOutAt: timestamp("opted_out_at", { withTimezone: true }),
    optedOutMessageId: varchar("opted_out_message_id", { length: 512 }),
    restoredAt: timestamp("restored_at", { withTimezone: true }),
    restoredBy: uuid("restored_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("whatsapp_consents_uq").on(
      t.tenantId,
      t.connectionId,
      t.waId,
    ),
    index("whatsapp_consents_tenant_idx").on(t.tenantId, t.optedOutAt),
  ],
);

// Durable per-ticket staff presence: who is viewing / typing right now. Used
// to prevent two agents replying at once across restarts or multiple nodes.
export const ticketPresence = pgTable(
  "ticket_presence",
  {
    ticketId: uuid("ticket_id")
      .references(() => tickets.id, { onDelete: "cascade" })
      .notNull(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    userName: varchar("user_name", { length: 200 }).notNull(),
    replying: boolean("replying").default(false).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.ticketId, t.userId] }),
    index("ticket_presence_ticket_seen_idx").on(t.ticketId, t.lastSeenAt),
  ],
);

// --------------------------- Knowledge Base ------------------------------
export const kbArticles = pgTable(
  "kb_articles",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    title: varchar("title", { length: 300 }).notNull(),
    slug: varchar("slug", { length: 300 }).notNull(),
    body: text("body").notNull(),
    /** Legacy free-text category (kept for display compatibility). */
    category: varchar("category", { length: 200 }),
    /** structured category reference. */
    categoryId: uuid("category_id").references(() => kbCategories.id, {
      onDelete: "set null",
    }),
    published: boolean("published").default(false).notNull(),
    viewCount: integer("view_count").default(0).notNull(),
    authorId: uuid("author_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("kb_tenant_idx").on(t.tenantId),
    uniqueIndex("kb_tenant_slug_idx").on(t.tenantId, t.slug),
  ],
);

// --------------------------- Notifications -------------------------------
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    title: varchar("title", { length: 300 }).notNull(),
    body: text("body"),
    type: varchar("type", { length: 50 }).default("ticket").notNull(),
    read: boolean("read").default(false).notNull(),
    link: text("link"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("notifications_user_idx").on(t.userId)],
);

// --------------------------- AI copilot ----------------------------------
// One row per generation attempt. Prompts and generated text are deliberately
// not stored: only metadata, usage and the KB source ids used for grounding.
export const aiInteractions = pgTable(
  "ai_interactions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    /** ticket_reply | ticket_summary | chat_reply | kb_answer */
    kind: varchar("kind", { length: 30 }).notNull(),
    /** ticket | chat_conversation | kb */
    entityType: varchar("entity_type", { length: 30 }),
    entityId: uuid("entity_id"),
    provider: varchar("provider", { length: 30 }).default("mock").notNull(),
    model: varchar("model", { length: 80 }),
    status: varchar("status", { length: 20 }).default("succeeded").notNull(),
    error: varchar("error", { length: 300 }),
    latencyMs: integer("latency_ms"),
    promptTokens: integer("prompt_tokens"),
    completionTokens: integer("completion_tokens"),
    sourceCount: integer("source_count").default(0).notNull(),
    sourceIds: uuid("source_ids").array().default([]).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("ai_interactions_tenant_idx").on(t.tenantId, t.createdAt),
    index("ai_interactions_user_idx").on(t.tenantId, t.userId, t.createdAt),
  ],
);

// --------------------------- Audit Log -----------------------------------
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    actorId: uuid("actor_id"),
    actorName: varchar("actor_name", { length: 200 }),
    action: varchar("action", { length: 100 }).notNull(),
    entityType: varchar("entity_type", { length: 100 }).notNull(),
    entityId: uuid("entity_id"),
    details: jsonb("details")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    ipAddress: varchar("ip_address", { length: 50 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("audit_tenant_idx").on(t.tenantId)],
);

// --------------------------- Email outbox --------------------------------
// Every outbound email is recorded; with a placeholder Resend key it is logged
// as "stub" so the team can preview what would have been sent.
export const emailLog = pgTable(
  "email_log",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    to: varchar("to", { length: 320 }).notNull(),
    subject: varchar("subject", { length: 400 }).notNull(),
    body: text("body").notNull(),
    kind: varchar("kind", { length: 50 }).default("notification").notNull(),
    status: varchar("status", { length: 20 }).default("stub").notNull(),
    /** Delivery provider: graph | resend | stub. */
    provider: varchar("provider", { length: 30 }).default("resend").notNull(),
    error: text("error"),
    ticketId: uuid("ticket_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("email_log_tenant_idx").on(t.tenantId)],
);

// --------------------------- Outbound webhooks ----------------
// Soft-disabled (`status = disabled`), never hard-deleted, so the delivery
// ledger below stays auditable. `secret` is AES-256-GCM encrypted.
export const webhooks = pgTable(
  "webhooks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 150 }).notNull(),
    url: varchar("url", { length: 2000 }).notNull(),
    description: varchar("description", { length: 500 }),
    events: jsonb("events").$type<string[]>().default([]).notNull(),
    secret: text("secret").notNull(),
    status: varchar("status", { length: 20 }).default("active").notNull(),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("webhooks_tenant_idx").on(t.tenantId),
    index("webhooks_tenant_status_idx").on(t.tenantId, t.status),
  ],
);

export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    webhookId: uuid("webhook_id")
      .references(() => webhooks.id, { onDelete: "cascade" })
      .notNull(),
    eventId: uuid("event_id").notNull(),
    eventType: varchar("event_type", { length: 80 }).notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: varchar("status", { length: 20 }).default("pending").notNull(),
    attempts: integer("attempts").default(0).notNull(),
    maxAttempts: integer("max_attempts").default(6).notNull(),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    responseStatus: integer("response_status"),
    responseBody: text("response_body"),
    error: text("error"),
    durationMs: integer("duration_ms"),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("webhook_deliveries_tenant_idx").on(t.tenantId, t.createdAt),
    index("webhook_deliveries_webhook_idx").on(t.webhookId, t.createdAt),
    index("webhook_deliveries_due_idx").on(t.status, t.nextAttemptAt),
  ],
);

// --------------------------- Public REST API ------------------
// `secretHash` is a SHA-256 hash of the secret half (with the public key id as
// context); the full key is shown exactly once at creation. Keys are revoked
// (soft), never hard-deleted, so request history stays attributable.
export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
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
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("api_keys_tenant_idx").on(t.tenantId, t.createdAt)],
);

export const apiIdempotencyKeys = pgTable(
  "api_idempotency_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    apiKeyId: uuid("api_key_id")
      .references(() => apiKeys.id, { onDelete: "cascade" })
      .notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 255 }).notNull(),
    requestHash: varchar("request_hash", { length: 64 }).notNull(),
    status: varchar("status", { length: 20 }).default("processing").notNull(),
    responseStatus: integer("response_status"),
    responseBody: text("response_body"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex("api_idempotency_keys_unique_idx").on(
      t.apiKeyId,
      t.idempotencyKey,
    ),
    index("api_idempotency_keys_expires_idx").on(t.expiresAt),
  ],
);

export const apiRateLimitWindows = pgTable(
  "api_rate_limit_windows",
  {
    apiKeyId: uuid("api_key_id")
      .references(() => apiKeys.id, { onDelete: "cascade" })
      .notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").default(0).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.apiKeyId, t.windowStart] }),
    index("api_rate_limit_windows_window_idx").on(t.windowStart),
  ],
);

export const dataTransferJobs = pgTable(
  "data_transfer_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    kind: varchar("kind", { length: 20 }).notNull(),
    entity: varchar("entity", { length: 40 }).notNull(),
    format: varchar("format", { length: 10 }).default("csv").notNull(),
    filename: varchar("filename", { length: 255 }),
    status: varchar("status", { length: 20 }).default("completed").notNull(),
    totalRows: integer("total_rows").default(0).notNull(),
    createdRows: integer("created_rows").default(0).notNull(),
    updatedRows: integer("updated_rows").default(0).notNull(),
    skippedRows: integer("skipped_rows").default(0).notNull(),
    errors: jsonb("errors")
      .$type<Array<{ row?: number; message: string }>>()
      .default([])
      .notNull(),
    filters: jsonb("filters")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("data_transfer_jobs_tenant_idx").on(t.tenantId, t.createdAt),
    index("data_transfer_jobs_tenant_kind_idx").on(t.tenantId, t.kind),
  ],
);

export type DataTransferJob = typeof dataTransferJobs.$inferSelect;

// --------------------------- SCIM provisioning ---------------
// Bearer tokens for the SCIM 2.0 provisioning API. The secret half is stored
// only as a SHA-256 hash and shown once at creation; revocation is soft.
export const scimTokens = pgTable(
  "scim_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 150 }).notNull(),
    description: varchar("description", { length: 500 }),
    tokenId: varchar("token_id", { length: 40 }).notNull().unique(),
    prefix: varchar("prefix", { length: 60 }).notNull(),
    secretHash: varchar("secret_hash", { length: 128 }).notNull(),
    status: varchar("status", { length: 20 }).default("active").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("scim_tokens_tenant_idx").on(t.tenantId, t.createdAt)],
);

// ---------------------------------------------------------------------------
// Platform owner console, tenant licensing (see 0019)
// ---------------------------------------------------------------------------
export const platformOwners = pgTable("platform_owners", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: varchar("email", { length: 320 }).notNull().unique(),
  name: varchar("name", { length: 200 }).notNull(),
  passwordHash: text("password_hash").notNull(),
  /** Soft-disable replaces delete; inactive owners cannot sign in to /owner. */
  isActive: boolean("is_active").default(true).notNull(),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const tenantLicenses = pgTable(
  "tenant_licenses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull()
      .unique(),
    /** Plan key from the catalogue (free | starter | pro | enterprise). */
    plan: varchar("plan", { length: 30 }).default("free").notNull(),
    /** active | trialing | suspended | cancelled. Expiry is derived from expires_at. */
    status: varchar("status", { length: 20 }).default("active").notNull(),
    /** Seat override; null = the plan's default seat count. */
    seats: integer("seats"),
    licenseKey: varchar("license_key", { length: 64 }).notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    notes: varchar("notes", { length: 500 }),
    createdBy: uuid("created_by").references(() => platformOwners.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("tenant_licenses_status_idx").on(t.status, t.plan)],
);

export const platformAuditLogs = pgTable(
  "platform_audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    actorOwnerId: uuid("actor_owner_id").references(() => platformOwners.id, {
      onDelete: "set null",
    }),
    actorName: varchar("actor_name", { length: 200 }),
    action: varchar("action", { length: 100 }).notNull(),
    entityType: varchar("entity_type", { length: 100 }).notNull(),
    entityId: uuid("entity_id"),
    details: jsonb("details")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("platform_audit_created_idx").on(t.createdAt)],
);

// ---------------------------------------------------------------------------
// Deployment-level OAuth provider apps (see 0038)
// ---------------------------------------------------------------------------
export const platformProviderApps = pgTable("platform_provider_apps", {
  id: uuid("id").defaultRandom().primaryKey(),
  /** meta (Facebook + Instagram) | x */
  provider: varchar("provider", { length: 20 }).notNull().unique(),
  clientId: varchar("client_id", { length: 500 }).notNull(),
  /** AES-256-GCM encrypted with APP_ENCRYPTION_KEY; never returned by the API. */
  clientSecret: text("client_secret").notNull(),
  /** Meta webhook verification token, encrypted when present. */
  verifyToken: text("verify_token"),
  /** Optional Facebook Login for Business configuration id (Meta only). */
  loginConfigId: varchar("login_config_id", { length: 500 }),
  updatedBy: uuid("updated_by").references(() => platformOwners.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

// ---------------------------------------------------------------------------
// Self-serve billing & subscriptions (see 0020)
// ---------------------------------------------------------------------------
export const billingCustomers = pgTable("billing_customers", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id")
    .references(() => tenants.id, { onDelete: "cascade" })
    .notNull()
    .unique(),
  name: varchar("name", { length: 200 }),
  email: varchar("email", { length: 320 }),
  provider: varchar("provider", { length: 30 }).default("mock").notNull(),
  providerRef: varchar("provider_ref", { length: 120 }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const billingPaymentMethods = pgTable(
  "billing_payment_methods",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    brand: varchar("brand", { length: 30 }).notNull(),
    last4: varchar("last4", { length: 4 }).notNull(),
    expMonth: integer("exp_month").notNull(),
    expYear: integer("exp_year").notNull(),
    cardholder: varchar("cardholder", { length: 200 }),
    provider: varchar("provider", { length: 30 }).default("mock").notNull(),
    providerRef: varchar("provider_ref", { length: 120 }).notNull(),
    isDefault: boolean("is_default").default(false).notNull(),
    /** Soft-disable replaces hard deletes (kept for invoice/payment history). */
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("billing_payment_methods_tenant_idx").on(t.tenantId, t.isActive),
  ],
);

export const billingSubscriptions = pgTable(
  "billing_subscriptions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull()
      .unique(),
    plan: varchar("plan", { length: 30 }).notNull(),
    billingCycle: varchar("billing_cycle", { length: 20 })
      .default("monthly")
      .notNull(),
    /** active | past_due | cancelled */
    status: varchar("status", { length: 20 }).default("active").notNull(),
    /** Price charged per billing cycle (NGN, locked at checkout/change). */
    priceNgn: integer("price_ngn").default(0).notNull(),
    currentPeriodStart: timestamp("current_period_start", {
      withTimezone: true,
    }).notNull(),
    currentPeriodEnd: timestamp("current_period_end", {
      withTimezone: true,
    }).notNull(),
    /** Scheduled downgrade / cycle change applied at the next renewal. */
    pendingPlan: varchar("pending_plan", { length: 30 }),
    pendingBillingCycle: varchar("pending_billing_cycle", { length: 20 }),
    cancelAtPeriodEnd: boolean("cancel_at_period_end").default(false).notNull(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    /** Dunning state machine: attempts counts failed retries after the initial failure. */
    dunningAttempts: integer("dunning_attempts").default(0).notNull(),
    dunningStartedAt: timestamp("dunning_started_at", { withTimezone: true }),
    dunningNextAttemptAt: timestamp("dunning_next_attempt_at", {
      withTimezone: true,
    }),
    graceEndsAt: timestamp("grace_ends_at", { withTimezone: true }),
    lastPaymentAt: timestamp("last_payment_at", { withTimezone: true }),
    lastInvoiceId: uuid("last_invoice_id"),
    provider: varchar("provider", { length: 30 }).default("mock").notNull(),
    providerRef: varchar("provider_ref", { length: 120 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("billing_subscriptions_status_idx").on(t.status, t.currentPeriodEnd),
    index("billing_subscriptions_dunning_idx").on(t.dunningNextAttemptAt),
  ],
);

export const billingInvoices = pgTable(
  "billing_invoices",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    subscriptionId: uuid("subscription_id").references(
      () => billingSubscriptions.id,
      { onDelete: "set null" },
    ),
    number: varchar("number", { length: 40 }).notNull().unique(),
    /** open | paid | void | uncollectible */
    status: varchar("status", { length: 20 }).default("open").notNull(),
    /** subscription | renewal | proration */
    kind: varchar("kind", { length: 20 }).default("subscription").notNull(),
    currency: varchar("currency", { length: 3 }).default("NGN").notNull(),
    subtotal: integer("subtotal").default(0).notNull(),
    total: integer("total").default(0).notNull(),
    amountPaid: integer("amount_paid").default(0).notNull(),
    periodStart: timestamp("period_start", { withTimezone: true }),
    periodEnd: timestamp("period_end", { withTimezone: true }),
    dueAt: timestamp("due_at", { withTimezone: true }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    description: varchar("description", { length: 300 }),
    provider: varchar("provider", { length: 30 }).default("mock").notNull(),
    providerRef: varchar("provider_ref", { length: 120 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("billing_invoices_tenant_idx").on(t.tenantId, t.createdAt),
    index("billing_invoices_status_idx").on(t.status),
  ],
);

export const billingInvoiceItems = pgTable(
  "billing_invoice_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    invoiceId: uuid("invoice_id")
      .references(() => billingInvoices.id, { onDelete: "cascade" })
      .notNull(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    description: varchar("description", { length: 300 }).notNull(),
    quantity: integer("quantity").default(1).notNull(),
    unitAmount: integer("unit_amount").default(0).notNull(),
    /** Signed amount in NGN - negative for proration credits. */
    amount: integer("amount").default(0).notNull(),
    /** plan | proration_credit | proration_charge */
    kind: varchar("kind", { length: 30 }).default("plan").notNull(),
    periodStart: timestamp("period_start", { withTimezone: true }),
    periodEnd: timestamp("period_end", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("billing_invoice_items_invoice_idx").on(t.invoiceId)],
);

export const billingPayments = pgTable(
  "billing_payments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    invoiceId: uuid("invoice_id").references(() => billingInvoices.id, {
      onDelete: "set null",
    }),
    subscriptionId: uuid("subscription_id").references(
      () => billingSubscriptions.id,
      { onDelete: "set null" },
    ),
    amount: integer("amount").notNull(),
    /** succeeded | failed | pending */
    status: varchar("status", { length: 20 }).notNull(),
    provider: varchar("provider", { length: 30 }).default("mock").notNull(),
    providerRef: varchar("provider_ref", { length: 120 }),
    failureReason: varchar("failure_reason", { length: 300 }),
    attempt: integer("attempt").default(1).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("billing_payments_tenant_idx").on(t.tenantId, t.createdAt)],
);

export const billingCheckoutSessions = pgTable(
  "billing_checkout_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    plan: varchar("plan", { length: 30 }).notNull(),
    billingCycle: varchar("billing_cycle", { length: 20 })
      .default("monthly")
      .notNull(),
    amount: integer("amount").notNull(),
    /** pending | completed | expired | failed | cancelled */
    status: varchar("status", { length: 20 }).default("pending").notNull(),
    provider: varchar("provider", { length: 30 }).default("mock").notNull(),
    providerRef: varchar("provider_ref", { length: 120 }),
    /** Tokenised card captured for this session (never the PAN/CVC). */
    providerPaymentRef: varchar("provider_payment_ref", { length: 120 }),
    cardBrand: varchar("card_brand", { length: 30 }),
    cardLast4: varchar("card_last4", { length: 4 }),
    cardExpMonth: integer("card_exp_month"),
    cardExpYear: integer("card_exp_year"),
    cardholder: varchar("cardholder", { length: 200 }),
    subscriptionId: uuid("subscription_id").references(
      () => billingSubscriptions.id,
      { onDelete: "set null" },
    ),
    invoiceId: uuid("invoice_id").references(() => billingInvoices.id, {
      onDelete: "set null",
    }),
    lastError: varchar("last_error", { length: 300 }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("billing_checkout_tenant_idx").on(t.tenantId, t.createdAt)],
);

export const billingEvents = pgTable("billing_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").references(() => tenants.id, {
    onDelete: "set null",
  }),
  provider: varchar("provider", { length: 30 }).default("mock").notNull(),
  providerEventId: varchar("provider_event_id", { length: 160 })
    .notNull()
    .unique(),
  type: varchar("type", { length: 80 }).notNull(),
  payload: jsonb("payload")
    .$type<Record<string, unknown>>()
    .default({})
    .notNull(),
  result: varchar("result", { length: 120 }),
  processedAt: timestamp("processed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

// ---------------------------------------------------------------------------
// Professional helpdesk uplift: ticket tasks, time tracking and custom modules
// (Workspace Studio / industry packs). Additive tables only.
// ---------------------------------------------------------------------------

export const ticketTasks = pgTable(
  "ticket_tasks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    ticketId: uuid("ticket_id")
      .references(() => tickets.id, { onDelete: "cascade" })
      .notNull(),
    title: varchar("title", { length: 300 }).notNull(),
    notes: text("notes"),
    assigneeId: uuid("assignee_id").references(() => users.id, {
      onDelete: "set null",
    }),
    dueAt: timestamp("due_at", { withTimezone: true }),
    done: boolean("done").default(false).notNull(),
    doneAt: timestamp("done_at", { withTimezone: true }),
    doneBy: uuid("done_by").references(() => users.id, {
      onDelete: "set null",
    }),
    position: integer("position").default(0).notNull(),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("ticket_tasks_ticket_idx").on(t.ticketId),
    index("ticket_tasks_tenant_idx").on(t.tenantId),
  ],
);

export type TaskChecklistItem = {
  id: string;
  text: string;
  done: boolean;
};

/** Workspace-wide tasks (Tasks module): linkable to tickets/customers/companies. */
export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    title: varchar("title", { length: 300 }).notNull(),
    description: text("description"),
    status: varchar("status", { length: 20 }).default("open").notNull(),
    priority: varchar("priority", { length: 20 }).default("medium").notNull(),
    caseType: varchar("case_type", { length: 30 }).default("general").notNull(),
    ticketId: uuid("ticket_id").references(() => tickets.id, {
      onDelete: "set null",
    }),
    customerId: uuid("customer_id").references(() => customers.id, {
      onDelete: "set null",
    }),
    companyId: uuid("company_id").references(() => companies.id, {
      onDelete: "set null",
    }),
    assigneeId: uuid("assignee_id").references(() => users.id, {
      onDelete: "set null",
    }),
    departmentId: uuid("department_id").references(() => departments.id, {
      onDelete: "set null",
    }),
    groupId: uuid("group_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    checklist: jsonb("checklist")
      .$type<TaskChecklistItem[]>()
      .default([])
      .notNull(),
    dueAt: timestamp("due_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    completedBy: uuid("completed_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    updatedBy: uuid("updated_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("tasks_tenant_idx").on(t.tenantId),
    index("tasks_status_idx").on(t.tenantId, t.status),
    index("tasks_assignee_idx").on(t.tenantId, t.assigneeId),
    index("tasks_department_idx").on(t.tenantId, t.departmentId),
    index("tasks_due_idx").on(t.tenantId, t.dueAt),
    index("tasks_ticket_idx").on(t.ticketId),
    index("tasks_customer_idx").on(t.customerId),
    index("tasks_company_idx").on(t.companyId),
  ],
);

export const taskComments = pgTable(
  "task_comments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    taskId: uuid("task_id")
      .references(() => tasks.id, { onDelete: "cascade" })
      .notNull(),
    authorId: uuid("author_id").references(() => users.id, {
      onDelete: "set null",
    }),
    authorName: varchar("author_name", { length: 200 }),
    body: text("body").notNull(),
    isSystem: boolean("is_system").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("task_comments_task_idx").on(t.taskId, t.createdAt),
    index("task_comments_tenant_idx").on(t.tenantId),
  ],
);

export type Task = typeof tasks.$inferSelect;
export type TaskComment = typeof taskComments.$inferSelect;

export const ticketTimeEntries = pgTable(
  "ticket_time_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    ticketId: uuid("ticket_id")
      .references(() => tickets.id, { onDelete: "cascade" })
      .notNull(),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    startedAt: timestamp("started_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    /** null while a live timer is running. */
    endedAt: timestamp("ended_at", { withTimezone: true }),
    /** Whole minutes; 0 while a timer is running. */
    minutes: integer("minutes").default(0).notNull(),
    billable: boolean("billable").default(true).notNull(),
    note: varchar("note", { length: 500 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("ticket_time_ticket_idx").on(t.ticketId),
    index("ticket_time_tenant_idx").on(t.tenantId),
    index("ticket_time_user_idx").on(t.tenantId, t.userId),
  ],
);

export type ModuleFieldType =
  "text" | "textarea" | "number" | "date" | "select" | "checkbox";

export type ModuleFieldDef = {
  key: string;
  label: string;
  type: ModuleFieldType;
  options?: string[];
  required?: boolean;
  helpText?: string;
};

export const customModules = pgTable(
  "custom_modules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 100 }).notNull(),
    slug: varchar("slug", { length: 100 }).notNull(),
    description: varchar("description", { length: 500 }),
    icon: varchar("icon", { length: 40 }).default("database").notNull(),
    fields: jsonb("fields").$type<ModuleFieldDef[]>().default([]).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    position: integer("position").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("custom_modules_tenant_idx").on(t.tenantId),
    uniqueIndex("custom_modules_tenant_slug_idx").on(t.tenantId, t.slug),
  ],
);

export const customModuleRecords = pgTable(
  "custom_module_records",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    moduleId: uuid("module_id")
      .references(() => customModules.id, { onDelete: "cascade" })
      .notNull(),
    title: varchar("title", { length: 300 }).notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().default({}).notNull(),
    customerId: uuid("customer_id").references(() => customers.id, {
      onDelete: "set null",
    }),
    ticketId: uuid("ticket_id").references(() => tickets.id, {
      onDelete: "set null",
    }),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("custom_module_records_tenant_idx").on(t.tenantId),
    index("custom_module_records_module_idx").on(t.moduleId, t.updatedAt),
  ],
);

// ---------------------------------------------------------------------------
// Professional helpdesk roadmap: custom ticket statuses, guided chat flows
// and public web forms. Additive tables only.
// ---------------------------------------------------------------------------
export type TicketStatusStage = "open" | "pending" | "resolved" | "closed";

export const ticketStatuses = pgTable(
  "ticket_statuses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    key: varchar("key", { length: 60 }).notNull(),
    label: varchar("label", { length: 80 }).notNull(),
    description: varchar("description", { length: 300 }),
    stage: varchar("stage", { length: 20 })
      .$type<TicketStatusStage>()
      .default("open")
      .notNull(),
    color: varchar("color", { length: 20 }).default("#4C1D95").notNull(),
    position: integer("position").default(0).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    isDefault: boolean("is_default").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("ticket_statuses_tenant_idx").on(t.tenantId),
    uniqueIndex("ticket_statuses_tenant_key_idx").on(t.tenantId, t.key),
  ],
);

export type ChatFlowNodeOption = {
  label: string;
  next?: string | null;
  /** Optional action performed when the visitor picks this option. */
  action?: "handoff" | "end" | "message";
  reply?: string;
};

export type ChatFlowNode = {
  id: string;
  message: string;
  options?: ChatFlowNodeOption[];
  /** Headline shown in the widget card. */
  title?: string;
  /** Terminal nodes show a closing message and optionally hand off to an agent. */
  terminal?: boolean;
  handoff?: boolean;
};

export const chatFlows = pgTable(
  "chat_flows",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 150 }).notNull(),
    description: varchar("description", { length: 500 }),
    welcomeMessage: varchar("welcome_message", { length: 500 }),
    nodes: jsonb("nodes").$type<ChatFlowNode[]>().default([]).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    position: integer("position").default(0).notNull(),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("chat_flows_tenant_idx").on(t.tenantId, t.isActive, t.position),
  ],
);

export type WebFormField = {
  key: string;
  label: string;
  type: "text" | "email" | "tel" | "textarea" | "select" | "checkbox";
  required?: boolean;
  placeholder?: string;
  options?: string[];
  helpText?: string;
};

export type WebFormSettings = {
  title?: string;
  description?: string;
  submitLabel?: string;
  successMessage?: string;
  defaultPriority?: "low" | "medium" | "high" | "urgent";
  defaultType?: string;
  defaultDepartmentId?: string | null;
  tags?: string[];
  redirectUrl?: string | null;
};

export const webForms = pgTable(
  "web_forms",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 150 }).notNull(),
    slug: varchar("slug", { length: 120 }).notNull(),
    description: varchar("description", { length: 500 }),
    fields: jsonb("fields").$type<WebFormField[]>().default([]).notNull(),
    settings: jsonb("settings").$type<WebFormSettings>().default({}).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    submissionCount: integer("submission_count").default(0).notNull(),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("web_forms_tenant_idx").on(t.tenantId),
    uniqueIndex("web_forms_tenant_slug_idx").on(t.tenantId, t.slug),
  ],
);

export type PlatformOwner = typeof platformOwners.$inferSelect;
export type Company = typeof companies.$inferSelect;
export type TicketStatusDef = typeof ticketStatuses.$inferSelect;
export type ChatFlow = typeof chatFlows.$inferSelect;
export type WebForm = typeof webForms.$inferSelect;
export type TicketTask = typeof ticketTasks.$inferSelect;
export type TicketTimeEntry = typeof ticketTimeEntries.$inferSelect;
export type CustomModule = typeof customModules.$inferSelect;
export type CustomModuleRecord = typeof customModuleRecords.$inferSelect;
export type TenantLicense = typeof tenantLicenses.$inferSelect;
export type PlatformAuditLog = typeof platformAuditLogs.$inferSelect;
export type BillingSubscription = typeof billingSubscriptions.$inferSelect;
export type BillingInvoice = typeof billingInvoices.$inferSelect;
export type BillingInvoiceItem = typeof billingInvoiceItems.$inferSelect;
export type BillingPayment = typeof billingPayments.$inferSelect;
export type BillingPaymentMethod = typeof billingPaymentMethods.$inferSelect;
export type BillingCheckoutSession =
  typeof billingCheckoutSessions.$inferSelect;

export type ScimToken = typeof scimTokens.$inferSelect;

export type WhatsAppConsent = typeof whatsappConsents.$inferSelect;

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
export type SipTrunk = typeof sipTrunks.$inferSelect;
export type CallEvent = typeof callEvents.$inferSelect;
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
