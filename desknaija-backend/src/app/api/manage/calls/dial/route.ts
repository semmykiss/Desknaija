import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { placeOutboundCall } from "@/lib/services/call-dialer";
import { z } from "zod";

const bodySchema = z.object({
  to: z.string().min(7).max(40),
  /** Preferred: a saved active phone number; determines Twilio vs SIP trunk. */
  phoneNumberId: z.string().uuid().optional(),
  /** Legacy/alternate caller ID; matched to a saved number when possible. */
  from: z.string().min(7).max(40).optional(),
  twiml: z.string().max(4000).optional(),
});

/**
 * Place an outbound call using the selected number's provider (Twilio or a
 * generic SIP trunk through its HTTP bridge) and log it. Server-only
 * credentials; never returns secrets.
 */
export async function POST(req: Request) {
  const guard = await guardPermission("call.manage");
  if (!guard.ok) return guard.response;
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
    const result = await placeOutboundCall({
      tenantId: guard.actor.tenantId,
      actorId: guard.actor.userId,
      actorName: guard.actor.name,
      ...parsed.data,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
