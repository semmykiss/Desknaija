/**
 * ticket workflow builder service.
 *
 * Workflows are the multi-step successor to the simple automation rules: a
 * trigger event, a nested condition group and an ordered step list. The
 * runtime engine (`runWorkflows`) is called from the shared ticket services
 * (create/update) and the SLA monitor, records one `workflow_runs` ledger row
 * per matching rule and reuses the RBAC services' conventions:
 * tenant scoping, scoped manage/view checks, audit and timeline events.
 *
 * Step side effects (notifications, notes, emails, approvals) are resolved
 * first and executed after the ticket fields are persisted, so a mid-run
 * failure can never leave a notification for a change that was not saved.
 */
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  customers,
  departments,
  teamMembers,
  teams,
  tenants,
  tickets,
  users,
  workflowRules,
  workflowRuns,
  type Ticket,
  type WorkflowConditionGroup,
  type WorkflowRunStepResult,
  type WorkflowStep,
} from "@/lib/db/schema";
import { isFeatureEnabled } from "@/lib/features";
import {
  canManageScoped,
  canViewScoped,
  hasPermission,
  type Actor,
} from "@/lib/authz/policy";
import { writeAudit } from "@/lib/audit";
import { ServiceError } from "./errors";
import { addTicketEvent, notifyUsers } from "./events";
import { appUrl, sendEmail } from "./email";
import { leastLoadedAgent } from "./automation";
import {
  describeWorkflowConditions,
  evaluateWorkflowConditions,
  validateWorkflowConditionGroup,
  type WorkflowContext,
} from "@/lib/workflows/conditions";
import {
  describeWorkflowStep,
  validateWorkflowSteps,
} from "@/lib/workflows/steps";
import { recordApprovalRequest } from "./approvals";

export const WORKFLOW_EVENTS = [
  "ticket.created",
  "ticket.updated",
  "sla.at_risk",
  "sla.breached",
] as const;
export type WorkflowEvent = (typeof WORKFLOW_EVENTS)[number];

export type WorkflowView = {
  id: string;
  name: string;
  description: string | null;
  event: string;
  conditions: WorkflowConditionGroup | null;
  steps: WorkflowStep[];
  active: boolean;
  position: number;
  runCount: number;
  departmentId: string | null;
  groupId: string | null;
  createdAt: string;
  updatedAt: string;
};

type WorkflowRuleRow = typeof workflowRules.$inferSelect;

export function serializeWorkflow(row: WorkflowRuleRow): WorkflowView {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? null,
    event: row.event,
    conditions: row.conditions ?? null,
    steps: row.steps ?? [],
    active: row.active,
    position: row.position,
    runCount: row.runCount,
    departmentId: row.departmentId ?? null,
    groupId: row.groupId ?? null,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

function isUuidLike(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value,
  );
}

export async function requireWorkflowEnabled(tenantId: string): Promise<void> {
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) throw new ServiceError(404, "Workspace not found");
  if (!isFeatureEnabled("workflowBuilder", tenant.settings)) {
    throw new ServiceError(
      403,
      "Workflow builder is not enabled for this workspace",
    );
  }
}

function requireWorkflowPermission(
  actor: Actor,
  permission: "workflow.view" | "workflow.manage",
) {
  if (!hasPermission(actor, permission)) {
    throw new ServiceError(403, `Missing permission: ${permission}`);
  }
}

async function findWorkflow(
  actor: Actor,
  id: string,
): Promise<WorkflowRuleRow> {
  if (!isUuidLike(id)) throw new ServiceError(404, "Workflow not found");
  const [row] = await db
    .select()
    .from(workflowRules)
    .where(
      and(eq(workflowRules.id, id), eq(workflowRules.tenantId, actor.tenantId)),
    )
    .limit(1);
  if (!row) throw new ServiceError(404, "Workflow not found");
  return row;
}

/** Validate a department/group scope pair the same way scoped resources do. */
async function resolveWorkflowScope(
  tenantId: string,
  input: { departmentId?: unknown; groupId?: unknown },
): Promise<{ departmentId: string | null; groupId: string | null }> {
  const departmentId =
    typeof input.departmentId === "string" && input.departmentId
      ? input.departmentId
      : null;
  const groupId =
    typeof input.groupId === "string" && input.groupId ? input.groupId : null;
  if (groupId && !departmentId)
    throw new ServiceError(400, "Choose the group's department as well");

  let groupDeptId: string | null = null;
  if (groupId) {
    if (!isUuidLike(groupId)) throw new ServiceError(400, "Group not found");
    const [group] = await db
      .select({
        id: teams.id,
        departmentId: teams.departmentId,
        isActive: teams.isActive,
      })
      .from(teams)
      .where(and(eq(teams.id, groupId), eq(teams.tenantId, tenantId)))
      .limit(1);
    if (!group || !group.isActive)
      throw new ServiceError(400, "Group not found");
    groupDeptId = group.departmentId;
    if (groupDeptId !== departmentId)
      throw new ServiceError(400, "Group does not belong to that department");
  }
  if (departmentId) {
    if (!isUuidLike(departmentId))
      throw new ServiceError(400, "Department not found");
    const [dept] = await db
      .select({ id: departments.id, isActive: departments.isActive })
      .from(departments)
      .where(
        and(
          eq(departments.id, departmentId),
          eq(departments.tenantId, tenantId),
        ),
      )
      .limit(1);
    if (!dept || !dept.isActive)
      throw new ServiceError(400, "Department not found");
  }
  return { departmentId, groupId };
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

export async function listWorkflows(actor: Actor): Promise<WorkflowView[]> {
  requireWorkflowPermission(actor, "workflow.view");
  const rows = await db
    .select()
    .from(workflowRules)
    .where(eq(workflowRules.tenantId, actor.tenantId))
    .orderBy(workflowRules.position, workflowRules.createdAt);
  return rows
    .filter((r) =>
      canViewScoped(actor, "workflow.view", {
        departmentId: r.departmentId ?? null,
        groupId: r.groupId ?? null,
      }),
    )
    .map(serializeWorkflow);
}

export async function getWorkflow(
  actor: Actor,
  id: string,
): Promise<WorkflowView> {
  requireWorkflowPermission(actor, "workflow.view");
  const row = await findWorkflow(actor, id);
  if (
    !canViewScoped(actor, "workflow.view", {
      departmentId: row.departmentId ?? null,
      groupId: row.groupId ?? null,
    })
  ) {
    throw new ServiceError(404, "Workflow not found");
  }
  return serializeWorkflow(row);
}

const EVENT_RE = new RegExp(`^(${WORKFLOW_EVENTS.join("|")})$`);

async function workflowStatusKeys(tenantId: string): Promise<string[]> {
  const { listActiveTicketStatuses } = await import("./ticket-statuses");
  const statuses = await listActiveTicketStatuses(tenantId);
  return statuses.map((s) => s.key);
}

export async function createWorkflow(
  actor: Actor,
  body: unknown,
): Promise<WorkflowView> {
  requireWorkflowPermission(actor, "workflow.manage");
  await requireWorkflowEnabled(actor.tenantId);
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new ServiceError(400, "Invalid workflow");
  const input = body as Record<string, unknown>;

  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (name.length < 2 || name.length > 200)
    throw new ServiceError(400, "Name must be 2-200 characters");
  const description =
    input.description === undefined ||
    input.description === null ||
    input.description === ""
      ? null
      : typeof input.description === "string"
        ? input.description.trim().slice(0, 300)
        : null;
  if (
    input.description !== undefined &&
    input.description !== null &&
    input.description !== "" &&
    typeof input.description !== "string"
  ) {
    throw new ServiceError(400, "Description must be a string");
  }

  const event =
    typeof input.event === "string" ? input.event : "ticket.created";
  if (!EVENT_RE.test(event))
    throw new ServiceError(
      400,
      `Event must be one of: ${WORKFLOW_EVENTS.join(", ")}`,
    );

  const conditionsResult = validateWorkflowConditionGroup(
    input.conditions ?? null,
  );
  if (!conditionsResult.ok) throw new ServiceError(400, conditionsResult.error);
  const conditions = conditionsResult.group.rules.length
    ? conditionsResult.group
    : null;

  const stepsResult = validateWorkflowSteps(
    input.steps ?? [],
    await workflowStatusKeys(actor.tenantId),
  );
  if (!stepsResult.ok) throw new ServiceError(400, stepsResult.error);

  const position = input.position === undefined ? 0 : Number(input.position);
  if (!Number.isFinite(position) || position < 0)
    throw new ServiceError(400, "Position must be a non-negative number");
  const active = input.active === undefined ? true : Boolean(input.active);

  const scope = await resolveWorkflowScope(actor.tenantId, input);
  if (!canManageScoped(actor, "workflow.manage", scope)) {
    throw new ServiceError(403, "You cannot create workflows at that scope");
  }

  const [row] = await db
    .insert(workflowRules)
    .values({
      tenantId: actor.tenantId,
      name,
      description,
      event,
      conditions,
      steps: stepsResult.steps,
      active,
      position: Math.trunc(position),
      departmentId: scope.departmentId,
      groupId: scope.groupId,
      createdBy: actor.userId,
    })
    .returning();

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "workflow.created",
    entityType: "workflow",
    entityId: row.id,
    details: {
      name,
      event,
      steps: stepsResult.steps.length,
      departmentId: scope.departmentId,
      groupId: scope.groupId,
    },
  });
  return serializeWorkflow(row);
}

export async function updateWorkflow(
  actor: Actor,
  id: string,
  body: unknown,
): Promise<WorkflowView> {
  requireWorkflowPermission(actor, "workflow.manage");
  const existing = await findWorkflow(actor, id);
  if (
    !canManageScoped(actor, "workflow.manage", {
      departmentId: existing.departmentId ?? null,
      groupId: existing.groupId ?? null,
    })
  ) {
    throw new ServiceError(404, "Workflow not found");
  }
  await requireWorkflowEnabled(actor.tenantId);
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new ServiceError(400, "Invalid workflow");
  const input = body as Record<string, unknown>;

  const patch: Partial<typeof workflowRules.$inferInsert> = {
    updatedAt: new Date(),
  };
  const changed: string[] = [];

  if (input.name !== undefined) {
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (name.length < 2 || name.length > 200)
      throw new ServiceError(400, "Name must be 2-200 characters");
    if (name !== existing.name) {
      patch.name = name;
      changed.push("name");
    }
  }
  if (input.description !== undefined) {
    if (
      input.description !== null &&
      input.description !== "" &&
      typeof input.description !== "string"
    ) {
      throw new ServiceError(400, "Description must be a string");
    }
    const next =
      input.description === null || input.description === ""
        ? null
        : (input.description as string).trim().slice(0, 300);
    if (next !== (existing.description ?? null)) {
      patch.description = next;
      changed.push("description");
    }
  }
  if (input.event !== undefined) {
    const event = typeof input.event === "string" ? input.event : "";
    if (!EVENT_RE.test(event))
      throw new ServiceError(
        400,
        `Event must be one of: ${WORKFLOW_EVENTS.join(", ")}`,
      );
    if (event !== existing.event) {
      patch.event = event;
      changed.push("event");
    }
  }
  if (input.conditions !== undefined) {
    const result = validateWorkflowConditionGroup(input.conditions ?? null);
    if (!result.ok) throw new ServiceError(400, result.error);
    const next = result.group.rules.length ? result.group : null;
    if (JSON.stringify(next) !== JSON.stringify(existing.conditions ?? null)) {
      patch.conditions = next;
      changed.push("conditions");
    }
  }
  if (input.steps !== undefined) {
    const result = validateWorkflowSteps(
      input.steps ?? [],
      await workflowStatusKeys(actor.tenantId),
    );
    if (!result.ok) throw new ServiceError(400, result.error);
    if (JSON.stringify(result.steps) !== JSON.stringify(existing.steps ?? [])) {
      patch.steps = result.steps;
      changed.push("steps");
    }
  }
  if (input.position !== undefined) {
    const position = Number(input.position);
    if (!Number.isFinite(position) || position < 0)
      throw new ServiceError(400, "Position must be a non-negative number");
    if (Math.trunc(position) !== existing.position) {
      patch.position = Math.trunc(position);
      changed.push("position");
    }
  }
  if (input.active !== undefined) {
    const active = Boolean(input.active);
    if (active !== existing.active) {
      patch.active = active;
      changed.push("active");
    }
  }
  if (input.departmentId !== undefined || input.groupId !== undefined) {
    const scope = await resolveWorkflowScope(actor.tenantId, {
      departmentId:
        input.departmentId !== undefined
          ? input.departmentId
          : existing.departmentId,
      groupId: input.groupId !== undefined ? input.groupId : existing.groupId,
    });
    if (!canManageScoped(actor, "workflow.manage", scope)) {
      throw new ServiceError(
        403,
        "You cannot move this workflow to that scope",
      );
    }
    if (scope.departmentId !== (existing.departmentId ?? null)) {
      patch.departmentId = scope.departmentId;
      changed.push("departmentId");
    }
    if (scope.groupId !== (existing.groupId ?? null)) {
      patch.groupId = scope.groupId;
      changed.push("groupId");
    }
  }

  if (!changed.length) return serializeWorkflow(existing);

  const [row] = await db
    .update(workflowRules)
    .set(patch)
    .where(
      and(eq(workflowRules.id, id), eq(workflowRules.tenantId, actor.tenantId)),
    )
    .returning();

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "workflow.updated",
    entityType: "workflow",
    entityId: id,
    details: { fields: changed },
  });
  return serializeWorkflow(row);
}

export async function deleteWorkflow(actor: Actor, id: string): Promise<void> {
  requireWorkflowPermission(actor, "workflow.manage");
  const existing = await findWorkflow(actor, id);
  if (
    !canManageScoped(actor, "workflow.manage", {
      departmentId: existing.departmentId ?? null,
      groupId: existing.groupId ?? null,
    })
  ) {
    throw new ServiceError(404, "Workflow not found");
  }
  await db
    .delete(workflowRules)
    .where(
      and(eq(workflowRules.id, id), eq(workflowRules.tenantId, actor.tenantId)),
    );
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "workflow.deleted",
    entityType: "workflow",
    entityId: id,
    details: { name: existing.name },
  });
}

// ---------------------------------------------------------------------------
// Dry run (test)
// ---------------------------------------------------------------------------

export type WorkflowTestSample = {
  subject?: string;
  body?: string;
  priority?: string;
  channel?: string;
  type?: string;
  status?: string;
  tags?: string[];
  customerEmail?: string | null;
  customerCompany?: string | null;
};

export type WorkflowTestPlanItem = {
  type: string;
  status: "planned" | "skipped";
  detail: string;
};

export type WorkflowTestResult = {
  event: string;
  matched: boolean;
  conditionSummary: string;
  plan: WorkflowTestPlanItem[];
};

function sampleContext(
  sample: WorkflowTestSample | undefined,
): WorkflowContext {
  const s = sample ?? {};
  return {
    subject: typeof s.subject === "string" ? s.subject : "",
    body: typeof s.body === "string" ? s.body : "",
    priority:
      typeof s.priority === "string" && s.priority ? s.priority : "medium",
    channel: typeof s.channel === "string" && s.channel ? s.channel : "portal",
    type: typeof s.type === "string" ? s.type : "",
    status: typeof s.status === "string" && s.status ? s.status : "open",
    tags: Array.isArray(s.tags)
      ? s.tags.filter((t): t is string => typeof t === "string")
      : [],
    customerEmail: typeof s.customerEmail === "string" ? s.customerEmail : null,
    customerCompany:
      typeof s.customerCompany === "string" ? s.customerCompany : null,
  };
}

/**
 * Dry-run a workflow (saved by id, or an inline unsaved definition) against a
 * sample context. Pure evaluation plus existence checks for referenced
 * entities - no writes, no notifications, no ledger rows.
 */
export async function testWorkflow(
  actor: Actor,
  body: unknown,
): Promise<WorkflowTestResult> {
  requireWorkflowPermission(actor, "workflow.manage");
  await requireWorkflowEnabled(actor.tenantId);
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new ServiceError(400, "Invalid test request");
  const input = body as Record<string, unknown>;

  let event: string;
  let conditions: WorkflowConditionGroup | null;
  let steps: WorkflowStep[];

  if (
    input.workflowId !== undefined &&
    input.workflowId !== null &&
    input.workflowId !== ""
  ) {
    const row = await findWorkflow(actor, String(input.workflowId));
    if (
      !canViewScoped(actor, "workflow.view", {
        departmentId: row.departmentId ?? null,
        groupId: row.groupId ?? null,
      })
    ) {
      throw new ServiceError(404, "Workflow not found");
    }
    event = row.event;
    conditions = row.conditions ?? null;
    steps = row.steps ?? [];
  } else {
    event = typeof input.event === "string" ? input.event : "ticket.created";
    if (!EVENT_RE.test(event))
      throw new ServiceError(
        400,
        `Event must be one of: ${WORKFLOW_EVENTS.join(", ")}`,
      );
    const conditionsResult = validateWorkflowConditionGroup(
      input.conditions ?? null,
    );
    if (!conditionsResult.ok)
      throw new ServiceError(400, conditionsResult.error);
    conditions = conditionsResult.group.rules.length
      ? conditionsResult.group
      : null;
    const stepsResult = validateWorkflowSteps(
      input.steps ?? [],
      await workflowStatusKeys(actor.tenantId),
    );
    if (!stepsResult.ok) throw new ServiceError(400, stepsResult.error);
    steps = stepsResult.steps;
  }

  const ctx = sampleContext(input.sample as WorkflowTestSample | undefined);
  const matched = evaluateWorkflowConditions(conditions, ctx);

  const plan: WorkflowTestPlanItem[] = [];
  for (const step of steps) {
    plan.push({ type: step.type, ...(await planStep(actor.tenantId, step)) });
  }

  return {
    event,
    matched,
    conditionSummary: describeWorkflowConditions(conditions),
    plan: matched
      ? plan
      : plan.map((p) => ({
          ...p,
          status: "skipped" as const,
          detail: "Conditions did not match the sample",
        })),
  };
}

/** Existence-check one step for the dry run (planned vs skipped). */
async function planStep(
  tenantId: string,
  step: WorkflowStep,
): Promise<{ status: "planned" | "skipped"; detail: string }> {
  const userExists = async (userId: string) => {
    const [u] = await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(
        and(
          eq(users.id, userId),
          eq(users.tenantId, tenantId),
          eq(users.isActive, true),
        ),
      )
      .limit(1);
    return u ?? null;
  };
  const teamExists = async (teamId: string) => {
    const [t] = await db
      .select({ id: teams.id, name: teams.name })
      .from(teams)
      .where(
        and(
          eq(teams.id, teamId),
          eq(teams.tenantId, tenantId),
          eq(teams.isActive, true),
        ),
      )
      .limit(1);
    return t ?? null;
  };

  switch (step.type) {
    case "assign_least_loaded": {
      if (step.teamId && !(await teamExists(step.teamId)))
        return { status: "skipped", detail: "Group not found" };
      return {
        status: "planned",
        detail: "Assign to the least-loaded available agent",
      };
    }
    case "assign_user": {
      const u = await userExists(step.userId);
      return u
        ? { status: "planned", detail: `Assign to ${u.name}` }
        : { status: "skipped", detail: "Agent not found" };
    }
    case "assign_team":
    case "set_group": {
      const t = await teamExists(step.teamId);
      return t
        ? { status: "planned", detail: `Use group ${t.name}` }
        : { status: "skipped", detail: "Group not found" };
    }
    case "set_department": {
      const [d] = await db
        .select({ id: departments.id, name: departments.name })
        .from(departments)
        .where(
          and(
            eq(departments.id, step.departmentId),
            eq(departments.tenantId, tenantId),
            eq(departments.isActive, true),
          ),
        )
        .limit(1);
      return d
        ? { status: "planned", detail: `Move to department ${d.name}` }
        : { status: "skipped", detail: "Department not found" };
    }
    case "notify_users": {
      const found: string[] = [];
      for (const id of step.userIds) {
        const u = await userExists(id);
        if (u) found.push(u.name);
      }
      return found.length
        ? { status: "planned", detail: `Notify ${found.join(", ")}` }
        : {
            status: "skipped",
            detail: "None of the selected people are active members",
          };
    }
    default:
      return { status: "planned", detail: describeWorkflowStep(step) };
  }
}

// ---------------------------------------------------------------------------
// Run engine
// ---------------------------------------------------------------------------

export async function buildWorkflowContext(
  tenantId: string,
  ticket: Ticket,
  body?: string,
): Promise<WorkflowContext> {
  const [customer] = ticket.customerId
    ? await db
        .select({ email: customers.email, company: customers.company })
        .from(customers)
        .where(
          and(
            eq(customers.id, ticket.customerId),
            eq(customers.tenantId, tenantId),
          ),
        )
        .limit(1)
    : [];
  return {
    subject: ticket.subject,
    body: body ?? "",
    priority: ticket.priority,
    channel: ticket.channel,
    type: ticket.type,
    status: ticket.status,
    tags: ticket.tags ?? [],
    customerEmail: customer?.email ?? null,
    customerCompany: customer?.company ?? null,
  };
}

type DeferredAction =
  | { kind: "notify"; userIds: string[]; title: string; body: string }
  | { kind: "note"; text: string }
  | { kind: "email"; text: string }
  | { kind: "approval"; title: string; amount: number | null };

/**
 * Apply one workflow's steps to an in-memory ticket copy. Returns the updated
 * ticket, the per-step ledger results, the deferred side effects and a
 * human-readable summary. Throws only on unexpected errors (the caller marks
 * the run failed); missing reference data skips the step instead.
 */
async function applyWorkflowSteps(params: {
  tenantId: string;
  rule: WorkflowRuleRow;
  ticket: Ticket;
}): Promise<{
  ticket: Ticket;
  changed: boolean;
  stepResults: WorkflowRunStepResult[];
  deferred: DeferredAction[];
  parts: string[];
}> {
  const { tenantId, rule } = params;
  let current: Ticket = { ...params.ticket };
  let changed = false;
  const stepResults: WorkflowRunStepResult[] = [];
  const deferred: DeferredAction[] = [];
  const parts: string[] = [];

  const mark = (
    step: WorkflowStep,
    status: WorkflowRunStepResult["status"],
    detail: string,
  ) => {
    stepResults.push({ type: step.type, status, detail });
    if (status === "applied") parts.push(detail);
  };

  const userExists = async (userId: string) => {
    const [u] = await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(
        and(
          eq(users.id, userId),
          eq(users.tenantId, tenantId),
          eq(users.isActive, true),
        ),
      )
      .limit(1);
    return u ?? null;
  };
  const teamExists = async (teamId: string) => {
    const [t] = await db
      .select({
        id: teams.id,
        name: teams.name,
        departmentId: teams.departmentId,
      })
      .from(teams)
      .where(
        and(
          eq(teams.id, teamId),
          eq(teams.tenantId, tenantId),
          eq(teams.isActive, true),
        ),
      )
      .limit(1);
    return t ?? null;
  };

  for (const step of rule.steps ?? []) {
    switch (step.type) {
      case "assign_least_loaded": {
        const pick = await leastLoadedAgent(tenantId, step.teamId || undefined);
        if (pick) {
          current = { ...current, assigneeId: pick.id };
          changed = true;
          mark(
            step,
            "applied",
            `assigned to ${pick.name} (least loaded - ${pick.load} open)`,
          );
        } else {
          mark(step, "skipped", "no available agent");
        }
        break;
      }
      case "assign_user": {
        const u = await userExists(step.userId);
        if (u) {
          current = { ...current, assigneeId: u.id };
          changed = true;
          mark(step, "applied", `assigned to ${u.name}`);
        } else {
          mark(step, "skipped", "agent not found");
        }
        break;
      }
      case "assign_team": {
        const t = await teamExists(step.teamId);
        if (t) {
          current = { ...current, teamId: t.id, groupId: t.id };
          changed = true;
          mark(step, "applied", `assigned to group ${t.name}`);
        } else {
          mark(step, "skipped", "group not found");
        }
        break;
      }
      case "set_priority": {
        current = { ...current, priority: step.priority as Ticket["priority"] };
        changed = true;
        mark(step, "applied", `set priority to ${step.priority}`);
        break;
      }
      case "set_status": {
        current = { ...current, status: step.status as Ticket["status"] };
        changed = true;
        mark(step, "applied", `set status to ${step.status}`);
        break;
      }
      case "set_type": {
        current = { ...current, type: step.ticketType };
        changed = true;
        mark(step, "applied", `set type to ${step.ticketType}`);
        break;
      }
      case "set_department": {
        const [d] = await db
          .select({ id: departments.id, name: departments.name })
          .from(departments)
          .where(
            and(
              eq(departments.id, step.departmentId),
              eq(departments.tenantId, tenantId),
              eq(departments.isActive, true),
            ),
          )
          .limit(1);
        if (!d) {
          mark(step, "skipped", "department not found");
          break;
        }
        current = { ...current, departmentId: d.id };
        changed = true;
        let detail = `moved to department ${d.name}`;
        if (current.groupId) {
          const t = await teamExists(current.groupId);
          if (!t || t.departmentId !== d.id) {
            current = { ...current, teamId: null, groupId: null };
            detail += " (group cleared - it belongs to another department)";
          }
        }
        mark(step, "applied", detail);
        break;
      }
      case "set_group": {
        const t = await teamExists(step.teamId);
        if (!t) {
          mark(step, "skipped", "group not found");
          break;
        }
        if (
          current.departmentId &&
          t.departmentId &&
          t.departmentId !== current.departmentId
        ) {
          mark(
            step,
            "skipped",
            "group does not belong to the ticket's department",
          );
          break;
        }
        current = { ...current, teamId: t.id, groupId: t.id };
        if (current.departmentId === null && t.departmentId)
          current = { ...current, departmentId: t.departmentId };
        changed = true;
        mark(step, "applied", `moved to group ${t.name}`);
        break;
      }
      case "add_tag": {
        if (!current.tags.includes(step.tag)) {
          current = { ...current, tags: [...current.tags, step.tag] };
          changed = true;
          mark(step, "applied", `added tag "${step.tag}"`);
        } else {
          mark(step, "skipped", `tag "${step.tag}" already present`);
        }
        break;
      }
      case "notify_team": {
        deferred.push({
          kind: "notify",
          userIds: [], // resolved at execution time (assignee/team/everyone)
          title: `Workflow: ${rule.name}`,
          body: "",
        });
        mark(step, "applied", "notified the assignee / group");
        break;
      }
      case "notify_users": {
        const found: string[] = [];
        for (const id of step.userIds) {
          const u = await userExists(id);
          if (u) found.push(u.id);
        }
        if (found.length) {
          deferred.push({
            kind: "notify",
            userIds: found,
            title: `Workflow: ${rule.name}`,
            body: "",
          });
          mark(
            step,
            "applied",
            `notified ${found.length} person${found.length === 1 ? "" : "s"}`,
          );
        } else {
          mark(
            step,
            "skipped",
            "none of the selected people are active members",
          );
        }
        break;
      }
      case "internal_note": {
        deferred.push({ kind: "note", text: step.text });
        mark(step, "applied", "added an internal note");
        break;
      }
      case "auto_reply": {
        deferred.push({ kind: "email", text: step.text });
        mark(step, "applied", "queued a customer email");
        break;
      }
      case "create_approval": {
        deferred.push({
          kind: "approval",
          title: step.title,
          amount: step.amount ?? null,
        });
        mark(step, "applied", `requested approval "${step.title}"`);
        break;
      }
    }
  }

  return { ticket: current, changed, stepResults, deferred, parts };
}

/** Resolve notify_team targets: assignee, then group members, then all agents. */
async function resolveNotifyTargets(
  tenantId: string,
  ticket: Ticket,
): Promise<string[]> {
  if (ticket.assigneeId) return [ticket.assigneeId];
  if (ticket.groupId) {
    const members = await db
      .select({ userId: teamMembers.userId })
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.teamId, ticket.groupId),
          eq(teamMembers.isActive, true),
        ),
      );
    if (members.length) return members.map((m) => m.userId);
  }
  const agents = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        eq(users.isActive, true),
        inArray(users.role, ["owner", "admin", "agent"]),
      ),
    );
  return agents.map((a) => a.id);
}

/**
 * Run matching active workflows for a ticket event. Called from the shared
 * ticket services and the SLA monitor. Never throws: a failing rule is
 * recorded as a failed run and the remaining rules still execute.
 */
export async function runWorkflows(params: {
  tenantId: string;
  ticket: Ticket;
  event: WorkflowEvent;
  ctx: WorkflowContext;
  actorId?: string | null;
}): Promise<Ticket> {
  const { tenantId, event } = params;
  try {
    const rules = await db
      .select()
      .from(workflowRules)
      .where(
        and(
          eq(workflowRules.tenantId, tenantId),
          eq(workflowRules.event, event),
          eq(workflowRules.active, true),
          sql`(${workflowRules.departmentId} is null or ${workflowRules.departmentId} = ${params.ticket.departmentId ?? null})`,
          sql`(${workflowRules.groupId} is null or ${workflowRules.groupId} = ${params.ticket.groupId ?? null})`,
        ),
      )
      .orderBy(workflowRules.position, workflowRules.createdAt);
    if (!rules.length) return params.ticket;

    // Kill switch: only pay for the tenant lookup when rules actually exist.
    const [tenant] = await db
      .select({ settings: tenants.settings })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);
    if (!tenant || !isFeatureEnabled("workflowBuilder", tenant.settings))
      return params.ticket;

    let current: Ticket = { ...params.ticket };

    for (const rule of rules) {
      if (!evaluateWorkflowConditions(rule.conditions, params.ctx)) continue;

      let runStatus: "completed" | "failed" = "completed";
      let runError: string | null = null;
      let stepResults: WorkflowRunStepResult[] = [];
      let deferred: DeferredAction[] = [];
      let parts: string[] = [];

      try {
        const outcome = await applyWorkflowSteps({
          tenantId,
          rule,
          ticket: current,
        });
        current = outcome.ticket;
        stepResults = outcome.stepResults;
        deferred = outcome.deferred;
        parts = outcome.parts;

        if (outcome.changed) {
          const [updated] = await db
            .update(tickets)
            .set({
              assigneeId: current.assigneeId,
              teamId: current.teamId,
              groupId: current.groupId,
              departmentId: current.departmentId,
              priority: current.priority,
              status: current.status,
              type: current.type,
              tags: current.tags,
              updatedAt: new Date(),
            })
            .where(eq(tickets.id, current.id))
            .returning();
          if (updated) current = updated;
        }
      } catch (e) {
        runStatus = "failed";
        runError = e instanceof Error ? e.message : String(e);
      }

      const [run] = await db
        .insert(workflowRuns)
        .values({
          tenantId,
          workflowId: rule.id,
          ticketId: current.id,
          event,
          status: runStatus,
          stepResults,
          error: runError,
        })
        .returning({ id: workflowRuns.id });

      await db
        .update(workflowRules)
        .set({ runCount: sql`${workflowRules.runCount} + 1` })
        .where(eq(workflowRules.id, rule.id));

      if (runStatus === "failed") continue;

      // Deferred side effects, after the ticket fields are safely persisted.
      for (const action of deferred) {
        if (action.kind === "notify") {
          const targets = action.userIds.length
            ? action.userIds
            : await resolveNotifyTargets(tenantId, current);
          if (targets.length) {
            await notifyUsers(tenantId, targets, {
              title: `${action.title} #${current.number}`,
              body: current.subject,
              link: `/dashboard/tickets/${current.id}`,
              type: "workflow",
            });
          }
        } else if (action.kind === "note") {
          await addTicketEvent({
            tenantId,
            ticketId: current.id,
            type: "note",
            actorId: params.actorId ?? null,
            actorName: `Workflow: ${rule.name}`,
            message: action.text,
            meta: { workflowId: rule.id, runId: run?.id ?? null },
          });
        } else if (action.kind === "email") {
          if (current.customerId) {
            const [customer] = await db
              .select({ email: customers.email, name: customers.name })
              .from(customers)
              .where(
                and(
                  eq(customers.id, current.customerId),
                  eq(customers.tenantId, tenantId),
                ),
              )
              .limit(1);
            if (customer?.email) {
              const portalUrl = `${appUrl()}/portal/tickets/${current.id}?token=${current.portalToken ?? ""}`;
              await sendEmail({
                tenantId,
                to: customer.email,
                subject: `Re: ${current.subject} · Ticket #${current.number}`,
                content: {
                  eyebrow: `Ticket #${current.number} · Update`,
                  heading: current.subject,
                  preheader: `An update from our team on your request: ${action.text}`,
                  greeting: `Hi ${customer.name || "there"},`,
                  paragraphs: ["Our team has an update on your request:"],
                  quote: action.text,
                  details: [{ label: "Status", value: "Updated" }],
                  cta: { label: "View your request", url: portalUrl },
                  footnote:
                    "Reply to this email or answer in the customer portal to continue the conversation.",
                },
                kind: "reply",
                ticketId: current.id,
              });
            }
          }
        } else if (action.kind === "approval") {
          await recordApprovalRequest({
            tenantId,
            ticketId: current.id,
            title: action.title,
            reason: null,
            amount: action.amount,
            requestedBy: params.actorId ?? null,
            source: `Workflow "${rule.name}"`,
          });
        }
      }

      if (parts.length) {
        await addTicketEvent({
          tenantId,
          ticketId: current.id,
          type: "workflow",
          actorId: params.actorId ?? null,
          actorName: "Workflow",
          message: `Workflow "${rule.name}" ${parts.join(", ")}`,
          meta: { workflowId: rule.id, runId: run?.id ?? null },
        });
      }
    }

    return current;
  } catch (e) {
    // The engine must never break the ticket operation that called it.
    console.error("workflow run failed", e);
    return params.ticket;
  }
}

// ---------------------------------------------------------------------------
// Run history
// ---------------------------------------------------------------------------

export type WorkflowRunView = {
  id: string;
  workflowId: string | null;
  workflowName: string | null;
  ticketId: string | null;
  ticketNumber: number | null;
  event: string;
  status: string;
  stepResults: WorkflowRunStepResult[];
  error: string | null;
  createdAt: string;
};

export async function listWorkflowRuns(
  actor: Actor,
  opts: {
    workflowId?: string | null;
    ticketId?: string | null;
    limit?: number;
  } = {},
): Promise<WorkflowRunView[]> {
  requireWorkflowPermission(actor, "workflow.view");
  const limit = Math.min(
    Math.max(Math.trunc(Number(opts.limit) || 50), 1),
    200,
  );
  const conditions = [eq(workflowRuns.tenantId, actor.tenantId)];
  if (opts.workflowId) {
    if (!isUuidLike(opts.workflowId)) return [];
    conditions.push(eq(workflowRuns.workflowId, opts.workflowId));
  }
  if (opts.ticketId) {
    if (!isUuidLike(opts.ticketId)) return [];
    conditions.push(eq(workflowRuns.ticketId, opts.ticketId));
  }
  const rows = await db
    .select({
      run: workflowRuns,
      workflowName: workflowRules.name,
      ticketNumber: tickets.number,
    })
    .from(workflowRuns)
    .leftJoin(workflowRules, eq(workflowRules.id, workflowRuns.workflowId))
    .leftJoin(tickets, eq(tickets.id, workflowRuns.ticketId))
    .where(and(...conditions))
    .orderBy(desc(workflowRuns.createdAt))
    .limit(limit);
  return rows.map((r) => ({
    id: r.run.id,
    workflowId: r.run.workflowId ?? null,
    workflowName: r.workflowName ?? null,
    ticketId: r.run.ticketId ?? null,
    ticketNumber: r.ticketNumber ?? null,
    event: r.run.event,
    status: r.run.status,
    stepResults: r.run.stepResults ?? [],
    error: r.run.error ?? null,
    createdAt: new Date(r.run.createdAt).toISOString(),
  }));
}
