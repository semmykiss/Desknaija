import { NextResponse } from "next/server";
import {
  errorResponse,
  guardTenantPermission,
  readJson,
} from "@/lib/authz/http";
import { billingActor, requireBillingFeature } from "@/lib/billing-http";
import { createCheckout } from "@/lib/services/billing";

export async function POST(req: Request) {
  const g = await guardTenantPermission("billing.manage");
  if (!g.ok) return g.response;
  try {
    const denied = await requireBillingFeature(g.actor.tenantId);
    if (denied) return denied;
    const session = await createCheckout(
      billingActor(g.actor),
      g.actor.tenantId,
      await readJson(req),
    );
    return NextResponse.json(
      { session, checkoutUrl: session.checkoutUrl },
      { status: 201 },
    );
  } catch (e) {
    return errorResponse(e);
  }
}
