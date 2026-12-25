import { requirePermission } from "@/lib/authz/actor";
import { listResources } from "@/lib/services/resources";
import { listAgentOptions } from "@/lib/services/tickets";
import { CannedManager } from "@/components/canned-manager";

export const dynamic = "force-dynamic";

export default async function CannedPage() {
  const actor = await requirePermission("canned.view");
  const tenantId = actor.tenantId;
  const [canned, macroRows, agentRows, teamRows] = await Promise.all([
    listResources("canned-replies", actor),
    listResources("macros", actor),
    listAgentOptions(tenantId),
    listResources("teams", actor),
  ]);

  return (
    <CannedManager
      canned={canned.map((c: any) => ({
        id: c.id,
        title: c.title,
        shortcut: c.shortcut,
        category: c.category,
        body: c.body,
        departmentId: c.departmentId ?? null,
        groupId: c.groupId ?? null,
      }))}
      macros={macroRows.map((m: any) => ({
        id: m.id,
        name: m.name,
        description: m.description,
        body: m.body,
        actions: m.actions ?? [],
        useCount: m.useCount,
        departmentId: m.departmentId ?? null,
        groupId: m.groupId ?? null,
      }))}
      agents={agentRows.map((a) => ({ id: a.id, name: a.name }))}
      teams={teamRows.map((t: any) => ({
        id: t.id,
        name: t.name,
        departmentId: t.departmentId ?? null,
      }))}
    />
  );
}
