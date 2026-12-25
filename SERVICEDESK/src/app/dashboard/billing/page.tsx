import { eq } from "drizzle-orm";
import { requirePermission } from "@/lib/authz/actor";
import { hasPermission, hasTenantScope } from "@/lib/authz/policy";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { isFeatureEnabled } from "@/lib/features";
import { getBillingSummary } from "@/lib/services/billing";
import { PageHeader } from "@/components/page-header";
import { BillingManager } from "@/components/billing-manager";

export const dynamic = "force-dynamic";

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ checkout?: string }>;
}) {
  const actor = await requirePermission("billing.view");
  const [tenant, query] = await Promise.all([
    db
      .select()
      .from(tenants)
      .where(eq(tenants.id, actor.tenantId))
      .limit(1)
      .then((r) => r[0]),
    searchParams,
  ]);

  if (!isFeatureEnabled("billing", tenant?.settings)) {
    return (
      <div className="space-y-5">
        <PageHeader
          title="Billing & plan"
          subtitle="Self-serve subscription, invoices and payment methods."
          icon={<span className="text-lg">₦</span>}
        />
        <div className="rounded-xl border border-border bg-muted/40 p-6 text-sm text-muted-foreground">
          Billing is not enabled for this workspace. Ask an admin to turn on the
          {""}
          <code className="rounded bg-muted px-1 py-0.5 text-xs">
            billing
          </code>{" "}
          module in Settings.
        </div>
      </div>
    );
  }

  const canManage =
    hasPermission(actor, "billing.manage") &&
    hasTenantScope(actor, "billing.manage");
  const summary = await getBillingSummary(actor.tenantId, new Date(), tenant);

  return (
    <BillingManager
      initial={summary}
      canManage={canManage}
      initialCheckoutId={query.checkout ?? null}
    />
  );
}
