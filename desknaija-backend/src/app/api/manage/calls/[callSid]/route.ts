import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { getCallDetail, updateCall } from "@/lib/services/call-center";
import { z } from "zod";

type Params = { params: Promise<{ callSid: string }> };

const DISPOSITIONS = [
  "connected",
  "voicemail",
  "missed",
  "follow_up",
  "resolved",
  "spam",
  "other",
] as const;

const patchBody = z.object({
  disposition: z.enum(DISPOSITIONS).nullable().optional(),
  notes: z.string().max(10000).nullable().optional(),
  handledBy: z.string().uuid().nullable().optional(),
});

export async function GET(_req: Request, { params }: Params) {
  const guard = await guardPermission("call.view");
  if (!guard.ok) return guard.response;
  const { callSid } = await params;
  try {
    const row = await getCallDetail(guard.actor.tenantId, callSid);
    if (!row)
      return NextResponse.json({ error: "Call not found" }, { status: 404 });
    return NextResponse.json({ row });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Update call notes, disposition and owner; appends a timeline event. */
export async function PATCH(req: Request, { params }: Params) {
  const guard = await guardPermission("call.manage");
  if (!guard.ok) return guard.response;
  const { callSid } = await params;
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
    const row = await updateCall({
      tenantId: guard.actor.tenantId,
      actorId: guard.actor.userId,
      actorName: guard.actor.name,
      callSid,
      patch: parsed.data,
    });
    return NextResponse.json({ row });
  } catch (e) {
    return errorResponse(e);
  }
}
