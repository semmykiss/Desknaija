import { requirePermission } from "@/lib/authz/actor";
import { hasPermission, hasTenantScope } from "@/lib/authz/policy";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { WorkspaceStudio } from "@/components/workspace-studio";
import { StatusManager } from "@/components/status-manager";
import {
  getWorkspaceCustomization,
  workspacePresets,
} from "@/lib/services/workspace-studio";
import { listTicketStatuses } from "@/lib/services/ticket-statuses";

export const dynamic = "force-dynamic";

export default async function WorkspacePage() {
  const actor = await requirePermission("settings.view");
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, actor.tenantId))
    .limit(1);
  const canManage =
    hasPermission(actor, "customize.manage") &&
    hasTenantScope(actor, "customize.manage");

  const [presets, customization, statuses] = await Promise.all([
    Promise.resolve(workspacePresets()),
    Promise.resolve(getWorkspaceCustomization(tenant?.settings)),
    listTicketStatuses(actor.tenantId),
  ]);

  return (
    <div className="space-y-6">
      <WorkspaceStudio
        presets={presets}
        initialCustomization={customization}
        canManage={canManage}
      />
      <StatusManager initialStatuses={statuses} canManage={canManage} />
    </div>
  );
}
