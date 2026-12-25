import { NextResponse } from "next/server";
import {
  errorResponse,
  guardTenantPermission,
  readJson,
} from "@/lib/authz/http";
import { billingActor, requireBillingFeature } from "@/lib/billing-http";
import {
  cancelScheduledChange,
  cancelSubscription,
  changePlan,
  getBillingSummary,
  resumeSubscription,
  retrySubscriptionPayment,
} from "@/lib/services/billing";
import { ServiceError } from "@/lib/services/errors";

/**
 * Subscription actions:
 *   { action: "change", plan, billingCycle }  upgrade (prorated) or downgrade (period end)
 *   { action: "cancel" }                      cancel at period end (or immediately if past due)
 *   { action: "resume" }                      undo a scheduled cancellation
 *   { action: "cancel_change" }               clear a scheduled downgrade / cycle change
 *   { action: "retry_payment" }               retry the open invoice on a past-due subscription
 */
export async function POST(req: Request) {
  const g = await guardTenantPermission("billing.manage");
  if (!g.ok) return g.response;
  try {
    const denied = await requireBillingFeature(g.actor.tenantId);
    if (denied) return denied;
    const body = (await readJson(req)) ?? {};
    const action = typeof body.action === "string" ? body.action : "";
    const actor = billingActor(g.actor);

    switch (action) {
      case "change": {
        const result = await changePlan(actor, g.actor.tenantId, body);
        return NextResponse.json(result);
      }
      case "cancel": {
        const summary = await cancelSubscription(actor, g.actor.tenantId);
        return NextResponse.json({ summary });
      }
      case "resume": {
        const summary = await resumeSubscription(actor, g.actor.tenantId);
        return NextResponse.json({ summary });
      }
      case "cancel_change": {
        const summary = await cancelScheduledChange(actor, g.actor.tenantId);
        return NextResponse.json({ summary });
      }
      case "retry_payment": {
        const summary = await retrySubscriptionPayment(actor, g.actor.tenantId);
        return NextResponse.json({ summary });
      }
      default:
        throw new ServiceError(
          400,
          "Unknown action - use change, cancel, resume, cancel_change or retry_payment",
        );
    }
  } catch (e) {
    return errorResponse(e);
  }
}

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
