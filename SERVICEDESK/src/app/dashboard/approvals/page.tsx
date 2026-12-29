import Link from "next/link";
import { requirePermission } from "@/lib/authz/actor";
import { hasPermission } from "@/lib/authz/policy";
import { isFeatureEnabled } from "@/lib/features";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { listApprovalRequests } from "@/lib/services/approvals";
import { ApprovalsManager } from "@/components/approvals-manager";

export const dynamic = "force-dynamic";

export default async function ApprovalsPage() {
  const actor = await requirePermission("approval.view");
  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, actor.tenantId))
    .limit(1);
  const enabled = isFeatureEnabled("workflowBuilder", tenant?.settings);

  if (!enabled) {
    return (
      <div className="space-y-5">
        <h1 className="font-display text-[2rem] font-normal tracking-[-0.015em] text-foreground">Approvals</h1>
        <div className="rounded-xl border border-border bg-muted/40 p-6 text-sm text-muted-foreground">
          Approvals are not enabled for this workspace. Ask an admin to turn on
          the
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

  const approvals = await listApprovalRequests(actor, { limit: 200 });

  return (
    <ApprovalsManager
      approvals={approvals}
      canDecide={hasPermission(actor, "approval.decide")}
      currentUserId={actor.userId}
    />
  );
}
