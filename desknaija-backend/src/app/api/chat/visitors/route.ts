import { NextResponse } from "next/server";
import { guardPermission, readJson } from "@/lib/authz/http";
import { getOrCreateVisitor, listVisitors } from "@/lib/services/chat";
import { z } from "zod";

const listQuery = z.object({
  status: z.string().optional(),
  search: z.string().optional(),
  limit: z.coerce.number().min(1).max(100).optional().default(50),
});

const pageViewSchema = z.object({
  pageUrl: z.string().url(),
  pageTitle: z.string().optional(),
  referrer: z.string().url().optional(),
  visitDurationMs: z.coerce.number().optional(),
  screen: z.string().optional(),
  language: z.string().optional(),
});

export async function GET(req: Request) {
  const guard = await guardPermission("chat.view");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const { searchParams } = new URL(req.url);
  const parsed = listQuery.safeParse(
    Object.fromEntries(searchParams.entries()),
  );
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const visitors = await listVisitors({
    tenantId: actor.tenantId,
    status: parsed.data.status,
    search: parsed.data.search,
    limit: parsed.data.limit,
    restrictToUserId: actor.userId,
  });

  return NextResponse.json({ visitors });
}

/**
 * Record a page view for the current visitor session.
 * Body: { pageUrl, pageTitle?, referrer?, visitDurationMs?, screen?, language? }
 */
export async function POST(req: Request) {
  const guard = await guardPermission("chat.manage");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const parsed = pageViewSchema.safeParse(body);
  if (!parsed.success)
    return NextResponse.json(
      { error: "Invalid page view data" },
      { status: 400 },
    );

  const { pageUrl, pageTitle, referrer, visitDurationMs, screen, language } =
    parsed.data;

  // Accept session ID from header or body; fall back to a temp ID for this request.
  const sessionId =
    (body as any)?.sessionId ||
    req.headers.get("x-visitor-session") ||
    `temp-${Date.now()}`;

  await getOrCreateVisitor({
    tenantId: actor.tenantId,
    sessionId,
    metadata: {
      context: {
        currentUrl: pageUrl,
        pageTitle: pageTitle ?? undefined,
        referrer: referrer ?? undefined,
      },
      ...(visitDurationMs !== undefined && { visitDurationMs }),
      ...(screen !== undefined && { screen }),
      ...(language !== undefined && { language }),
    },
  });

  return NextResponse.json({ ok: true });
}
