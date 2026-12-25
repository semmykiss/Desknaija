import { NextResponse } from "next/server";
import { countOnlineAgents } from "@/lib/services/chat";
import { resolveTenantId, DEFAULT_TENANT_SLUG } from "@/lib/tenants";

// Public endpoint: the widget polls this to know whether agents are online.
// When agentsOnline === 0 the widget offers offline messaging instead.
export async function GET(req: Request) {
  const tenantId = await resolveTenantId(req.headers.get("x-desknija-tenant") ?? DEFAULT_TENANT_SLUG);
  if (!tenantId) return NextResponse.json({ error: "Unknown tenant" }, { status: 400 });

  const agentsOnline = await countOnlineAgents(tenantId);
  return NextResponse.json({ agentsOnline, online: agentsOnline > 0 });
}