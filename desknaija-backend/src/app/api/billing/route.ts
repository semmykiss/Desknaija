import { NextResponse } from "next/server";
import { errorResponse, guardTenantPermission } from "@/lib/authz/http";
import { requireBillingFeature } from "@/lib/billing-http";
import { getBillingSummary } from "@/lib/services/billing";

export async function GET() {
  const g = await guardTenantPermission("billing.view");
  if (!g.ok) return g.response;
  try {
    const denied = await requireBillingFeature(g.actor.tenantId);
    if (denied) return denied;
    return NextResponse.json(await getBillingSummary(g.actor.tenantId));
  } catch (e) {
    return errorResponse(e);
  }
}
