import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { setAgentAvailability } from "@/lib/services/chat-engagement";
import { AGENT_AVAILABILITY, isAvailabilityOnline } from "@/lib/chat-engagement";
import { z } from "zod";

const body = z.object({
  availability: z.enum(["online", "away", "busy", "in_meeting", "focus"]),
});

/**
 * Self-service agent availability for live chat.
 * Only the signed-in agent's own status can be changed here; admins manage
 * other members from /dashboard/agents.
 */
export async function GET() {
  const guard = await guardPermission("chat.view");
  if (!guard.ok) return guard.response;
  const [me] = await db
    .select({ availability: users.availability })
    .from(users)
    .where(eq(users.id, guard.actor.userId))
    .limit(1);
  const availability = me?.availability ?? "online";
  return NextResponse.json({
    availability,
    online: isAvailabilityOnline(availability),
    states: AGENT_AVAILABILITY,
  });
}

export async function PATCH(req: Request) {
  const guard = await guardPermission("chat.reply");
  if (!guard.ok) return guard.response;
  const parsed = body.safeParse(await readJson(req));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid availability state" }, { status: 400 });
  }
  try {
    const result = await setAgentAvailability({
      tenantId: guard.actor.tenantId,
      actorId: guard.actor.userId,
      actorName: guard.actor.name,
      userId: guard.actor.userId,
      availability: parsed.data.availability,
    });
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
