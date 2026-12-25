/**
 * Tier 2 live chat routing service.
 *
 * Per-tenant rules match a visitor's first message / page URL to a department
 * and assign the conversation to an online agent. Selection strategies
 * (round-robin / least-loaded) run over live availability and cursors, every
 * decision is recorded and audited, and rules are soft-disabled only.
 *
 * The engine is a no-op when the `chatRouting` feature flag is off, so a kill
 * switch can disable auto-assignment without touching stored rules.
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  chatConversations,
  chatMessages,
  chatRoutingCursors,
  chatRoutingDecisions,
  chatRoutingRules,
  chatVisitors,
  departments,
  teamMembers,
  teams,
  tenants,
  users,
  type ChatVisitor,
  type User,
} from "@/lib/db/schema";
import { isFeatureEnabled } from "@/lib/features";
import { writeAudit } from "@/lib/audit";
import { notifyUsers } from "./events";
import {
  describeRoutingRule,
  selectRoutingAgent,
  selectRoutingRule,
  validateRoutingRule,
  type RoutingCandidate,
  type RoutingRule,
  type VisitorRoutingSignal,
} from "@/lib/chat-routing-engine";
import { ServiceError } from "./errors";
import type { Actor } from "@/lib/authz/policy";
import { hasPermission, hasTenantScope } from "@/lib/authz/policy";
import { isAvailabilityOnline } from "@/lib/chat-engagement";

type RuleRow = typeof chatRoutingRules.$inferSelect;

export type RoutingRuleView = {
  id: string;
  name: string;
  description: string | null;
  matchMode: string;
  keywords: string[];
  urlPattern: string | null;
  departmentId: string | null;
  groupId: string | null;
  strategy: string;
  status: string;
  priority: number;
  createdAt: string;
  updatedAt: string;
};

export type RoutingDecisionView = {
  id: string;
  conversationId: string | null;
  ruleId: string | null;
  ruleName: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  reason: string;
  createdAt: string;
};

function toRule(r: RuleRow): RoutingRule {
  return {
    id: r.id,
    name: r.name,
    status: r.status,
    matchMode: r.matchMode,
    keywords: r.keywords ?? [],
    urlPattern: r.urlPattern ?? null,
    departmentId: r.departmentId ?? null,
    groupId: r.groupId ?? null,
    strategy: r.strategy,
    priority: r.priority,
  };
}

function serializeRule(row: RuleRow): RoutingRuleView {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? null,
    matchMode: row.matchMode,
    keywords: row.keywords ?? [],
    urlPattern: row.urlPattern ?? null,
    departmentId: row.departmentId ?? null,
    groupId: row.groupId ?? null,
    strategy: row.strategy,
    status: row.status,
    priority: row.priority,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

async function requireEnabled(tenantId: string): Promise<void> {
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) throw new ServiceError(404, "Workspace not found");
  if (!isFeatureEnabled("chatRouting", tenant.settings)) {
    throw new ServiceError(
      403,
      "Chat routing is not enabled for this workspace",
    );
  }
}

function requireManage(actor: Actor) {
  if (
    !hasPermission(actor, "chat.manage") ||
    !hasTenantScope(actor, "chat.manage")
  ) {
    throw new ServiceError(
      403,
      "Missing tenant-scoped permission: chat.manage",
    );
  }
}

async function findRule(tenantId: string, id: string): Promise<RuleRow> {
  const [row] = await db
    .select()
    .from(chatRoutingRules)
    .where(
      and(eq(chatRoutingRules.id, id), eq(chatRoutingRules.tenantId, tenantId)),
    )
    .limit(1);
  if (!row) throw new ServiceError(404, "Routing rule not found");
  return row;
}

async function validateScope(
  tenantId: string,
  input: { departmentId?: string | null; groupId?: string | null },
) {
  if (input.groupId && !input.departmentId) {
    throw new ServiceError(400, "Choose the group's department as well");
  }
  if (input.groupId) {
    const [g] = await db
      .select({
        id: teams.id,
        departmentId: teams.departmentId,
        isActive: teams.isActive,
      })
      .from(teams)
      .where(and(eq(teams.id, input.groupId), eq(teams.tenantId, tenantId)))
      .limit(1);
    if (!g || !g.isActive) throw new ServiceError(400, "Group not found");
    if (g.departmentId !== input.departmentId)
      throw new ServiceError(400, "Group does not belong to that department");
  }
  if (input.departmentId) {
    const [d] = await db
      .select({ id: departments.id, isActive: departments.isActive })
      .from(departments)
      .where(
        and(
          eq(departments.id, input.departmentId),
          eq(departments.tenantId, tenantId),
        ),
      )
      .limit(1);
    if (!d || !d.isActive) throw new ServiceError(400, "Department not found");
  }
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

export async function listRoutingRules(
  tenantId: string,
): Promise<RoutingRuleView[]> {
  const rows = await db
    .select()
    .from(chatRoutingRules)
    .where(eq(chatRoutingRules.tenantId, tenantId))
    .orderBy(chatRoutingRules.priority, chatRoutingRules.createdAt);
  return rows.map(serializeRule);
}

export async function createRoutingRule(
  actor: Actor,
  body: unknown,
): Promise<RoutingRuleView> {
  requireManage(actor);
  await requireEnabled(actor.tenantId);
  const result = validateRoutingRule(body);
  if (!result.ok) throw new ServiceError(400, result.error);
  const v = result.value;
  if (!(v.keywords ?? []).length && !v.urlPattern) {
    throw new ServiceError(
      400,
      "A rule needs at least one keyword or a URL pattern",
    );
  }
  await validateScope(actor.tenantId, {
    departmentId: v.departmentId,
    groupId: v.groupId,
  });

  const [row] = await db
    .insert(chatRoutingRules)
    .values({
      tenantId: actor.tenantId,
      name: v.name!,
      description: v.description ?? null,
      matchMode: v.matchMode ?? "any_match",
      keywords: v.keywords ?? [],
      urlPattern: v.urlPattern ?? null,
      departmentId: v.departmentId ?? null,
      groupId: v.groupId ?? null,
      strategy: v.strategy ?? "round_robin",
      status: v.status ?? "active",
      priority: v.priority ?? 100,
      createdBy: actor.userId,
    })
    .returning();

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "chat.routing_rule.created",
    entityType: "chat_routing_rule",
    entityId: row.id,
    details: {
      name: row.name,
      strategy: row.strategy,
      departmentId: row.departmentId,
    },
  });
  return serializeRule(row);
}

export async function updateRoutingRule(
  actor: Actor,
  id: string,
  body: unknown,
): Promise<RoutingRuleView> {
  requireManage(actor);
  await requireEnabled(actor.tenantId);
  const existing = await findRule(actor.tenantId, id);
  const result = validateRoutingRule(body, true);
  if (!result.ok) throw new ServiceError(400, result.error);
  const v = result.value;

  await validateScope(actor.tenantId, {
    departmentId:
      v.departmentId !== undefined ? v.departmentId : existing.departmentId,
    groupId: v.groupId !== undefined ? v.groupId : existing.groupId,
  });

  const patch: Partial<typeof chatRoutingRules.$inferInsert> = {
    updatedAt: new Date(),
  };
  const changed: string[] = [];
  const columns = [
    "name",
    "description",
    "matchMode",
    "keywords",
    "urlPattern",
    "departmentId",
    "groupId",
    "strategy",
    "status",
    "priority",
  ] as const;
  for (const key of columns) {
    if (v[key] === undefined) continue;
    const value = v[key];
    const current = (existing as unknown as Record<string, unknown>)[key];
    if (JSON.stringify(value) !== JSON.stringify(current ?? null)) {
      (patch as unknown as Record<string, unknown>)[key] = value;
      changed.push(key);
    }
  }
  if (!changed.length) return serializeRule(existing);

  const [row] = await db
    .update(chatRoutingRules)
    .set(patch)
    .where(
      and(
        eq(chatRoutingRules.id, id),
        eq(chatRoutingRules.tenantId, actor.tenantId),
      ),
    )
    .returning();
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "chat.routing_rule.updated",
    entityType: "chat_routing_rule",
    entityId: id,
    details: { fields: changed },
  });
  return serializeRule(row);
}

/** Soft-disable only; rules and their cursors are retained for history. */
export async function disableRoutingRule(
  actor: Actor,
  id: string,
): Promise<RoutingRuleView> {
  requireManage(actor);
  const existing = await findRule(actor.tenantId, id);
  if (existing.status === "disabled") return serializeRule(existing);
  const [row] = await db
    .update(chatRoutingRules)
    .set({ status: "disabled", updatedAt: new Date() })
    .where(eq(chatRoutingRules.id, id))
    .returning();
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "chat.routing_rule.disabled",
    entityType: "chat_routing_rule",
    entityId: id,
    details: { name: existing.name },
  });
  return serializeRule(row);
}

// ---------------------------------------------------------------------------
// Runtime auto-assignment
// ---------------------------------------------------------------------------

/** Collect the visitor's first message and current page URL as routing signals. */
export async function collectRoutingSignal(
  tenantId: string,
  conversationId: string,
): Promise<VisitorRoutingSignal> {
  const [conv] = await db
    .select({ visitorId: chatConversations.visitorId })
    .from(chatConversations)
    .where(
      and(
        eq(chatConversations.id, conversationId),
        eq(chatConversations.tenantId, tenantId),
      ),
    )
    .limit(1);
  if (!conv) return {};

  const [firstMessage] = await db
    .select({ body: chatMessages.body })
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.tenantId, tenantId),
        eq(chatMessages.conversationId, conversationId),
      ),
    )
    .orderBy(asc(chatMessages.createdAt))
    .limit(1);
  const [visitor] = await db
    .select({ metadata: chatVisitors.metadata })
    .from(chatVisitors)
    .where(eq(chatVisitors.id, conv.visitorId))
    .limit(1);
  const context = ((
    visitor?.metadata as { context?: Record<string, unknown> } | null
  )?.context ?? {}) as Record<string, unknown>;

  return {
    message: firstMessage?.body ?? null,
    pageUrl: typeof context.currentUrl === "string" ? context.currentUrl : null,
  };
}

type AssignmentResult = {
  assignedTo: string | null;
  ruleId: string | null;
  reason: string;
  departmentId: string | null;
};

const AUTO_CURSOR_KEY = "__desknaija_chat_auto_assign_cursor__";

function autoAssignmentCursors(): Map<string, string> {
  const g = globalThis as unknown as Record<
    string,
    Map<string, string> | undefined
  >;
  if (!g[AUTO_CURSOR_KEY]) g[AUTO_CURSOR_KEY] = new Map();
  return g[AUTO_CURSOR_KEY]!;
}

export type RoutingSettings = {
  /**
   * When on, conversations no rule matches are round-robin'd to an online
   * agent. Off (the default) they stay in the shared unassigned queue and the
   * decision is logged as "No rule matched the visitor".
   */
  autoAssignUnmatched: boolean;
};

function routingSettingsFrom(raw: unknown): RoutingSettings {
  const value = (
    raw as { chatRouting?: { autoAssignUnmatched?: unknown } } | null
  )?.chatRouting;
  return { autoAssignUnmatched: value?.autoAssignUnmatched === true };
}

/** Routing workspace settings (tenant-scoped). */
export async function getRoutingSettings(
  tenantId: string,
): Promise<RoutingSettings> {
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  return routingSettingsFrom(tenant?.settings);
}

/** Update routing workspace settings; requires tenant-scoped chat.manage. */
export async function updateRoutingSettings(
  actor: Actor,
  input: { autoAssignUnmatched?: boolean },
): Promise<RoutingSettings> {
  requireManage(actor);
  if (typeof input.autoAssignUnmatched !== "boolean") {
    throw new ServiceError(400, "autoAssignUnmatched must be a boolean");
  }
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, actor.tenantId))
    .limit(1);
  if (!tenant) throw new ServiceError(404, "Workspace not found");
  const current = routingSettingsFrom(tenant.settings);
  const next: RoutingSettings = {
    autoAssignUnmatched: input.autoAssignUnmatched,
  };
  const settings = {
    ...((tenant.settings as Record<string, unknown>) ?? {}),
    chatRouting: next,
  };
  await db
    .update(tenants)
    .set({ settings, updatedAt: new Date() })
    .where(eq(tenants.id, actor.tenantId));
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "chat.routing_settings_updated",
    entityType: "tenant",
    entityId: actor.tenantId,
    details: { from: current, to: next },
  });
  return next;
}

/**
 * Default round-robin when no routing rule applies. Only runs when the
 * workspace opts in via `chatRouting.autoAssignUnmatched`; otherwise the
 * conversation stays unassigned and the reason is recorded for the audit
 * trail. Keeps unconfigured workspaces predictable.
 */
async function resolveDefaultChatAssignment(
  tenantId: string,
  conversationId: string,
  detail: string,
): Promise<AssignmentResult> {
  const settings = await getRoutingSettings(tenantId);
  if (!settings.autoAssignUnmatched) {
    await recordDecision({
      tenantId,
      conversationId,
      ruleId: null,
      assigneeId: null,
      reason: detail,
    });
    return {
      assignedTo: null,
      ruleId: null,
      reason: detail,
      departmentId: null,
    };
  }
  const rows = await db
    .select({ id: users.id, availability: users.availability })
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        eq(users.isActive, true),
        inArray(users.role, ["owner", "admin", "agent"]),
      ),
    )
    .orderBy(asc(users.createdAt), asc(users.id));
  const online = rows.filter((u) => isAvailabilityOnline(u.availability));
  if (!online.length) {
    await recordDecision({
      tenantId,
      conversationId,
      ruleId: null,
      assigneeId: null,
      reason: `${detail}; no online agent`,
    });
    return {
      assignedTo: null,
      ruleId: null,
      reason: "No online agent",
      departmentId: null,
    };
  }

  const cursors = autoAssignmentCursors();
  const previous = cursors.get(tenantId);
  const previousIndex = previous
    ? online.findIndex((u) => u.id === previous)
    : -1;
  const chosen = online[(previousIndex + 1) % online.length];
  cursors.set(tenantId, chosen.id);

  const reason = `${detail}; automatic round-robin`;
  await recordDecision({
    tenantId,
    conversationId,
    ruleId: null,
    assigneeId: chosen.id,
    reason,
  });
  return { assignedTo: chosen.id, ruleId: null, reason, departmentId: null };
}

/**
 * Pick an online agent for a conversation and record the decision.
 * Read-only with respect to the conversation: the caller applies `assigneeId`
 * (and department hint) through the normal chat service so notifications and
 * events behave consistently.
 */
export async function resolveChatAssignment(
  tenantId: string,
  conversationId: string,
  signal?: VisitorRoutingSignal,
): Promise<AssignmentResult> {
  const reasonNoRule = (detail: string): AssignmentResult => ({
    assignedTo: null,
    ruleId: null,
    reason: detail,
    departmentId: null,
  });

  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant || !isFeatureEnabled("chatRouting", tenant.settings)) {
    return reasonNoRule("Routing disabled");
  }

  const rules = (
    await db
      .select()
      .from(chatRoutingRules)
      .where(
        and(
          eq(chatRoutingRules.tenantId, tenantId),
          eq(chatRoutingRules.status, "active"),
        ),
      )
      .orderBy(chatRoutingRules.priority, chatRoutingRules.createdAt)
  ).map(toRule);
  if (!rules.length) {
    return resolveDefaultChatAssignment(
      tenantId,
      conversationId,
      "No active routing rules",
    );
  }

  const routingSignal =
    signal ?? (await collectRoutingSignal(tenantId, conversationId));
  const rule = selectRoutingRule(rules, routingSignal);
  if (!rule) {
    return resolveDefaultChatAssignment(
      tenantId,
      conversationId,
      "No rule matched the visitor",
    );
  }

  // Online agents, optionally narrowed to the rule's group.
  const candidateRows: Array<{
    id: string;
    name: string;
    availability: string | null;
  }> = await db
    .select({
      id: users.id,
      name: users.name,
      availability: users.availability,
    })
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        eq(users.isActive, true),
        inArray(users.role, ["owner", "admin", "agent"]),
      ),
    );
  let candidates = candidateRows.filter((u) =>
    isAvailabilityOnline(u.availability),
  );

  if (rule.groupId) {
    const members = await db
      .select({ userId: teamMembers.userId })
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.teamId, rule.groupId),
          eq(teamMembers.isActive, true),
        ),
      );
    const ids = new Set(members.map((m) => m.userId));
    candidates = candidates.filter((u) => ids.has(u.id));
  }
  if (!candidates.length) {
    await recordDecision({
      tenantId,
      conversationId,
      ruleId: rule.id,
      assigneeId: null,
      reason: "No online agent",
    });
    return {
      assignedTo: null,
      ruleId: rule.id,
      reason: "No online agent",
      departmentId: rule.departmentId,
    };
  }

  // Round-robin cursors and live chat loads.
  const cursorRows = await db
    .select()
    .from(chatRoutingCursors)
    .where(
      and(
        eq(chatRoutingCursors.tenantId, tenantId),
        eq(chatRoutingCursors.ruleId, rule.id),
      ),
    );
  const cursorMap = new Map(
    cursorRows.map((c) => [c.userId, c.lastAssignedAt]),
  );

  let loads = new Map<string, number>();
  if (rule.strategy === "least_loaded") {
    const loadRows = await db
      .select({
        assigneeId: chatConversations.assigneeId,
        count: sql<number>`count(*)::int`,
      })
      .from(chatConversations)
      .where(
        and(
          eq(chatConversations.tenantId, tenantId),
          eq(chatConversations.status, "open"),
        ),
      )
      .groupBy(chatConversations.assigneeId);
    loads = new Map(loadRows.map((r) => [r.assigneeId ?? "", Number(r.count)]));
  }

  const pool: RoutingCandidate[] = candidates.map((u) => ({
    userId: u.id,
    name: u.name,
    lastAssignedAt: cursorMap.get(u.id) ?? null,
    load: loads.get(u.id) ?? 0,
  }));
  const chosen = selectRoutingAgent(rule, pool);
  if (!chosen) {
    await recordDecision({
      tenantId,
      conversationId,
      ruleId: rule.id,
      assigneeId: null,
      reason: "No agent selected",
    });
    return {
      assignedTo: null,
      ruleId: rule.id,
      reason: "No agent selected",
      departmentId: rule.departmentId,
    };
  }

  const reason = `Rule "${rule.name}" · ${describeRoutingRule(rule)} · ${rule.strategy}`;
  await db
    .insert(chatRoutingCursors)
    .values({
      ruleId: rule.id,
      userId: chosen.userId,
      tenantId,
      lastAssignedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [chatRoutingCursors.ruleId, chatRoutingCursors.userId],
      set: { lastAssignedAt: new Date() },
    });
  await recordDecision({
    tenantId,
    conversationId,
    ruleId: rule.id,
    assigneeId: chosen.userId,
    reason,
  });

  return {
    assignedTo: chosen.userId,
    ruleId: rule.id,
    reason,
    departmentId: rule.departmentId,
  };
}

async function recordDecision(params: {
  tenantId: string;
  conversationId: string;
  ruleId: string | null;
  assigneeId: string | null;
  reason: string;
}) {
  await db.insert(chatRoutingDecisions).values({
    tenantId: params.tenantId,
    conversationId: params.conversationId,
    ruleId: params.ruleId,
    assigneeId: params.assigneeId,
    reason: params.reason.slice(0, 300),
  });
}

/** Apply a routing decision: assign + notify through the normal chat service. */
export async function applyRoutingAssignment(params: {
  tenantId: string;
  conversationId: string;
  decision: AssignmentResult;
}) {
  if (!params.decision.assignedTo) return null;
  const { assignConversation } = await import("./chat");
  const conv = await assignConversation({
    tenantId: params.tenantId,
    conversationId: params.conversationId,
    assigneeId: params.decision.assignedTo,
    actorId: params.decision.assignedTo,
    actorName: "Chat routing",
  });
  return conv;
}

export async function listRoutingDecisions(
  tenantId: string,
  limit = 100,
): Promise<RoutingDecisionView[]> {
  const rows = await db
    .select({
      decision: chatRoutingDecisions,
      ruleName: chatRoutingRules.name,
      assigneeName: users.name,
    })
    .from(chatRoutingDecisions)
    .leftJoin(
      chatRoutingRules,
      eq(chatRoutingRules.id, chatRoutingDecisions.ruleId),
    )
    .leftJoin(users, eq(users.id, chatRoutingDecisions.assigneeId))
    .where(eq(chatRoutingDecisions.tenantId, tenantId))
    .orderBy(desc(chatRoutingDecisions.createdAt))
    .limit(Math.min(Math.max(limit, 1), 200));
  return rows.map((r) => ({
    id: r.decision.id,
    conversationId: r.decision.conversationId ?? null,
    ruleId: r.decision.ruleId ?? null,
    ruleName: r.ruleName ?? null,
    assigneeId: r.decision.assigneeId ?? null,
    assigneeName: r.assigneeName ?? null,
    reason: r.decision.reason,
    createdAt: new Date(r.decision.createdAt).toISOString(),
  }));
}
