import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import {
  updateSipTrunk,
  rotateSipTrunkWebhookSecret,
  type UpdateSipTrunkPatch,
} from "@/lib/services/call-center";
import { isFeatureEnabled } from "@/lib/features";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";

type Params = { params: Promise<{ id: string }> };

const patchBody = z.object({
  name: z.string().min(2).max(150).optional(),
  country: z.string().min(2).max(2).optional(),
  sipServer: z.string().min(1).max(255).optional(),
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
  status: z.enum(["active", "disabled"]).optional(),
  clearAuthPassword: z.boolean().optional(),
  clearGatewaySecret: z.boolean().optional(),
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

export async function PATCH(req: Request, { params }: Params) {
  const guard = await guardPermission("call.manage");
  if (!guard.ok) return guard.response;
  const disabled = await requireFlag(guard.actor.tenantId);
  if (disabled) return disabled;
  const { id } = await params;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const parsed = patchBody.safeParse(body);
  if (!parsed.success)
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 },
    );
  try {
    const row = await updateSipTrunk({
      tenantId: guard.actor.tenantId,
      actorId: guard.actor.userId,
      actorName: guard.actor.name,
      id,
      patch: parsed.data as UpdateSipTrunkPatch,
    });
    return NextResponse.json({ row });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Rotate the HMAC webhook signing secret; the new secret is returned once. */
export async function POST(req: Request, { params }: Params) {
  const guard = await guardPermission("call.manage");
  if (!guard.ok) return guard.response;
  const disabled = await requireFlag(guard.actor.tenantId);
  if (disabled) return disabled;
  const { id } = await params;
  const body = await readJson(req).catch(() => null);
  const action = body?.action;
  if (action !== "rotate-webhook-secret")
    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  try {
    const row = await rotateSipTrunkWebhookSecret({
      tenantId: guard.actor.tenantId,
      actorId: guard.actor.userId,
      actorName: guard.actor.name,
      id,
    });
    return NextResponse.json({ row });
  } catch (e) {
    return errorResponse(e);
  }
}
