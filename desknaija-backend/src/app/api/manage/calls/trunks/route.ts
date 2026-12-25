import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { hasPermission } from "@/lib/authz/policy";
import { listSipTrunks, createSipTrunk } from "@/lib/services/call-center";
import { isFeatureEnabled } from "@/lib/features";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";

const trunkBody = z.object({
  name: z.string().min(2).max(150),
  country: z.string().min(2).max(2).optional(),
  sipServer: z.string().min(1).max(255),
  sipPort: z.number().int().min(1).max(65535).optional(),
  transport: z.enum(["udp", "tcp", "tls"]).optional(),
  outboundProxy: z.string().max(255).optional().nullable(),
  authUsername: z.string().max(150).optional().nullable(),
  authPassword: z.string().max(500).optional().nullable(),
  callerId: z.string().max(40).optional().nullable(),
  didNumbers: z.array(z.string().max(40)).max(100).optional(),
  codec: z.string().max(120).optional().nullable(),
  gatewayUrl: z.string().max(500).optional().nullable(),
  gatewaySecret: z.string().max(1000).optional().nullable(),
});

async function requireFlag(tenantId: string) {
  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant || !isFeatureEnabled("callCenter", tenant.settings)) {
    return NextResponse.json(
      { error: "Call center is not enabled for this workspace" },
      { status: 403 },
    );
  }
  return null;
}

export async function GET() {
  const guard = await guardPermission("call.view");
  if (!guard.ok) return guard.response;
  try {
    const includeSecrets = hasPermission(guard.actor, "call.manage");
    return NextResponse.json({
      rows: await listSipTrunks(guard.actor.tenantId, { includeSecrets }),
    });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(req: Request) {
  const guard = await guardPermission("call.manage");
  if (!guard.ok) return guard.response;
  const disabled = await requireFlag(guard.actor.tenantId);
  if (disabled) return disabled;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const parsed = trunkBody.safeParse(body);
  if (!parsed.success)
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 },
    );
  try {
    const row = await createSipTrunk({
      tenantId: guard.actor.tenantId,
      actorId: guard.actor.userId,
      actorName: guard.actor.name,
      input: parsed.data,
    });
    return NextResponse.json({ row }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
