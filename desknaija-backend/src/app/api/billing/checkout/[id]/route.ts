import { NextResponse } from "next/server";
import { errorResponse, guardTenantPermission } from "@/lib/authz/http";
import { billingActor, requireBillingFeature } from "@/lib/billing-http";
import { confirmCheckout, getCheckoutSession } from "@/lib/services/billing";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  const g = await guardTenantPermission("billing.view");
  if (!g.ok) return g.response;
  try {
    const denied = await requireBillingFeature(g.actor.tenantId);
    if (denied) return denied;
    const { id } = await params;
    return NextResponse.json({
      session: await getCheckoutSession(g.actor.tenantId, id),
    });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Simulated provider callback for the mock provider (dev/demo/self-serve UI). */
export async function POST(_req: Request, { params }: Params) {
  const g = await guardTenantPermission("billing.manage");
  if (!g.ok) return g.response;
  try {
    const denied = await requireBillingFeature(g.actor.tenantId);
    if (denied) return denied;
    const { id } = await params;
    const summary = await confirmCheckout(
      billingActor(g.actor),
      g.actor.tenantId,
      id,
    );
    return NextResponse.json({ summary });
  } catch (e) {
    return errorResponse(e);
  }
}
