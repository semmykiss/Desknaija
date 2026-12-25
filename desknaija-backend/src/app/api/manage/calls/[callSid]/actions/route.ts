import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { performCallAction } from "@/lib/services/call-dialer";
import { z } from "zod";

type Params = { params: Promise<{ callSid: string }> };

const bodySchema = z.object({
  action: z.enum([
    "hangup",
    "hold",
    "resume",
    "mute",
    "unmute",
    "transfer",
    "conference",
    "dtmf",
  ]),
  target: z.string().max(200).optional().nullable(),
  digits: z.string().max(32).optional().nullable(),
});

/** In-call controls: hangup (Twilio/SIP) and bridge actions (SIP trunk calls). */
export async function POST(req: Request, { params }: Params) {
  const guard = await guardPermission("call.manage");
  if (!guard.ok) return guard.response;
  const { callSid } = await params;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success)
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 },
    );
  try {
    const result = await performCallAction({
      tenantId: guard.actor.tenantId,
      actorId: guard.actor.userId,
      actorName: guard.actor.name,
      callSid,
      ...parsed.data,
    });
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
