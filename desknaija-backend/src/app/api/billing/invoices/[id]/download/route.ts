import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { errorResponse, guardTenantPermission } from "@/lib/authz/http";
import { requireBillingFeature } from "@/lib/billing-http";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { getInvoiceDetail } from "@/lib/services/billing";
import { renderInvoiceHtml } from "@/lib/billing-invoice-html";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  const g = await guardTenantPermission("billing.view");
  if (!g.ok) return g.response;
  try {
    const denied = await requireBillingFeature(g.actor.tenantId);
    if (denied) return denied;
    const { id } = await params;
    const invoice = await getInvoiceDetail(g.actor.tenantId, id);
    const [tenant] = await db
      .select({ name: tenants.name })
      .from(tenants)
      .where(eq(tenants.id, g.actor.tenantId))
      .limit(1);
    const html = renderInvoiceHtml(invoice, tenant?.name ?? "Workspace");
    return new NextResponse(html, {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "content-disposition": `inline; filename="${invoice.number}.html"`,
        "cache-control": "no-store",
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
