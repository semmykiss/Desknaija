import Link from "next/link";
import { requirePermission } from "@/lib/authz/actor";
import { hasPermission } from "@/lib/authz/policy";
import { isFeatureEnabled } from "@/lib/features";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { listWorkflows, listWorkflowRuns } from "@/lib/services/workflows";
import { listAgentOptions } from "@/lib/services/tickets";
import { listResources } from "@/lib/services/resources";
import { listDepartments } from "@/lib/services/rbac";
import { WorkflowsManager } from "@/components/workflows-manager";

export const dynamic = "force-dynamic";

export default async function WorkflowsPage() {
  const actor = await requirePermission("workflow.view");
  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, actor.tenantId))
    .limit(1);
  const enabled = isFeatureEnabled("workflowBuilder", tenant?.settings);

  if (!enabled) {
    return (
      <div className="space-y-5">
        <h1 className="font-display text-[2rem] font-normal tracking-[-0.015em] text-foreground">Workflows</h1>
        <div className="rounded-xl border border-border bg-muted/40 p-6 text-sm text-muted-foreground">
          The workflow builder is not enabled for this workspace. Ask an admin
          to turn on the
          <code className="mx-1 rounded bg-muted px-1.5 py-0.5 text-foreground">
            workflowBuilder
          </code>
          feature flag in{""}
          <Link
            href="/dashboard/settings"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            Settings → Modules
          </Link>
          .
        </div>
      </div>
    );
  }

  const canManage = hasPermission(actor, "workflow.manage");
  const [workflows, runs, agentRows, teamRows, departmentRows] =
    await Promise.all([
      listWorkflows(actor),
      listWorkflowRuns(actor, { limit: 50 }),
      listAgentOptions(actor.tenantId),
      listResources("teams", actor),
      listDepartments(actor.tenantId),
    ]);

  return (
    <WorkflowsManager
      workflows={workflows}
      runs={runs}
      agents={agentRows.map((a) => ({ id: a.id, name: a.name }))}
      teams={(teamRows as any[]).map((t) => ({
        id: t.id,
        name: t.name,
        departmentId: t.departmentId ?? null,
      }))}
      departments={departmentRows
        .filter((d) => d.department.isActive)
        .map((d) => ({ id: d.department.id, name: d.department.name }))}
      canManage={canManage}
    />
  );
}
