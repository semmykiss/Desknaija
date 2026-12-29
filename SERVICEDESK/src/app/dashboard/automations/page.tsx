import { requirePermission } from "@/lib/authz/actor";
import { listResources } from "@/lib/services/resources";
import { listAgentOptions } from "@/lib/services/tickets";
import { listDepartments } from "@/lib/services/rbac";
import { AutomationsManager } from "@/components/automations-manager";

export const dynamic = "force-dynamic";

export default async function AutomationsPage() {
  const actor = await requirePermission("automation.view");
  const tenantId = actor.tenantId;

  const [ruleRows, agentRows, teamRows, departmentRows] = await Promise.all([
    listResources("automation-rules", actor),
    listAgentOptions(tenantId),
    listResources("teams", actor),
    listDepartments(tenantId).catch(() => []),
  ]);

  return (
    <AutomationsManager
      rules={ruleRows.map((r: any) => ({
        id: r.id,
        name: r.name,
        description: r.description,
        event: r.event,
        conditions: r.conditions ?? [],
        actions: r.actions ?? [],
        active: r.active,
        position: r.position,
        runCount: r.runCount,
      }))}
      agents={agentRows.map((a) => ({ id: a.id, name: a.name }))}
      teams={teamRows.map((t: any) => ({
        id: t.id,
        name: t.name,
        departmentId: t.departmentId ?? null,
      }))}
      departments={departmentRows.map((d: any) => ({
        id: d.department?.id ?? d.id,
        name: d.department?.name ?? d.name,
      }))}
    />
  );
}
