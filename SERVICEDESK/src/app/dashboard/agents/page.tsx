import { requirePermission } from "@/lib/authz/actor";
import { hasTenantScope } from "@/lib/authz/policy";
import { listAgents } from "@/lib/services/tickets";
import {
  listGroups,
  listDepartments,
  listAgentModuleAccess,
} from "@/lib/services/rbac";
import { AgentsManager } from "@/components/agents-manager";

export const dynamic = "force-dynamic";

export default async function AgentsPage() {
  const actor = await requirePermission("user.view");
  const tenantId = actor.tenantId;

  const [agentRows, groupRows, deptRows, moduleAccess] = await Promise.all([
    listAgents(tenantId),
    listGroups(tenantId),
    listDepartments(tenantId),
    listAgentModuleAccess(tenantId),
  ]);

  const agents = agentRows.map((a) => ({
    id: a.id,
    name: a.name,
    email: a.email,
    role: a.role,
    title: a.title,
    availability: a.availability,
    openCount: a.openCount,
    resolvedCount: a.resolvedCount,
    moduleAccess: moduleAccess[a.id] ?? null,
  }));

  const teamsData = groupRows.map((g) => ({
    id: g.group.id,
    name: g.group.name,
    description: g.group.description,
    departmentId: g.group.departmentId,
    isActive: g.group.isActive,
    memberIds: g.memberIds,
  }));

  return (
    <AgentsManager
      agents={agents}
      teams={teamsData}
      departments={deptRows.map((d) => ({
        id: d.department.id,
        name: d.department.name,
        isActive: d.department.isActive,
      }))}
      currentUserId={actor.userId}
      canManageModules={hasTenantScope(actor, "user.manage")}
    />
  );
}
