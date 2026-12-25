import { NextResponse } from "next/server";
import { evaluateEngagementForVisitor } from "@/lib/services/chat-engagement";
import { getOrCreateVisitor } from "@/lib/services/chat";
import { markActive } from "@/lib/chat-presence";
import { publishVisitor } from "@/lib/chat-events";
import { visitorPresenceKey } from "@/lib/chat-stream";
import { clientIpFromHeaders } from "@/lib/http/client-ip";
import { resolveTenantId, DEFAULT_TENANT_SLUG } from "@/lib/tenants";
import { z } from "zod";

const body = z.object({
  sessionId: z.string().min(1),
  secondsOnPage: z.number().min(0).optional(),
  scrollPercent: z.number().min(0).max(100).optional(),
  exitIntent: z.boolean().optional(),
  pageViews: z.number().int().min(0).optional(),
  pageUrl: z.string().max(1000).optional(),
});

/**
 * Public endpoint: the widget reports visitor signals and receives the
 * highest-priority proactive engagement message (if any trigger fired).
 */
export async function POST(req: Request) {
  const tenantId = await resolveTenantId(
    req.headers.get("x-desknija-tenant") ?? DEFAULT_TENANT_SLUG,
  );
  if (!tenantId)
    return NextResponse.json({ error: "Unknown tenant" }, { status: 400 });

  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  try {
    // Ensure the visitor exists so triggers work before the pre-chat form is
    // submitted (the widget reports the session on every engagement check).
    await getOrCreateVisitor({
      tenantId,
      sessionId: parsed.data.sessionId,
      ipAddress: clientIpFromHeaders(req.headers),
      metadata: { context: { currentUrl: parsed.data.pageUrl ?? null } },
    });
    const result = await evaluateEngagementForVisitor({
      tenantId,
      sessionId: parsed.data.sessionId,
      signal: parsed.data,
    });
    markActive(visitorPresenceKey(tenantId, parsed.data.sessionId));
    // Push the prompt over the visitor's SSE stream as well as returning it in
    // the response so a trigger fires even if the polling response is missed.
    if (result.message) {
      try {
        publishVisitor(tenantId, parsed.data.sessionId, "engagement", {
          message: result.message,
          triggerId: result.triggered?.id ?? null,
          triggerName: result.triggered?.name ?? null,
          pageUrl: parsed.data.pageUrl ?? null,
        });
      } catch {
        /* push is best-effort */
      }
    }
    return NextResponse.json(result);
  } catch (e) {
    console.error("Engagement evaluation failed", e);
    return NextResponse.json(
      { triggered: null, message: null },
      { status: 200 },
    );
  }
}
