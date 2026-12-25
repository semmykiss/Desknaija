import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import {
  listPhoneNumbers,
  createPhoneNumber,
} from "@/lib/services/call-center";
import { isFeatureEnabled } from "@/lib/features";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";

const createBody = z
  .object({
    e164: z.string().min(7).max(40),
    friendlyName: z.string().max(150).optional(),
    twilioSid: z.string().max(64).optional().nullable(),
    provider: z.enum(["twilio", "sip_trunk"]).optional(),
    sipTrunkId: z.string().uuid().optional().nullable(),
    ivrMenuId: z.string().uuid().optional().nullable(),
    maxCallsPerHour: z.number().int().positive().max(10000).nullable().optional(),
    maxCallsPerDay: z.number().int().positive().max(100000).nullable().optional(),
    monthlySpendCapCents: z
      .number()
      .int()
      .min(100)
      .max(10_000_000_000)
      .nullable()
      .optional(),
    costPerMinuteCents: z.number().int().min(0).max(10_000_000).optional(),
  })
  .refine(
    (v) => v.provider !== "sip_trunk" || Boolean(v.sipTrunkId),
    "Select a SIP trunk for this number",
  );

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
    return NextResponse.json({
      rows: await listPhoneNumbers(guard.actor.tenantId),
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
  const parsed = createBody.safeParse(body);
  if (!parsed.success)
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 },
    );
  try {
    const row = await createPhoneNumber({
      tenantId: guard.actor.tenantId,
      actorId: guard.actor.userId,
      actorName: guard.actor.name,
      ...parsed.data,
    });
    return NextResponse.json({ row }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
