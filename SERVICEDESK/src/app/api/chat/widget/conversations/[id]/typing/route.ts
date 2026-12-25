import { NextResponse } from "next/server";
import { markTyping } from "@/lib/chat-presence";
import { publish } from "@/lib/chat-events";
import { resolveTenantId, DEFAULT_TENANT_SLUG } from "@/lib/tenants";

// Public (widget) endpoint: visitor signals they are typing.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const tenantId = await resolveTenantId(req.headers.get("x-desknija-tenant") ?? DEFAULT_TENANT_SLUG);
  if (!tenantId) return NextResponse.json({ error: "Unknown tenant" }, { status: 400 });

  const { id } = await params;
  let sessionId = "";
  try {
    const body = await req.json();
    sessionId = typeof body?.sessionId === "string" ? body.sessionId : "";
  } catch {
    /* no body — treat as a lightweight ping */
  }
  if (!sessionId) return NextResponse.json({ error: "sessionId required" }, { status: 400 });

  markTyping(id, "visitor");
  publish(id, "typing", { who: "visitor" });
  return NextResponse.json({ ok: true });
}