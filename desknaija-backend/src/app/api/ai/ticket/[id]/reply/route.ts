import { NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import { isUuid } from "@/lib/authz/actor";
import { requireAiFeature } from "@/lib/ai/http";
import { suggestTicketReply } from "@/lib/services/ai-copilot";

const schema = z
  .object({
    instruction: z.string().max(500).optional(),
    tone: z.enum(["friendly", "concise", "formal"]).optional(),
  })
  .strict();

/** Draft a reply for a ticket. Returns text for the agent to edit; never sends. */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("ai.use");
  if (!guard.ok) return guard.response;
  const gate = await requireAiFeature(guard.actor.tenantId);
  if (gate) return gate;

  const { id } = await ctx.params;
  if (!isUuid(id))
    return NextResponse.json({ error: "Ticket not found" }, { status: 404 });

  const body = (await readJson(req)) ?? {};
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid request" },
      { status: 400 },
    );
  }

  try {
    return NextResponse.json(
      await suggestTicketReply(guard.actor, id, parsed.data),
    );
  } catch (e) {
    return errorResponse(e);
  }
}
