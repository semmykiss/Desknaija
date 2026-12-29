import { NextResponse } from "next/server";
import { errorResponse, guardPermission } from "@/lib/authz/http";
import { getWhatsAppReportSummary } from "@/lib/services/whatsapp-reports";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Tenant WhatsApp activity summary (company admins/supervisors). */
export async function GET(req: Request) {
  const guard = await guardPermission("channel.view");
  if (!guard.ok) return guard.response;
  try {
    const daysParam = Number(
      new URL(req.url).searchParams.get("days") ?? "30",
    );
    const days = Number.isFinite(daysParam) ? daysParam : 30;
    const summary = await getWhatsAppReportSummary(guard.actor.tenantId, {
      days,
    });
    return NextResponse.json(summary);
  } catch (e) {
    return errorResponse(e);
  }
}
