import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { createSoftphoneSession } from "@/lib/services/call-softphone";
import { z } from "zod";

const bodySchema = z.object({
  phoneNumberId: z.string().uuid(),
});

/** Create a short-lived browser WebRTC softphone session for a saved number. */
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
    const session = await createSoftphoneSession({
      tenantId: guard.actor.tenantId,
      actorId: guard.actor.userId,
      actorName: guard.actor.name,
      phoneNumberId: parsed.data.phoneNumberId,
    });
    return NextResponse.json(session, {
      headers: { "cache-control": "no-store" },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
