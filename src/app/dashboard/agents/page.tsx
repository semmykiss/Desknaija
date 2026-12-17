import { requirePermission } from "@/lib/authz/actor";
import { listAgents } from "@/lib/services/tickets";
import { listGroups, listDepartments } from "@/lib/services/rbac";
import { AgentsManager } from "@/components/agents-manager";

export const dynamic = "force-dynamic";

export default async function AgentsPage() {
  const actor = await requirePermission("user.view");
  const tenantId = actor.tenantId;

  const [agentRows, groupRows, deptRows] = await Promise.all([
    listAgents(tenantId),
    listGroups(tenantId),
    listDepartments(tenantId),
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
      departments={deptRows.map((d) => ({ id: d.department.id, name: d.department.name, isActive: d.department.isActive }))}
      currentUserId={actor.userId}
    />
  );
}
