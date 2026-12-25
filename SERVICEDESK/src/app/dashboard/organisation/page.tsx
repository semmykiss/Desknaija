import { redirect } from "next/navigation";
import { requireActor } from "@/lib/authz/actor";
import {
  hasPermission,
  hasTenantScope,
  coveredDepartments,
  canViewScoped,
} from "@/lib/authz/policy";
import {
  listDepartments,
  listGroups,
  listRoles,
  listAssignments,
  listAudit,
} from "@/lib/services/rbac";
import { listResources } from "@/lib/services/resources";
import { isFeatureEnabled } from "@/lib/features";
import { db } from "@/lib/db";
import { users, userDepartments, tenants } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { PERMISSIONS, PERMISSION_CODES } from "@/lib/authz/permissions";
import { OrganisationManager } from "@/components/organisation-manager";

export const dynamic = "force-dynamic";

export default async function OrganisationPage() {
  const actor = await requireActor();

  const canDeptView = hasPermission(actor, "department.view");
  const canGroupView = hasPermission(actor, "group.view");
  const canUserView = hasPermission(actor, "user.view");
  const canRoleView = hasPermission(actor, "role.view");
  const canAuditView = hasPermission(actor, "audit.view");
  const canViewTickets = hasPermission(actor, "ticket.view");
  if (
    !canDeptView &&
    !canGroupView &&
    !canUserView &&
    !canRoleView &&
    !canAuditView &&
    !canViewTickets
  ) {
    redirect("/dashboard?denied=organisation");
  }

  // Department memberships for the member editor.
  const [
    tenantRows,
    deptRows,
    groupRows,
    memberRows,
    roleRows,
    assignmentRows,
    auditRows,
    typeRows,
    fieldRows,
    deptMemberRows,
  ] = await Promise.all([
    db
      .select({ settings: tenants.settings })
      .from(tenants)
      .where(eq(tenants.id, actor.tenantId))
      .limit(1),
    canDeptView ? listDepartments(actor.tenantId) : Promise.resolve([]),
    canGroupView ? listGroups(actor.tenantId) : Promise.resolve([]),
    canUserView
      ? db
          .select({
            id: users.id,
            name: users.name,
            email: users.email,
            role: users.role,
            title: users.title,
            availability: users.availability,
            isActive: users.isActive,
            deactivatedAt: users.deactivatedAt,
          })
          .from(users)
          .where(eq(users.tenantId, actor.tenantId))
          .orderBy(users.name)
      : Promise.resolve([]),
    canRoleView ? listRoles(actor.tenantId) : Promise.resolve([]),
    canRoleView ? listAssignments(actor.tenantId, actor) : Promise.resolve([]),
    canAuditView && hasTenantScope(actor, "audit.view")
      ? listAudit(actor.tenantId, 100)
      : Promise.resolve([]),
    canViewTickets
      ? listResources("ticket-types", actor)
      : Promise.resolve([]),
    canViewTickets
      ? listResources("custom-fields", actor)
      : Promise.resolve([]),
    canDeptView && canUserView
      ? db
          .select({
            departmentId: userDepartments.departmentId,
            userId: userDepartments.userId,
          })
          .from(userDepartments)
          .where(
            and(
              eq(userDepartments.tenantId, actor.tenantId),
              eq(userDepartments.isActive, true),
            ),
          )
      : Promise.resolve([]),
  ]);
  const tenantRow = tenantRows[0];
  const fieldsEnabled = isFeatureEnabled("customFields", tenantRow?.settings);

  const coveredDept = coveredDepartments(actor, "department.view");
  const departments = deptRows
    .filter(
      (d) =>
        coveredDept.all ||
        coveredDept.ids.includes(d.department.id) ||
        actor.departmentIds.includes(d.department.id),
    )
    .map((d) => ({
      id: d.department.id,
      name: d.department.name,
      slug: d.department.slug,
      description: d.department.description,
      isRestricted: d.department.isRestricted,
      isActive: d.department.isActive,
      memberCount: Number(d.memberCount),
      groupCount: Number(d.groupCount),
      ticketCount: Number(d.ticketCount),
    }));

  const groups = groupRows
    .filter((g) =>
      canViewScoped(actor, "group.view", {
        departmentId: g.group.departmentId ?? null,
        groupId: g.group.id,
      }),
    )
    .map((g) => ({
      id: g.group.id,
      name: g.group.name,
      description: g.group.description,
      departmentId: g.group.departmentId ?? null,
      departmentName: g.departmentName ?? null,
      isActive: g.group.isActive,
      memberIds: g.memberIds,
      ticketCount: Number(g.ticketCount),
    }));

  const departmentMembers: Record<string, string[]> = {};
  for (const row of deptMemberRows) {
    (departmentMembers[row.departmentId] ??= []).push(row.userId);
  }

  return (
    <OrganisationManager
      permissions={{
        departmentView: canDeptView,
        departmentManage:
          hasTenantScope(actor, "department.manage") ||
          hasPermission(actor, "department.manage"),
        canCreateDepartment: hasTenantScope(actor, "department.manage"),
        groupView: canGroupView,
        groupManage: hasPermission(actor, "group.manage"),
        userView: canUserView,
        userManage: hasTenantScope(actor, "user.manage"),
        roleView: canRoleView,
        roleManage: hasTenantScope(actor, "role.manage"),
        auditView: canAuditView && hasTenantScope(actor, "audit.view"),
        taxonomyEnabled: fieldsEnabled && canViewTickets,
        canManageFields:
          fieldsEnabled && hasPermission(actor, "category.manage"),
      }}
      currentUserId={actor.userId}
      ticketTypes={typeRows as any[]}
      customFields={fieldRows as any[]}
      departments={departments}
      departmentMembers={departmentMembers}
      groups={groups}
      members={memberRows.map((m) => ({
        ...m,
        departmentIds: Object.entries(departmentMembers)
          .filter(([, ids]) => ids.includes(m.id))
          .map(([deptId]) => deptId),
        deactivatedAt: m.deactivatedAt
          ? new Date(m.deactivatedAt).toISOString()
          : null,
      }))}
      roles={roleRows}
      assignments={assignmentRows.map((a) => ({
        ...a,
        createdAt: new Date(a.createdAt).toISOString(),
      }))}
      permissionCatalogue={PERMISSION_CODES.map((code) => ({
        code,
        ...PERMISSIONS[code],
      }))}
      audit={auditRows.map((a) => ({
        id: a.id,
        action: a.action,
        entityType: a.entityType,
        entityId: a.entityId,
        actorName: a.actorName,
        details: a.details,
        createdAt: new Date(a.createdAt).toISOString(),
      }))}
    />
  );
}
