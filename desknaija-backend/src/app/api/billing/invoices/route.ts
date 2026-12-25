import { NextResponse } from "next/server";
import { errorResponse, guardTenantPermission } from "@/lib/authz/http";
import { requireBillingFeature } from "@/lib/billing-http";
import { listInvoices } from "@/lib/services/billing";

export async function GET(req: Request) {
  const g = await guardTenantPermission("billing.view");
  if (!g.ok) return g.response;
  try {
    const denied = await requireBillingFeature(g.actor.tenantId);
    if (denied) return denied;
    const limitRaw = Number(new URL(req.url).searchParams.get("limit") ?? 50);
    const invoices = await listInvoices(
      g.actor.tenantId,
      Number.isFinite(limitRaw) ? limitRaw : 50,
    );
    return NextResponse.json({ invoices });
  } catch (e) {
    return errorResponse(e);
  }
}
