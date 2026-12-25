/**
 * Shared HTTP helpers for the self-serve billing API.
 *
 * Tenant routes are gated twice: RBAC permission (billing.view/manage) and the
 * per-tenant `billing` feature flag (404 when the module is dark for workspace).
 */
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { isFeatureEnabled } from "@/lib/features";

export async function requireBillingFeature(
  tenantId: string,
): Promise<NextResponse | null> {
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant || !isFeatureEnabled("billing", tenant.settings)) {
    return NextResponse.json(
      { error: "Billing is not enabled for this workspace" },
      { status: 404 },
    );
  }
  return null;
}

export function billingActor(actor: {
  userId: string;
  name: string;
  email: string;
}) {
  return { userId: actor.userId, name: actor.name, email: actor.email };
}
