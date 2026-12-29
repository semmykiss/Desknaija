import Link from "next/link";
import { requirePermission } from "@/lib/authz/actor";
import { hasPermission, hasTenantScope } from "@/lib/authz/policy";
import { isFeatureEnabled } from "@/lib/features";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import {
  listRoutingRules,
  listRoutingDecisions,
  getRoutingSettings,
} from "@/lib/services/chat-routing";
import { listDepartments } from "@/lib/services/rbac";
import { listGroups } from "@/lib/services/rbac";
import { ChatRoutingManager } from "@/components/chat-routing-manager";

export const dynamic = "force-dynamic";

export default async function ChatRoutingPage() {
  const actor = await requirePermission("chat.view");
  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, actor.tenantId))
    .limit(1);
  const enabled = isFeatureEnabled("chatRouting", tenant?.settings);

  if (!enabled) {
    return (
      <div className="space-y-5">
        <h1 className="font-display text-[2rem] font-normal tracking-[-0.015em] text-foreground">Chat routing</h1>
        <div className="rounded-xl border border-border bg-muted/40 p-6 text-sm text-muted-foreground">
          Chat routing is not enabled for this workspace. Ask an admin to turn
          on the{""}
          <code className="mx-1 rounded bg-muted px-1.5 py-0.5 text-foreground">
            chatRouting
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

  const canManage =
    hasPermission(actor, "chat.manage") && hasTenantScope(actor, "chat.manage");
  const [rules, decisions, departments, groups, routingSettings] =
    await Promise.all([
      listRoutingRules(actor.tenantId),
      listRoutingDecisions(actor.tenantId, 100),
      listDepartments(actor.tenantId),
      listGroups(actor.tenantId),
      getRoutingSettings(actor.tenantId),
    ]);

  return (
    <ChatRoutingManager
      rules={rules}
      decisions={decisions}
      autoAssignUnmatched={routingSettings.autoAssignUnmatched}
      departments={departments
        .filter((d) => d.department.isActive)
        .map((d) => ({ id: d.department.id, name: d.department.name }))}
      groups={groups
        .filter((g) => g.group.isActive)
        .map((g) => ({
          id: g.group.id,
          name: g.group.name,
          departmentId: g.group.departmentId ?? null,
        }))}
      canManage={canManage}
    />
  );
}
