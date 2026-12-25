import { NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import { requireAiFeature } from "@/lib/ai/http";
import { answerFromKb } from "@/lib/services/ai-copilot";

const schema = z
  .object({
    question: z.string().trim().min(3, "Question is too short").max(800),
  })
  .strict();

/** Answer a question using only this tenant's published KB articles. */
export async function POST(req: Request) {
  const guard = await guardPermission("ai.use");
  if (!guard.ok) return guard.response;
  const gate = await requireAiFeature(guard.actor.tenantId);
  if (gate) return gate;

  const body = await readJson(req);
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid request" },
      { status: 400 },
    );
  }

  try {
    return NextResponse.json(await answerFromKb(guard.actor, parsed.data));
  } catch (e) {
    return errorResponse(e);
  }
}
