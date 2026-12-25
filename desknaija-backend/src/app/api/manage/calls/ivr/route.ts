import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { listIvrMenus, createIvrMenu } from "@/lib/services/call-center";
import { isFeatureEnabled } from "@/lib/features";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";

const routeSchema = z.object({
  type: z.enum([
    "ticket",
    "department",
    "menu",
    "forward",
    "voicemail",
    "client",
    "hangup",
  ]),
  target: z.string().max(200).optional(),
  label: z.string().max(200).optional(),
});

const createBody = z.object({
  name: z.string().min(2).max(150),
  greeting: z.string().min(1).max(2000),
  routes: z.record(z.string(), routeSchema).default({}),
  fallback: routeSchema.default({ type: "hangup" }),
});

export async function GET() {
  const guard = await guardPermission("call.view");
  if (!guard.ok) return guard.response;
  try {
    return NextResponse.json({
      rows: await listIvrMenus(guard.actor.tenantId),
    });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(req: Request) {
  const guard = await guardPermission("call.manage");
  if (!guard.ok) return guard.response;
  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, guard.actor.tenantId))
    .limit(1);
  if (!tenant || !isFeatureEnabled("callCenter", tenant.settings)) {
    return NextResponse.json(
      { error: "Call center is not enabled for this workspace" },
      { status: 403 },
    );
  }
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const parsed = createBody.safeParse(body);
  if (!parsed.success)
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 },
    );
  try {
    const row = await createIvrMenu({
      tenantId: guard.actor.tenantId,
      actorId: guard.actor.userId,
      actorName: guard.actor.name,
      ...parsed.data,
      routes: parsed.data.routes as Record<
        string,
        import("@/lib/telephony/ivr").IvrRoute
      >,
      fallback: parsed.data.fallback as import("@/lib/telephony/ivr").IvrRoute,
    });
    return NextResponse.json({ row }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
