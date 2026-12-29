/**
 * Server-side authorization for the silent Supervisor Monitor.
 *
 * Tickets are scoped with the normal assignment scope via `monitor.view`.
 * Live chats have no department/group column, so monitor chat visibility is
 * derived from the agents in the monitored groups/departments: a monitor may
 * observe conversations assigned to active members of their scoped teams /
 * departments. Restricted departments still require active membership.
 */
import { db } from "@/lib/db";
import {
  departments,
  teamMembers,
  teams,
  userDepartments,
  users,
} from "@/lib/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { hasPermission, hasTenantScope, type Actor } from "./policy";
import type { MonitorChatScope } from "@/lib/monitor-stream";

export type { MonitorChatScope };

function addUnique(target: Set<string>, values: string[]) {
  for (const value of values) target.add(value);
}

/**
 * Resolve which live-chat conversations a monitor may observe. Returns
 * `{ all: true }` for tenant-scoped `monitor.view`; otherwise the set of
 * assignee ids whose conversations fall inside the monitored groups/departments.
 * A scoped monitor with no matching active agents gets an empty scope.
 */
export async function monitorChatScope(actor: Actor): Promise<MonitorChatScope> {
  if (!hasPermission(actor, "monitor.view")) {
    return { all: false, assigneeIds: [] };
  }
  if (hasTenantScope(actor, "monitor.view")) {
    return { all: true, assigneeIds: [] };
  }

  const groupScopeIds = new Set<string>();
  const departmentScopeIds = new Set<string>();
  let ownScope = false;

  for (const assignment of actor.assignments) {
    if (!assignment.permissions.includes("monitor.view")) continue;
    if (assignment.scopeType === "own") {
      ownScope = true;
    } else if (assignment.scopeType === "group" && assignment.scopeId) {
      groupScopeIds.add(assignment.scopeId);
    } else if (assignment.scopeType === "department" && assignment.scopeId) {
      departmentScopeIds.add(assignment.scopeId);
    }
  }

  const assigneeIds = new Set<string>();
  if (ownScope) assigneeIds.add(actor.userId);

  if (groupScopeIds.size > 0) {
    const groupRows = await db
      .select({
        id: teams.id,
        departmentId: teams.departmentId,
        departmentRestricted: departments.isRestricted,
      })
      .from(teams)
      .leftJoin(departments, eq(departments.id, teams.departmentId))
      .where(
        and(
          eq(teams.tenantId, actor.tenantId),
          eq(teams.isActive, true),
          inArray(teams.id, [...groupScopeIds]),
        ),
      );
    const allowedGroupIds = groupRows
      .filter(
        (g) =>
          g.departmentRestricted !== true ||
          (g.departmentId !== null &&
            actor.departmentIds.includes(g.departmentId)),
      )
      .map((g) => g.id);
    if (allowedGroupIds.length > 0) {
      const memberRows = await db
        .select({ userId: teamMembers.userId })
        .from(teamMembers)
        .innerJoin(users, eq(users.id, teamMembers.userId))
        .where(
          and(
            eq(teamMembers.tenantId, actor.tenantId),
            eq(teamMembers.isActive, true),
            inArray(teamMembers.teamId, allowedGroupIds),
            eq(users.isActive, true),
          ),
        );
      addUnique(
        assigneeIds,
        memberRows.map((m) => m.userId),
      );
    }
  }

  if (departmentScopeIds.size > 0) {
    const departmentRows = await db
      .select({ id: departments.id, isRestricted: departments.isRestricted })
      .from(departments)
      .where(
        and(
          eq(departments.tenantId, actor.tenantId),
          eq(departments.isActive, true),
          inArray(departments.id, [...departmentScopeIds]),
        ),
      );
    const allowedDepartmentIds = departmentRows
      .filter(
        (d) => d.isRestricted !== true || actor.departmentIds.includes(d.id),
      )
      .map((d) => d.id);
    if (allowedDepartmentIds.length > 0) {
      const memberRows = await db
        .select({ userId: userDepartments.userId })
        .from(userDepartments)
        .innerJoin(users, eq(users.id, userDepartments.userId))
        .where(
          and(
            eq(userDepartments.tenantId, actor.tenantId),
            eq(userDepartments.isActive, true),
            inArray(userDepartments.departmentId, allowedDepartmentIds),
            eq(users.isActive, true),
          ),
        );
      addUnique(
        assigneeIds,
        memberRows.map((m) => m.userId),
      );

      const departmentTeams = await db
        .select({ id: teams.id })
        .from(teams)
        .where(
          and(
            eq(teams.tenantId, actor.tenantId),
            eq(teams.isActive, true),
            inArray(teams.departmentId, allowedDepartmentIds),
          ),
        );
      const departmentTeamIds = departmentTeams.map((t) => t.id);
      if (departmentTeamIds.length > 0) {
        const teamMemberRows = await db
          .select({ userId: teamMembers.userId })
          .from(teamMembers)
          .innerJoin(users, eq(users.id, teamMembers.userId))
          .where(
            and(
              eq(teamMembers.tenantId, actor.tenantId),
              eq(teamMembers.isActive, true),
              inArray(teamMembers.teamId, departmentTeamIds),
              eq(users.isActive, true),
            ),
          );
        addUnique(
          assigneeIds,
          teamMemberRows.map((m) => m.userId),
        );
      }
    }
  }

  return { all: false, assigneeIds: [...assigneeIds] };
}

export async function canMonitorConversation(
  actor: Actor,
  conversation: { assigneeId: string | null },
): Promise<boolean> {
  const scope = await monitorChatScope(actor);
  if (scope.all) return true;
  return (
    conversation.assigneeId !== null &&
    scope.assigneeIds.includes(conversation.assigneeId)
  );
}
