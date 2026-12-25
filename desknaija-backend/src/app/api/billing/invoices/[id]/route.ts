import { NextResponse } from "next/server";
import { errorResponse, guardTenantPermission } from "@/lib/authz/http";
import { requireBillingFeature } from "@/lib/billing-http";
import { getInvoiceDetail } from "@/lib/services/billing";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  const g = await guardTenantPermission("billing.view");
  if (!g.ok) return g.response;
  try {
    const denied = await requireBillingFeature(g.actor.tenantId);
    if (denied) return denied;
    const { id } = await params;
    return NextResponse.json({
      invoice: await getInvoiceDetail(g.actor.tenantId, id),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
