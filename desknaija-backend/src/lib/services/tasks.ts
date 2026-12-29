/**
 * Tasks module service.
 *
 * Workspace-wide tasks that can be linked to a ticket, customer or company
 * ("case"), assigned to an agent and/or a department / support group, and
 * monitored through status, priority, due dates, checklists and a comment /
 * activity feed.
 *
 * Authorization (deny by default):
 *  - `task.view`   read tasks; tenant-scoped holders see all, everyone else
 *                  sees tasks they created/are assigned to or that belong to
 *                  their covered departments / groups.
 *  - `task.create` create tasks.
 *  - `task.manage` edit/assign/complete tasks in scope; deleting is limited
 *                  to the creator, tenant-scoped managers, or the task's
 *                  covered department.
 */
import { randomUUID } from "node:crypto";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/lib/db";
import {
  companies,
  customers,
  departments,
  taskComments,
  tasks,
  teams,
  teamMembers,
  tickets,
  userDepartments,
  users,
  type Task,
  type TaskChecklistItem,
  type TaskComment,
} from "@/lib/db/schema";
import {
  coveredDepartments,
  hasPermission,
  hasTenantScope,
  type Actor,
} from "@/lib/authz/policy";
import type { PermissionCode } from "@/lib/authz/permissions";
import { isUuid } from "@/lib/authz/actor";
import { authorizeTicket } from "@/lib/authz/tickets";
import { ServiceError } from "./errors";
import { addTicketEvent, notifyUsers } from "./events";
import { writeAudit } from "@/lib/audit";
import { listTickets } from "./tickets";

export const TASK_STATUSES = [
  "open",
  "in_progress",
  "blocked",
  "done",
  "cancelled",
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const TASK_CASE_TYPES = [
  "general",
  "ticket",
  "customer",
  "company",
  "follow_up",
  "onboarding",
  "renewal",
  "project",
  "other",
] as const;
export type TaskCaseType = (typeof TASK_CASE_TYPES)[number];

const STAFF_ROLES = ["owner", "admin", "agent"] as const;
const OPEN_STATUSES: TaskStatus[] = ["open", "in_progress", "blocked"];
const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  blocked: "Blocked",
  done: "Completed",
  cancelled: "Cancelled",
};

export type TaskView = {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  caseType: string;
  ticketId: string | null;
  ticketNumber: number | null;
  ticketSubject: string | null;
  customerId: string | null;
  customerName: string | null;
  companyId: string | null;
  companyName: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  groupId: string | null;
  groupName: string | null;
  checklist: TaskChecklistItem[];
  dueAt: string | null;
  completedAt: string | null;
  completedByName: string | null;
  createdBy: string | null;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
  commentCount: number;
  checklistDone: number;
  checklistTotal: number;
  overdue: boolean;
};

export type TaskCommentView = {
  id: string;
  body: string;
  authorId: string | null;
  authorName: string | null;
  isSystem: boolean;
  createdAt: string;
};

export type TaskStats = {
  total: number;
  open: number;
  inProgress: number;
  blocked: number;
  overdue: number;
  dueToday: number;
  completed: number;
  cancelled: number;
  mine: number;
  unassigned: number;
};

export type TaskFilters = {
  status?: string | null;
  priority?: string | null;
  caseType?: string | null;
  assigneeId?: string | null;
  departmentId?: string | null;
  groupId?: string | null;
  ticketId?: string | null;
  customerId?: string | null;
  companyId?: string | null;
  search?: string | null;
  due?: string | null;
  limit?: number;
};

export type TaskOptions = {
  assignees: { id: string; name: string; role: string }[];
  departments: { id: string; name: string }[];
  groups: { id: string; name: string; departmentId: string | null }[];
  tickets: { id: string; number: number; subject: string }[];
  customers: { id: string; name: string; email: string | null }[];
  companies: { id: string; name: string }[];
};

export type CreateTaskInput = {
  title: string;
  description?: string | null;
  status?: string | null;
  priority?: string | null;
  caseType?: string | null;
  ticketId?: string | null;
  customerId?: string | null;
  companyId?: string | null;
  assigneeId?: string | null;
  departmentId?: string | null;
  groupId?: string | null;
  checklist?: unknown;
  dueAt?: string | null;
};

export type UpdateTaskInput = {
  title?: string;
  description?: string | null;
  status?: string;
  priority?: string;
  caseType?: string;
  ticketId?: string | null;
  customerId?: string | null;
  companyId?: string | null;
  assigneeId?: string | null;
  departmentId?: string | null;
  groupId?: string | null;
  checklist?: unknown;
  dueAt?: string | null;
};

/* -------------------------------------------------------------------------- */
/* Validation helpers                                                         */
/* -------------------------------------------------------------------------- */

function cleanTitle(raw: unknown): string {
  const title = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (!title) throw new ServiceError(400, "Task title is required");
  if (title.length > 300)
    throw new ServiceError(400, "Task title is too long (max 300 characters)");
  return title;
}

function cleanDescription(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string")
    throw new ServiceError(400, "Description must be text");
  const text = raw.trim();
  if (text.length > 10_000)
    throw new ServiceError(
      400,
      "Description is too long (max 10,000 characters)",
    );
  return text || null;
}

function cleanStatus(raw: unknown, fallback: TaskStatus = "open"): TaskStatus {
  if (raw === null || raw === undefined || raw === "") return fallback;
  if (
    typeof raw !== "string" ||
    !(TASK_STATUSES as readonly string[]).includes(raw)
  )
    throw new ServiceError(400, "Invalid task status");
  return raw as TaskStatus;
}

function cleanPriority(
  raw: unknown,
  fallback: TaskPriority = "medium",
): TaskPriority {
  if (raw === null || raw === undefined || raw === "") return fallback;
  if (
    typeof raw !== "string" ||
    !(TASK_PRIORITIES as readonly string[]).includes(raw)
  )
    throw new ServiceError(400, "Invalid task priority");
  return raw as TaskPriority;
}

function cleanCaseType(
  raw: unknown,
  fallback: TaskCaseType = "general",
): TaskCaseType {
  if (raw === null || raw === undefined || raw === "") return fallback;
  if (
    typeof raw !== "string" ||
    !(TASK_CASE_TYPES as readonly string[]).includes(raw)
  )
    throw new ServiceError(400, "Invalid task case type");
  return raw as TaskCaseType;
}

function cleanDueAt(raw: unknown): Date | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string" && !(raw instanceof Date))
    throw new ServiceError(400, "Due date is invalid");
  const d = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(d.getTime()))
    throw new ServiceError(400, "Due date is invalid");
  return d;
}

function cleanChecklist(raw: unknown): TaskChecklistItem[] {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw))
    throw new ServiceError(400, "Checklist must be a list of items");
  if (raw.length > 50)
    throw new ServiceError(400, "A checklist can have at most 50 items");
  const out: TaskChecklistItem[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object")
      throw new ServiceError(400, "Checklist item is invalid");
    const rec = item as Record<string, unknown>;
    const text =
      typeof rec.text === "string" ? rec.text.trim().replace(/\s+/g, " ") : "";
    if (!text) throw new ServiceError(400, "Checklist item text is required");
    if (text.length > 300)
      throw new ServiceError(
        400,
        "Checklist item text is too long (max 300 characters)",
      );
    let id =
      typeof rec.id === "string" && rec.id.trim()
        ? rec.id.trim().slice(0, 60)
        : randomUUID();
    if (seen.has(id)) id = randomUUID();
    seen.add(id);
    out.push({ id, text, done: rec.done === true });
  }
  return out;
}

async function cleanAssignee(
  tenantId: string,
  raw: unknown,
): Promise<{ id: string; name: string } | null> {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string" || !isUuid(raw))
    throw new ServiceError(400, "Assignee not found");
  const [user] = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        eq(users.id, raw),
        eq(users.isActive, true),
        inArray(users.role, [...STAFF_ROLES]),
      ),
    )
    .limit(1);
  if (!user) throw new ServiceError(400, "Assignee not found");
  return user;
}

function departmentAllowed(
  actor: Actor,
  permission: PermissionCode,
  departmentId: string,
): boolean {
  if (hasTenantScope(actor, permission)) return true;
  if (actor.departmentIds.includes(departmentId)) return true;
  return coveredDepartments(actor, permission).ids.includes(departmentId);
}

async function cleanDepartment(
  actor: Actor,
  raw: unknown,
  permission: PermissionCode,
): Promise<{ id: string; name: string } | null> {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string" || !isUuid(raw))
    throw new ServiceError(400, "Department not found");
  const [dept] = await db
    .select({ id: departments.id, name: departments.name })
    .from(departments)
    .where(
      and(
        eq(departments.tenantId, actor.tenantId),
        eq(departments.id, raw),
        eq(departments.isActive, true),
      ),
    )
    .limit(1);
  if (!dept) throw new ServiceError(400, "Department not found");
  if (!departmentAllowed(actor, permission, dept.id))
    throw new ServiceError(403, "You cannot assign tasks to that department");
  return dept;
}

async function cleanGroup(
  actor: Actor,
  raw: unknown,
  permission: PermissionCode,
  departmentId: string | null,
): Promise<{ id: string; name: string; departmentId: string | null } | null> {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string" || !isUuid(raw))
    throw new ServiceError(400, "Group not found");
  const [team] = await db
    .select({
      id: teams.id,
      name: teams.name,
      departmentId: teams.departmentId,
    })
    .from(teams)
    .where(
      and(
        eq(teams.tenantId, actor.tenantId),
        eq(teams.id, raw),
        eq(teams.isActive, true),
      ),
    )
    .limit(1);
  if (!team) throw new ServiceError(400, "Group not found");
  if (departmentId && team.departmentId && team.departmentId !== departmentId)
    throw new ServiceError(
      400,
      "The selected group does not belong to the selected department",
    );
  const allowed =
    hasTenantScope(actor, permission) ||
    actor.groupIds.includes(team.id) ||
    (team.departmentId !== null &&
      departmentAllowed(actor, permission, team.departmentId));
  if (!allowed)
    throw new ServiceError(403, "You cannot assign tasks to that group");
  return team;
}

async function cleanTicket(
  actor: Actor,
  raw: unknown,
): Promise<{
  id: string;
  number: number;
  subject: string;
  departmentId: string | null;
  customerId: string | null;
} | null> {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string" || !isUuid(raw))
    throw new ServiceError(400, "Ticket not found");
  // Enforces tenant + visibility + ticket.view for restricted departments.
  await authorizeTicket(actor, raw, "ticket.view");
  const [row] = await db
    .select({
      id: tickets.id,
      number: tickets.number,
      subject: tickets.subject,
      departmentId: tickets.departmentId,
      customerId: tickets.customerId,
    })
    .from(tickets)
    .where(and(eq(tickets.id, raw), eq(tickets.tenantId, actor.tenantId)))
    .limit(1);
  if (!row) throw new ServiceError(400, "Ticket not found");
  return row;
}

async function cleanCustomer(
  tenantId: string,
  raw: unknown,
): Promise<{ id: string; name: string } | null> {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string" || !isUuid(raw))
    throw new ServiceError(400, "Customer not found");
  const [row] = await db
    .select({ id: customers.id, name: customers.name })
    .from(customers)
    .where(and(eq(customers.tenantId, tenantId), eq(customers.id, raw)))
    .limit(1);
  if (!row) throw new ServiceError(400, "Customer not found");
  return row;
}

async function cleanCompany(
  tenantId: string,
  raw: unknown,
): Promise<{ id: string; name: string } | null> {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string" || !isUuid(raw))
    throw new ServiceError(400, "Company not found");
  const [row] = await db
    .select({ id: companies.id, name: companies.name })
    .from(companies)
    .where(and(eq(companies.tenantId, tenantId), eq(companies.id, raw)))
    .limit(1);
  if (!row) throw new ServiceError(400, "Company not found");
  return row;
}

/* -------------------------------------------------------------------------- */
/* Visibility / permissions                                                   */
/* -------------------------------------------------------------------------- */

function taskVisibilitySql(actor: Actor): SQL | undefined {
  if (hasTenantScope(actor, "task.view")) return undefined;
  const clauses: SQL[] = [
    eq(tasks.assigneeId, actor.userId),
    eq(tasks.createdBy, actor.userId),
  ];
  const covered = coveredDepartments(actor, "task.view");
  if (covered.ids.length)
    clauses.push(inArray(tasks.departmentId, covered.ids));
  if (actor.groupIds.length)
    clauses.push(inArray(tasks.groupId, actor.groupIds));
  return or(...clauses);
}

function canViewTask(
  actor: Actor,
  task: Pick<Task, "assigneeId" | "createdBy" | "departmentId" | "groupId">,
): boolean {
  if (hasTenantScope(actor, "task.view")) return true;
  if (task.assigneeId === actor.userId || task.createdBy === actor.userId)
    return true;
  const covered = coveredDepartments(actor, "task.view");
  if (task.departmentId && covered.ids.includes(task.departmentId)) return true;
  if (task.groupId && actor.groupIds.includes(task.groupId)) return true;
  return false;
}

async function loadVisibleTask(actor: Actor, id: string): Promise<Task> {
  if (!isUuid(id)) throw new ServiceError(404, "Task not found");
  const [row] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, id), eq(tasks.tenantId, actor.tenantId)))
    .limit(1);
  if (!row || !canViewTask(actor, row))
    throw new ServiceError(404, "Task not found");
  return row;
}

function assertCanManage(actor: Actor, row: Task): void {
  if (!hasPermission(actor, "task.manage"))
    throw new ServiceError(403, "Missing permission task.manage");
  if (hasTenantScope(actor, "task.manage")) return;
  if (row.assigneeId === actor.userId || row.createdBy === actor.userId) return;
  if (
    row.departmentId &&
    coveredDepartments(actor, "task.manage").ids.includes(row.departmentId)
  )
    return;
  if (row.groupId && actor.groupIds.includes(row.groupId)) return;
  throw new ServiceError(403, "You cannot manage this task");
}

function assertCanDelete(actor: Actor, row: Task): void {
  if (!hasPermission(actor, "task.manage"))
    throw new ServiceError(403, "Missing permission task.manage");
  if (hasTenantScope(actor, "task.manage")) return;
  if (row.createdBy === actor.userId) return;
  if (
    row.departmentId &&
    coveredDepartments(actor, "task.manage").ids.includes(row.departmentId)
  )
    return;
  throw new ServiceError(403, "You cannot delete this task");
}

/* -------------------------------------------------------------------------- */
/* Hydration                                                                  */
/* -------------------------------------------------------------------------- */

const assigneeUser = alias(users, "task_assignee_user");
const creatorUser = alias(users, "task_creator_user");
const completerUser = alias(users, "task_completer_user");

const TASK_SELECT = {
  task: tasks,
  assigneeName: assigneeUser.name,
  createdByName: creatorUser.name,
  completedByName: completerUser.name,
  departmentName: departments.name,
  groupName: teams.name,
  ticketNumber: tickets.number,
  ticketSubject: tickets.subject,
  customerName: customers.name,
  companyName: companies.name,
  commentCount:
    sql<number>`(select count(*)::int from task_comments tc where tc.task_id = ${tasks.id})`.as(
      "comment_count",
    ),
};

type TaskJoinRow = {
  task: Task;
  assigneeName: string | null;
  createdByName: string | null;
  completedByName: string | null;
  departmentName: string | null;
  groupName: string | null;
  ticketNumber: number | null;
  ticketSubject: string | null;
  customerName: string | null;
  companyName: string | null;
  commentCount: number | string | null;
};

function joinedTasks() {
  return db
    .select(TASK_SELECT)
    .from(tasks)
    .leftJoin(assigneeUser, eq(assigneeUser.id, tasks.assigneeId))
    .leftJoin(creatorUser, eq(creatorUser.id, tasks.createdBy))
    .leftJoin(completerUser, eq(completerUser.id, tasks.completedBy))
    .leftJoin(departments, eq(departments.id, tasks.departmentId))
    .leftJoin(teams, eq(teams.id, tasks.groupId))
    .leftJoin(tickets, eq(tickets.id, tasks.ticketId))
    .leftJoin(customers, eq(customers.id, tasks.customerId))
    .leftJoin(companies, eq(companies.id, tasks.companyId));
}

function serializeTask(row: TaskJoinRow): TaskView {
  const t = row.task;
  const checklist = Array.isArray(t.checklist) ? t.checklist : [];
  const dueAt = t.dueAt ? new Date(t.dueAt) : null;
  const open = t.status !== "done" && t.status !== "cancelled";
  const overdue = open && dueAt !== null && dueAt.getTime() < Date.now();
  return {
    id: t.id,
    title: t.title,
    description: t.description ?? null,
    status: t.status as TaskStatus,
    priority: t.priority as TaskPriority,
    caseType: t.caseType ?? "general",
    ticketId: t.ticketId ?? null,
    ticketNumber: row.ticketNumber ?? null,
    ticketSubject: row.ticketSubject ?? null,
    customerId: t.customerId ?? null,
    customerName: row.customerName ?? null,
    companyId: t.companyId ?? null,
    companyName: row.companyName ?? null,
    assigneeId: t.assigneeId ?? null,
    assigneeName: row.assigneeName ?? null,
    departmentId: t.departmentId ?? null,
    departmentName: row.departmentName ?? null,
    groupId: t.groupId ?? null,
    groupName: row.groupName ?? null,
    checklist,
    dueAt: dueAt ? dueAt.toISOString() : null,
    completedAt: t.completedAt ? new Date(t.completedAt).toISOString() : null,
    completedByName: row.completedByName ?? null,
    createdBy: t.createdBy ?? null,
    createdByName: row.createdByName ?? null,
    createdAt: new Date(t.createdAt).toISOString(),
    updatedAt: new Date(t.updatedAt).toISOString(),
    commentCount: Number(row.commentCount ?? 0),
    checklistDone: checklist.filter((i) => i.done === true).length,
    checklistTotal: checklist.length,
    overdue,
  };
}

function serializeComment(row: TaskComment): TaskCommentView {
  return {
    id: row.id,
    body: row.body,
    authorId: row.authorId ?? null,
    authorName: row.authorName ?? null,
    isSystem: row.isSystem === true,
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

async function hydrateTask(actor: Actor, id: string): Promise<TaskView> {
  const [row] = await joinedTasks()
    .where(and(eq(tasks.id, id), eq(tasks.tenantId, actor.tenantId)))
    .limit(1);
  if (!row) throw new ServiceError(404, "Task not found");
  return serializeTask(row as TaskJoinRow);
}

/* -------------------------------------------------------------------------- */
/* Notifications + activity                                                   */
/* -------------------------------------------------------------------------- */

async function departmentMemberIds(
  tenantId: string,
  departmentId: string,
): Promise<string[]> {
  const rows = await db
    .select({ id: users.id })
    .from(userDepartments)
    .innerJoin(users, eq(users.id, userDepartments.userId))
    .where(
      and(
        eq(userDepartments.tenantId, tenantId),
        eq(userDepartments.departmentId, departmentId),
        eq(userDepartments.isActive, true),
        eq(users.isActive, true),
        inArray(users.role, [...STAFF_ROLES]),
      ),
    );
  return rows.map((r) => r.id);
}

async function groupMemberIds(
  tenantId: string,
  groupId: string,
): Promise<string[]> {
  const rows = await db
    .select({ id: users.id })
    .from(teamMembers)
    .innerJoin(users, eq(users.id, teamMembers.userId))
    .where(
      and(
        eq(teamMembers.tenantId, tenantId),
        eq(teamMembers.teamId, groupId),
        eq(teamMembers.isActive, true),
        eq(users.isActive, true),
        inArray(users.role, [...STAFF_ROLES]),
      ),
    );
  return rows.map((r) => r.id);
}

/**
 * Everyone with a stake in a task: the assignee, creator, and members of the
 * owning department / team. Used for progress updates and comments so the
 * whole team sees what was said and changed.
 */
async function taskStakeholderIds(
  tenantId: string,
  task: Pick<Task, "assigneeId" | "departmentId" | "groupId" | "createdBy">,
): Promise<string[]> {
  const ids = new Set<string>();
  if (task.assigneeId) ids.add(task.assigneeId);
  if (task.createdBy) ids.add(task.createdBy);
  if (task.groupId) {
    for (const id of await groupMemberIds(tenantId, task.groupId)) ids.add(id);
  }
  if (task.departmentId) {
    for (const id of await departmentMemberIds(tenantId, task.departmentId))
      ids.add(id);
  }
  return [...ids];
}

async function taskTeamAudience(
  tenantId: string,
  task: Pick<Task, "groupId" | "departmentId">,
): Promise<{ ids: string[]; label: string | null }> {
  if (task.groupId) {
    const ids = await groupMemberIds(tenantId, task.groupId);
    if (ids.length) {
      const [group] = await db
        .select({ name: teams.name })
        .from(teams)
        .where(eq(teams.id, task.groupId))
        .limit(1);
      return { ids, label: group?.name ?? null };
    }
  }
  if (task.departmentId) {
    const ids = await departmentMemberIds(tenantId, task.departmentId);
    const [dept] = await db
      .select({ name: departments.name })
      .from(departments)
      .where(eq(departments.id, task.departmentId))
      .limit(1);
    return { ids, label: dept?.name ?? null };
  }
  return { ids: [], label: null };
}

async function notifyTask(
  tenantId: string,
  userIds: string[],
  payload: { title: string; body?: string | null; link: string },
  exceptUserId?: string,
): Promise<void> {
  const unique = [...new Set(userIds)].filter(
    (id) => id && id !== exceptUserId,
  );
  if (!unique.length) return;
  try {
    await notifyUsers(tenantId, unique, {
      title: payload.title,
      body: payload.body ?? undefined,
      type: "task",
      link: payload.link,
    });
  } catch (err) {
    console.error("task notification failed", err);
  }
}

async function addSystemComments(
  tenantId: string,
  taskId: string,
  actor: Actor,
  lines: string[],
): Promise<void> {
  if (!lines.length) return;
  await db.insert(taskComments).values(
    lines.map((body) => ({
      tenantId,
      taskId,
      authorId: actor.userId,
      authorName: actor.name,
      body,
      isSystem: true,
    })),
  );
}

async function addLinkedTicketEvent(
  actor: Actor,
  task: Pick<Task, "id" | "ticketId" | "title">,
  message: string,
): Promise<void> {
  if (!task.ticketId) return;
  try {
    await addTicketEvent({
      tenantId: actor.tenantId,
      ticketId: task.ticketId,
      type: "task",
      actorId: actor.userId,
      actorName: actor.name,
      message,
      meta: { taskId: task.id, title: task.title, source: "tasks" },
    });
  } catch (err) {
    console.error("linked task ticket event failed", err);
  }
}

function taskLink(id: string): string {
  return `/dashboard/tasks?task=${id}`;
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                      */
/* -------------------------------------------------------------------------- */

/** List visible tasks, optionally filtered. */
export async function listTasks(
  actor: Actor,
  filters: TaskFilters = {},
): Promise<TaskView[]> {
  if (!hasPermission(actor, "task.view")) return [];
  const conditions: SQL[] = [eq(tasks.tenantId, actor.tenantId)];
  const scope = taskVisibilitySql(actor);
  if (scope) conditions.push(scope);

  if (filters.status && filters.status !== "all") {
    if (filters.status === "active" || filters.status === "open_tasks")
      conditions.push(inArray(tasks.status, [...OPEN_STATUSES]));
    else if (filters.status === "completed")
      conditions.push(inArray(tasks.status, ["done", "cancelled"]));
    else if ((TASK_STATUSES as readonly string[]).includes(filters.status))
      conditions.push(eq(tasks.status, filters.status));
  }
  if (
    filters.priority &&
    filters.priority !== "all" &&
    (TASK_PRIORITIES as readonly string[]).includes(filters.priority)
  )
    conditions.push(eq(tasks.priority, filters.priority));
  if (filters.caseType && filters.caseType !== "all")
    conditions.push(eq(tasks.caseType, filters.caseType));
  if (filters.assigneeId && filters.assigneeId !== "all") {
    if (filters.assigneeId === "me")
      conditions.push(eq(tasks.assigneeId, actor.userId));
    else if (filters.assigneeId === "unassigned")
      conditions.push(isNull(tasks.assigneeId));
    else if (isUuid(filters.assigneeId))
      conditions.push(eq(tasks.assigneeId, filters.assigneeId));
  }
  if (filters.departmentId && filters.departmentId !== "all") {
    if (filters.departmentId === "none")
      conditions.push(isNull(tasks.departmentId));
    else if (isUuid(filters.departmentId))
      conditions.push(eq(tasks.departmentId, filters.departmentId));
  }
  if (filters.groupId && filters.groupId !== "all" && isUuid(filters.groupId))
    conditions.push(eq(tasks.groupId, filters.groupId));
  if (filters.ticketId && isUuid(filters.ticketId))
    conditions.push(eq(tasks.ticketId, filters.ticketId));
  if (filters.customerId && isUuid(filters.customerId))
    conditions.push(eq(tasks.customerId, filters.customerId));
  if (filters.companyId && isUuid(filters.companyId))
    conditions.push(eq(tasks.companyId, filters.companyId));
  if (filters.search?.trim()) {
    const like = `%${filters.search.trim()}%`;
    conditions.push(
      sql`(${tasks.title} ilike ${like} or coalesce(${tasks.description}, '') ilike ${like})`,
    );
  }
  if (filters.due && filters.due !== "all") {
    if (filters.due === "overdue")
      conditions.push(
        sql`${tasks.dueAt} is not null and ${tasks.dueAt} < now() and ${tasks.status} not in ('done', 'cancelled')`,
      );
    else if (filters.due === "today")
      conditions.push(
        sql`${tasks.dueAt} >= date_trunc('day', now()) and ${tasks.dueAt} < date_trunc('day', now()) + interval '1 day'`,
      );
    else if (filters.due === "week")
      conditions.push(
        sql`${tasks.dueAt} >= now() and ${tasks.dueAt} < now() + interval '7 days'`,
      );
    else if (filters.due === "none") conditions.push(isNull(tasks.dueAt));
  }

  const limitRaw = Number(filters.limit ?? 300);
  const limit = Number.isFinite(limitRaw)
    ? Math.min(Math.max(Math.trunc(limitRaw), 1), 500)
    : 300;

  const rows = await joinedTasks()
    .where(and(...conditions))
    .orderBy(
      sql`case when ${tasks.status} in ('done', 'cancelled') then 1 else 0 end`,
      sql`${tasks.dueAt} asc nulls last`,
      sql`case ${tasks.priority} when 'urgent' then 0 when 'high' then 1 when 'medium' then 2 else 3 end`,
      desc(tasks.createdAt),
    )
    .limit(limit);
  return rows.map((r) => serializeTask(r as TaskJoinRow));
}

/** Aggregated counters for the task workspace / dashboards. */
export async function getTaskStats(actor: Actor): Promise<TaskStats> {
  const empty: TaskStats = {
    total: 0,
    open: 0,
    inProgress: 0,
    blocked: 0,
    overdue: 0,
    dueToday: 0,
    completed: 0,
    cancelled: 0,
    mine: 0,
    unassigned: 0,
  };
  if (!hasPermission(actor, "task.view")) return empty;
  const conditions: SQL[] = [eq(tasks.tenantId, actor.tenantId)];
  const scope = taskVisibilitySql(actor);
  if (scope) conditions.push(scope);
  const rows = await db
    .select({
      status: tasks.status,
      dueAt: tasks.dueAt,
      assigneeId: tasks.assigneeId,
    })
    .from(tasks)
    .where(and(...conditions));
  const now = new Date();
  const startOfDay = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const endOfDay = startOfDay + 24 * 60 * 60 * 1000;
  const stats: TaskStats = { ...empty };
  for (const row of rows) {
    stats.total += 1;
    const open = row.status !== "done" && row.status !== "cancelled";
    if (row.status === "open") stats.open += 1;
    else if (row.status === "in_progress") stats.inProgress += 1;
    else if (row.status === "blocked") stats.blocked += 1;
    else if (row.status === "done") stats.completed += 1;
    else if (row.status === "cancelled") stats.cancelled += 1;
    if (open && row.assigneeId === actor.userId) stats.mine += 1;
    if (open && !row.assigneeId) stats.unassigned += 1;
    if (open && row.dueAt) {
      const t = new Date(row.dueAt).getTime();
      if (t < now.getTime()) stats.overdue += 1;
      if (t >= startOfDay && t < endOfDay) stats.dueToday += 1;
    }
  }
  return stats;
}

/** Full task detail + chronological comment / activity feed. */
export async function getTask(
  actor: Actor,
  id: string,
): Promise<{ task: TaskView; comments: TaskCommentView[] }> {
  const row = await loadVisibleTask(actor, id);
  const task = await hydrateTask(actor, row.id);
  const comments = await db
    .select()
    .from(taskComments)
    .where(
      and(
        eq(taskComments.taskId, row.id),
        eq(taskComments.tenantId, actor.tenantId),
      ),
    )
    .orderBy(asc(taskComments.createdAt));
  return { task, comments: comments.map(serializeComment) };
}

/** Lightweight options for the task create/edit forms and filters. */
export async function getTaskOptions(actor: Actor): Promise<TaskOptions> {
  const tenantId = actor.tenantId;
  const [assignees, deptRows, groupRows, ticketRows, customerRows, companyRows] =
    await Promise.all([
      hasPermission(actor, "user.view") || hasPermission(actor, "task.create")
        ? db
            .select({ id: users.id, name: users.name, role: users.role })
            .from(users)
            .where(
              and(
                eq(users.tenantId, tenantId),
                eq(users.isActive, true),
                inArray(users.role, [...STAFF_ROLES]),
              ),
            )
            .orderBy(users.name)
        : Promise.resolve([]),
      db
        .select({ id: departments.id, name: departments.name })
        .from(departments)
        .where(
          and(
            eq(departments.tenantId, tenantId),
            eq(departments.isActive, true),
          ),
        )
        .orderBy(departments.name),
      db
        .select({
          id: teams.id,
          name: teams.name,
          departmentId: teams.departmentId,
        })
        .from(teams)
        .where(and(eq(teams.tenantId, tenantId), eq(teams.isActive, true)))
        .orderBy(teams.name),
      hasPermission(actor, "ticket.view")
        ? listTickets(tenantId, { limit: 300 }, actor).then((rows) =>
            rows.map((r) => ({
              id: r.ticket.id,
              number: r.ticket.number,
              subject: r.ticket.subject,
            })),
          )
        : Promise.resolve([]),
      hasPermission(actor, "customer.view")
        ? db
            .select({
              id: customers.id,
              name: customers.name,
              email: customers.email,
            })
            .from(customers)
            .where(eq(customers.tenantId, tenantId))
            .orderBy(customers.name)
            .limit(300)
        : Promise.resolve([]),
      hasPermission(actor, "company.view")
        ? db
            .select({ id: companies.id, name: companies.name })
            .from(companies)
            .where(eq(companies.tenantId, tenantId))
            .orderBy(companies.name)
            .limit(300)
        : Promise.resolve([]),
    ]);

  const tenantScope = hasTenantScope(actor, "task.view");
  const coveredDeptIds = new Set(coveredDepartments(actor, "task.view").ids);
  const allowedDept = (id: string) =>
    tenantScope ||
    actor.departmentIds.includes(id) ||
    coveredDeptIds.has(id);
  const visibleDeptIds = new Set(
    deptRows.filter((d) => allowedDept(d.id)).map((d) => d.id),
  );
  const visibleGroups = groupRows.filter(
    (g) =>
      tenantScope ||
      actor.groupIds.includes(g.id) ||
      (g.departmentId !== null && visibleDeptIds.has(g.departmentId)),
  );

  return {
    assignees: assignees as { id: string; name: string; role: string }[],
    departments: deptRows.filter((d) => visibleDeptIds.has(d.id)),
    groups: visibleGroups,
    tickets: ticketRows,
    customers: customerRows,
    companies: companyRows,
  };
}

/* -------------------------------------------------------------------------- */
/* Writes                                                                     */
/* -------------------------------------------------------------------------- */

/** Create a task. */
export async function createTask(
  actor: Actor,
  input: CreateTaskInput,
): Promise<TaskView> {
  if (!hasPermission(actor, "task.create"))
    throw new ServiceError(403, "Missing permission task.create");

  const title = cleanTitle(input.title);
  const description = cleanDescription(input.description ?? null);
  const status = cleanStatus(input.status ?? "open");
  const priority = cleanPriority(input.priority ?? "medium");
  let caseType = cleanCaseType(input.caseType ?? "general");
  const dueAt = cleanDueAt(input.dueAt ?? null);
  const checklist = cleanChecklist(input.checklist);
  const assignee = await cleanAssignee(actor.tenantId, input.assigneeId ?? null);

  let department = await cleanDepartment(
    actor,
    input.departmentId ?? null,
    "task.create",
  );
  let group = await cleanGroup(
    actor,
    input.groupId ?? null,
    "task.create",
    department?.id ?? null,
  );
  if (group && !department && group.departmentId) {
    department = await cleanDepartment(
      actor,
      group.departmentId,
      "task.create",
    );
  }

  const ticket = await cleanTicket(actor, input.ticketId ?? null);
  let customer = await cleanCustomer(
    actor.tenantId,
    input.customerId ?? null,
  );
  const company = await cleanCompany(actor.tenantId, input.companyId ?? null);
  if (ticket) {
    if (!ticket.customerId && !customer) {
      // Keep the explicit null; the ticket may be a non-customer intake.
    } else if (!customer && ticket.customerId) {
      customer = await cleanCustomer(actor.tenantId, ticket.customerId);
    }
    if (input.caseType === undefined || input.caseType === null || input.caseType === "")
      caseType = "ticket";
    if (!department && ticket.departmentId) {
      try {
        department = await cleanDepartment(
          actor,
          ticket.departmentId,
          "task.create",
        );
      } catch {
        /* actor may not be allowed to assign the ticket's department */
      }
    }
  }

  const now = new Date();
  const terminal = status === "done" || status === "cancelled";
  const [row] = await db
    .insert(tasks)
    .values({
      tenantId: actor.tenantId,
      title,
      description,
      status,
      priority,
      caseType,
      ticketId: ticket?.id ?? null,
      customerId: customer?.id ?? null,
      companyId: company?.id ?? null,
      assigneeId: assignee?.id ?? null,
      departmentId: department?.id ?? null,
      groupId: group?.id ?? null,
      checklist,
      dueAt,
      completedAt: terminal ? now : null,
      completedBy: terminal ? actor.userId : null,
      createdBy: actor.userId,
      updatedBy: actor.userId,
    })
    .returning();
  if (!row) throw new ServiceError(500, "Could not create task");

  await addSystemComments(actor.tenantId, row.id, actor, [
    `created this task${ticket ? ` (linked to ticket #${ticket.number})` : ""}`,
  ]);
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "task.created",
    entityType: "task",
    entityId: row.id,
    details: {
      title,
      status,
      priority,
      caseType,
      assigneeId: assignee?.id ?? null,
      departmentId: department?.id ?? null,
      ticketId: ticket?.id ?? null,
    },
  });
  await addLinkedTicketEvent(actor, row, `created task "${title}"`);

  const stakeholders = await taskStakeholderIds(actor.tenantId, row);
  const assignmentText = assignee
    ? ` and assigned it to ${assignee.name}`
    : row.groupId || row.departmentId
      ? " for your team"
      : "";
  await notifyTask(
    actor.tenantId,
    stakeholders,
    {
      title: `New task: ${title}`,
      body: `${actor.name} created this task${assignmentText}${
        dueAt
          ? `, due ${dueAt.toLocaleDateString("en-NG", { day: "numeric", month: "short" })}`
          : ""
      }.`,
      link: taskLink(row.id),
    },
    actor.userId,
  );

  return hydrateTask(actor, row.id);
}

/** Update a task. */
export async function updateTask(
  actor: Actor,
  id: string,
  input: UpdateTaskInput,
): Promise<TaskView> {
  const existing = await loadVisibleTask(actor, id);
  assertCanManage(actor, existing);

  const patch: Partial<typeof tasks.$inferInsert> = {
    updatedAt: new Date(),
    updatedBy: actor.userId,
  };
  const changes: string[] = [];
  let nextTitle = existing.title;
  let nextAssigneeName: string | null = null;
  let nextAssigneeId: string | null | undefined;
  let nextDepartmentId: string | null | undefined;
  let nextGroupId: string | null | undefined;
  let nextTicketId: string | null | undefined;
  let completedNow = false;
  let reopened = false;

  if (input.title !== undefined) {
    const title = cleanTitle(input.title);
    if (title !== existing.title) {
      patch.title = title;
      nextTitle = title;
      changes.push("renamed this task");
    }
  }
  if (input.description !== undefined)
    patch.description = cleanDescription(input.description);
  if (input.priority !== undefined) {
    const priority = cleanPriority(input.priority, existing.priority as TaskPriority);
    if (priority !== existing.priority) {
      patch.priority = priority;
      changes.push(`changed priority from ${existing.priority} to ${priority}`);
    }
  }
  if (input.status !== undefined) {
    const status = cleanStatus(input.status, existing.status as TaskStatus);
    if (status !== existing.status) {
      patch.status = status;
      changes.push(`changed status from ${existing.status} to ${status}`);
      const wasTerminal =
        existing.status === "done" || existing.status === "cancelled";
      const isTerminal = status === "done" || status === "cancelled";
      if (isTerminal && !wasTerminal) {
        patch.completedAt = new Date();
        patch.completedBy = actor.userId;
        completedNow = true;
      } else if (!isTerminal && wasTerminal) {
        patch.completedAt = null;
        patch.completedBy = null;
        reopened = true;
      } else if (isTerminal) {
        patch.completedAt = existing.completedAt ?? new Date();
        patch.completedBy = existing.completedBy ?? actor.userId;
      }
    }
  }
  if (input.caseType !== undefined) {
    const caseType = cleanCaseType(input.caseType, existing.caseType as TaskCaseType);
    if (caseType !== existing.caseType) {
      patch.caseType = caseType;
      changes.push(`changed case type from ${existing.caseType} to ${caseType}`);
    }
  }
  if (input.dueAt !== undefined) {
    const dueAt = cleanDueAt(input.dueAt);
    const prev = existing.dueAt ? new Date(existing.dueAt).toISOString() : null;
    const next = dueAt ? dueAt.toISOString() : null;
    if (prev !== next) {
      patch.dueAt = dueAt;
      changes.push(
        dueAt
          ? `set due date to ${dueAt.toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" })}`
          : "cleared the due date",
      );
    }
  }
  if (input.assigneeId !== undefined) {
    const assignee = await cleanAssignee(actor.tenantId, input.assigneeId);
    nextAssigneeId = assignee?.id ?? null;
    nextAssigneeName = assignee?.name ?? null;
    if ((assignee?.id ?? null) !== existing.assigneeId) {
      patch.assigneeId = assignee?.id ?? null;
      changes.push(
        assignee ? `assigned this task to ${assignee.name}` : "unassigned this task",
      );
    }
  }
  if (input.departmentId !== undefined) {
    const department = await cleanDepartment(
      actor,
      input.departmentId,
      "task.manage",
    );
    nextDepartmentId = department?.id ?? null;
    if ((department?.id ?? null) !== existing.departmentId) {
      patch.departmentId = department?.id ?? null;
      changes.push(
        department
          ? `moved this task to ${department.name}`
          : "cleared the department",
      );
    }
  }
  if (input.groupId !== undefined) {
    const effectiveDept =
      nextDepartmentId !== undefined ? nextDepartmentId : existing.departmentId;
    const group = await cleanGroup(
      actor,
      input.groupId,
      "task.manage",
      effectiveDept,
    );
    nextGroupId = group?.id ?? null;
    if ((group?.id ?? null) !== existing.groupId) {
      patch.groupId = group?.id ?? null;
      changes.push(
        group ? `assigned this task to group ${group.name}` : "cleared the group",
      );
      if (group && nextDepartmentId === undefined && !existing.departmentId && group.departmentId) {
        const dept = await cleanDepartment(actor, group.departmentId, "task.manage");
        patch.departmentId = dept?.id ?? null;
        nextDepartmentId = dept?.id ?? null;
      }
    }
  }
  if (input.ticketId !== undefined) {
    const ticket = await cleanTicket(actor, input.ticketId);
    nextTicketId = ticket?.id ?? null;
    if ((ticket?.id ?? null) !== existing.ticketId) {
      patch.ticketId = ticket?.id ?? null;
      changes.push(
        ticket ? `linked this task to ticket #${ticket.number}` : "unlinked the ticket",
      );
    }
  }
  if (input.customerId !== undefined) {
    const customer = await cleanCustomer(actor.tenantId, input.customerId);
    if ((customer?.id ?? null) !== existing.customerId) {
      patch.customerId = customer?.id ?? null;
      changes.push(
        customer ? `linked this task to ${customer.name}` : "unlinked the customer",
      );
    }
  }
  if (input.companyId !== undefined) {
    const company = await cleanCompany(actor.tenantId, input.companyId);
    if ((company?.id ?? null) !== existing.companyId) {
      patch.companyId = company?.id ?? null;
      changes.push(
        company ? `linked this task to ${company.name}` : "unlinked the company",
      );
    }
  }
  if (input.checklist !== undefined) {
    patch.checklist = cleanChecklist(input.checklist);
  }

  const [row] = await db
    .update(tasks)
    .set(patch)
    .where(and(eq(tasks.id, existing.id), eq(tasks.tenantId, actor.tenantId)))
    .returning();
  if (!row) throw new ServiceError(404, "Task not found");

  if (changes.length)
    await addSystemComments(actor.tenantId, row.id, actor, changes);
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "task.updated",
    entityType: "task",
    entityId: row.id,
    details: { changes },
  });

  if (row.ticketId) {
    if (reopened)
      await addLinkedTicketEvent(actor, row, `reopened task "${row.title}"`);
    if (completedNow && row.status === "done")
      await addLinkedTicketEvent(actor, row, `completed task "${row.title}"`);
    else if (changes.some((c) => c.startsWith("changed status")))
      await addLinkedTicketEvent(
        actor,
        row,
        `moved task "${row.title}" to ${row.status}`,
      );
    if (input.assigneeId !== undefined && (nextAssigneeId ?? null) !== existing.assigneeId)
      await addLinkedTicketEvent(
        actor,
        row,
        nextAssigneeName
          ? `assigned task "${row.title}" to ${nextAssigneeName}`
          : `unassigned task "${row.title}"`,
      );
    if (input.ticketId !== undefined && (nextTicketId ?? null) !== existing.ticketId && row.ticketId)
      await addLinkedTicketEvent(actor, row, `linked task "${row.title}" to this ticket`);
  }

  // Notifications. In-app rows + live SSE push + email copies are all handled
  // by notifyUsers(); audience selection keeps self-actions quiet and avoids
  // sending two notifications to the same person for one update.
  const assigneeChanged =
    (row.assigneeId ?? null) !== (existing.assigneeId ?? null);
  const departmentChanged =
    (row.departmentId ?? null) !== (existing.departmentId ?? null);
  const groupChanged = (row.groupId ?? null) !== (existing.groupId ?? null);
  const statusChanged = row.status !== existing.status;
  const prevDue = existing.dueAt ? new Date(existing.dueAt).toISOString() : null;
  const nextDue = row.dueAt ? new Date(row.dueAt).toISOString() : null;
  const dueChanged = prevDue !== nextDue;
  const notified = new Set<string>();
  const dispatch = async (
    userIds: string[],
    title: string,
    body: string,
  ): Promise<void> => {
    const targets = [...new Set(userIds)].filter(
      (userId) => Boolean(userId) && userId !== actor.userId && !notified.has(userId),
    );
    if (!targets.length) return;
    for (const userId of targets) notified.add(userId);
    await notifyTask(
      actor.tenantId,
      targets,
      { title, body, link: taskLink(row.id) },
      actor.userId,
    );
  };

  if (assigneeChanged && row.assigneeId) {
    const dueText = row.dueAt
      ? ` Due ${row.dueAt.toLocaleDateString("en-NG", { day: "numeric", month: "short" })}.`
      : "";
    await dispatch(
      [row.assigneeId],
      `Task assigned: ${row.title}`,
      `${actor.name} assigned you this task.${dueText}`,
    );
  }
  if (
    assigneeChanged &&
    existing.assigneeId &&
    existing.assigneeId !== row.assigneeId
  ) {
    await dispatch(
      [existing.assigneeId],
      `Task reassigned: ${row.title}`,
      row.assigneeId
        ? `${actor.name} reassigned this task to ${nextAssigneeName ?? "another agent"}.`
        : `${actor.name} unassigned this task from you.`,
    );
  }

  // Everything else (status, priority, due date, title, links, team routing)
  // goes to the task's stakeholders as a single update notification.
  const activityChanges = changes.filter(
    (c) =>
      c !== "unassigned this task" &&
      !(
        c.startsWith("assigned this task to ") &&
        !c.startsWith("assigned this task to group ")
      ),
  );
  if (activityChanges.length || statusChanged || dueChanged) {
    let title = `Task updated: ${row.title}`;
    let baseBody = activityChanges.join("; ");
    if (statusChanged) {
      const oldLabel =
        TASK_STATUS_LABELS[existing.status as TaskStatus] ?? existing.status;
      const newLabel =
        TASK_STATUS_LABELS[row.status as TaskStatus] ?? row.status;
      if (completedNow && row.status === "done") {
        title = `Task completed: ${row.title}`;
        baseBody = "marked this task as completed";
      } else if (reopened) {
        title = `Task reopened: ${row.title}`;
        baseBody = `reopened this task (${newLabel})`;
      } else if (row.status === "cancelled") {
        title = `Task cancelled: ${row.title}`;
        baseBody = "cancelled this task";
      } else if (row.status === "blocked") {
        title = `Task blocked: ${row.title}`;
        baseBody = "marked this task as blocked";
      } else {
        title = `Task moved to ${newLabel}: ${row.title}`;
        baseBody = `changed status from ${oldLabel} to ${newLabel}`;
      }
      const extras = activityChanges.filter(
        (c) => !c.startsWith("changed status"),
      );
      if (extras.length) {
        baseBody = `${baseBody}; ${extras.join("; ")}`;
      }
    } else if (
      !row.assigneeId &&
      (departmentChanged || groupChanged)
    ) {
      const team = await taskTeamAudience(actor.tenantId, row);
      title = `Task assigned to ${team.label ?? "your team"}: ${row.title}`;
    }
    const targets = await taskStakeholderIds(actor.tenantId, row);
    await dispatch(targets, title, `${actor.name} ${baseBody || "updated this task"}.`);
  }

  return hydrateTask(actor, row.id);
}

/** Add a comment to a task and notify the task audience. */
export async function addTaskComment(
  actor: Actor,
  taskId: string,
  rawBody: unknown,
): Promise<TaskCommentView> {
  const row = await loadVisibleTask(actor, taskId);
  if (
    !hasPermission(actor, "task.manage") &&
    !hasPermission(actor, "task.create")
  )
    throw new ServiceError(403, "You cannot comment on this task");
  const body = typeof rawBody === "string" ? rawBody.trim() : "";
  if (!body) throw new ServiceError(400, "Comment is required");
  if (body.length > 4000)
    throw new ServiceError(400, "Comment is too long (max 4,000 characters)");

  const [comment] = await db
    .insert(taskComments)
    .values({
      tenantId: actor.tenantId,
      taskId: row.id,
      authorId: actor.userId,
      authorName: actor.name,
      body,
      isSystem: false,
    })
    .returning();
  if (!comment) throw new ServiceError(500, "Could not add comment");

  const targets = await taskStakeholderIds(actor.tenantId, row);
  await notifyTask(
    actor.tenantId,
    targets,
    {
      title: `New comment on task: ${row.title}`,
      body: `${actor.name}: ${body.slice(0, 140)}`,
      link: taskLink(row.id),
    },
    actor.userId,
  );
  await addLinkedTicketEvent(
    actor,
    row,
    `commented on task "${row.title}"`,
  );
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "task.commented",
    entityType: "task",
    entityId: row.id,
    details: { taskId: row.id },
  });
  return serializeComment(comment);
}

/** Delete a task (comments cascade). */
export async function deleteTask(actor: Actor, id: string): Promise<void> {
  const row = await loadVisibleTask(actor, id);
  assertCanDelete(actor, row);
  await db.delete(tasks).where(eq(tasks.id, row.id));
  await addLinkedTicketEvent(actor, row, `deleted task "${row.title}"`);
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "task.deleted",
    entityType: "task",
    entityId: row.id,
    details: { title: row.title, ticketId: row.ticketId },
  });
}
