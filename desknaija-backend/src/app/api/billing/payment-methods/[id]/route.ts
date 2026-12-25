import { NextResponse } from "next/server";
import { errorResponse, guardTenantPermission } from "@/lib/authz/http";
import { billingActor, requireBillingFeature } from "@/lib/billing-http";
import { removePaymentMethod } from "@/lib/services/billing";

type Params = { params: Promise<{ id: string }> };

export async function DELETE(_req: Request, { params }: Params) {
  const g = await guardTenantPermission("billing.manage");
  if (!g.ok) return g.response;
  try {
    const denied = await requireBillingFeature(g.actor.tenantId);
    if (denied) return denied;
    const { id } = await params;
    const paymentMethods = await removePaymentMethod(
      billingActor(g.actor),
      g.actor.tenantId,
      id,
    );
    return NextResponse.json({ paymentMethods });
  } catch (e) {
    return errorResponse(e);
  }
}
