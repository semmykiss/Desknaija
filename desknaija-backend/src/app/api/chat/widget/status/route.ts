import { NextResponse } from "next/server";
import { countOnlineAgents } from "@/lib/services/chat";
import { isTenantBlocked } from "@/lib/services/licenses";
import { markActive } from "@/lib/chat-presence";
import { visitorPresenceKey } from "@/lib/chat-stream";
import { resolveTenantId, DEFAULT_TENANT_SLUG } from "@/lib/tenants";

// Public endpoint: the widget reads this on load and as a slow safety net;
// live availability changes arrive on /api/chat/widget/stream ("status").
// When agentsOnline === 0 the widget offers offline messaging instead.
export async function GET(req: Request) {
  const tenantId = await resolveTenantId(
    req.headers.get("x-desknija-tenant") ?? DEFAULT_TENANT_SLUG,
  );
  if (!tenantId)
    return NextResponse.json({ error: "Unknown tenant" }, { status: 400 });

  const sessionId = new URL(req.url).searchParams.get("sessionId");
  if (sessionId) markActive(visitorPresenceKey(tenantId, sessionId));

  // a suspended/cancelled/expired workspace serves the widget as offline.
  if (await isTenantBlocked(tenantId)) {
    return NextResponse.json({
      agentsOnline: 0,
      online: false,
      unavailable: true,
    });
  }

  const agentsOnline = await countOnlineAgents(tenantId);
  return NextResponse.json({ agentsOnline, online: agentsOnline > 0 });
}
