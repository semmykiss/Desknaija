import { NextResponse } from "next/server";
import { markActive, markTyping } from "@/lib/chat-presence";
import { publishConversation, publishInbox } from "@/lib/chat-events";
import { visitorPresenceKey } from "@/lib/chat-stream";
import { getConversation } from "@/lib/services/chat";
import { resolveTenantId, DEFAULT_TENANT_SLUG } from "@/lib/tenants";

// Public (widget) endpoint: visitor signals they are typing.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const tenantId = await resolveTenantId(
    req.headers.get("x-desknija-tenant") ?? DEFAULT_TENANT_SLUG,
  );
  if (!tenantId)
    return NextResponse.json({ error: "Unknown tenant" }, { status: 400 });

  const { id } = await params;
  let sessionId = "";
  try {
    const body = await req.json();
    sessionId = typeof body?.sessionId === "string" ? body.sessionId : "";
  } catch {
    /* no body - treat as a lightweight ping */
  }
  if (!sessionId)
    return NextResponse.json({ error: "sessionId required" }, { status: 400 });

  markTyping(id, "visitor");
  markActive(visitorPresenceKey(tenantId, sessionId));
  publishConversation(id, "typing", { who: "visitor" });
  try {
    const conv = await getConversation({ tenantId, id });
    if (conv) {
      publishInbox(tenantId, "typing", {
        conversationId: id,
        who: "visitor",
        assigneeId: conv.conversation.assigneeId,
      });
    }
  } catch {
    /* push is best-effort */
  }
  return NextResponse.json({ ok: true });
}
