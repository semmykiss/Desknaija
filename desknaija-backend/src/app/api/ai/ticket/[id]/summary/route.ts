import { NextResponse } from "next/server";
import { errorResponse, guardPermission } from "@/lib/authz/http";
import { isUuid } from "@/lib/authz/actor";
import { requireAiFeature } from "@/lib/ai/http";
import { summarizeTicket } from "@/lib/services/ai-copilot";

/** Summarise a ticket (issue, suggested next step, risk) for the agent. */
export async function POST(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("ai.use");
  if (!guard.ok) return guard.response;
  const gate = await requireAiFeature(guard.actor.tenantId);
  if (gate) return gate;

  const { id } = await ctx.params;
  if (!isUuid(id))
    return NextResponse.json({ error: "Ticket not found" }, { status: 404 });

  try {
    return NextResponse.json(await summarizeTicket(guard.actor, id));
  } catch (e) {
    return errorResponse(e);
  }
}
