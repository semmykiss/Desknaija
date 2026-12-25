import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { updatePhoneNumber } from "@/lib/services/call-center";
import { z } from "zod";

type Params = { params: Promise<{ id: string }> };

const patchBody = z.object({
  e164: z.string().min(7).max(40).optional(),
  friendlyName: z.string().max(150).nullable().optional(),
  ivrMenuId: z.string().uuid().nullable().optional(),
  status: z.enum(["active", "disabled"]).optional(),
  provider: z.enum(["twilio", "sip_trunk"]).optional(),
  sipTrunkId: z.string().uuid().nullable().optional(),
  twilioSid: z.string().max(64).nullable().optional(),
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
});

export async function PATCH(req: Request, { params }: Params) {
  const guard = await guardPermission("call.manage");
  if (!guard.ok) return guard.response;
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
    const row = await updatePhoneNumber({
      tenantId: guard.actor.tenantId,
      actorId: guard.actor.userId,
      actorName: guard.actor.name,
      id,
      patch: parsed.data,
    });
    return NextResponse.json({ row });
  } catch (e) {
    return errorResponse(e);
  }
}
