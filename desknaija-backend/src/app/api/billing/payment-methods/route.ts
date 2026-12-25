import { NextResponse } from "next/server";
import {
  errorResponse,
  guardTenantPermission,
  readJson,
} from "@/lib/authz/http";
import { billingActor, requireBillingFeature } from "@/lib/billing-http";
import { addPaymentMethod, getBillingSummary } from "@/lib/services/billing";

export async function GET() {
  const g = await guardTenantPermission("billing.view");
  if (!g.ok) return g.response;
  try {
    const denied = await requireBillingFeature(g.actor.tenantId);
    if (denied) return denied;
    const summary = await getBillingSummary(g.actor.tenantId);
    return NextResponse.json({ paymentMethods: summary.paymentMethods });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(req: Request) {
  const g = await guardTenantPermission("billing.manage");
  if (!g.ok) return g.response;
  try {
    const denied = await requireBillingFeature(g.actor.tenantId);
    if (denied) return denied;
    const paymentMethods = await addPaymentMethod(
      billingActor(g.actor),
      g.actor.tenantId,
      await readJson(req),
    );
    return NextResponse.json({ paymentMethods }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
