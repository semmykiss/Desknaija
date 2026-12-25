import { NextResponse } from "next/server";
import { errorResponse, guardPermission } from "@/lib/authz/http";
import { requireAiFeature } from "@/lib/ai/http";
import { getAiStatus } from "@/lib/services/ai-copilot";

export const dynamic = "force-dynamic";

/** Copilot availability + safe provider metadata (never returns keys). */
export async function GET() {
  const guard = await guardPermission("ai.use");
  if (!guard.ok) return guard.response;
  const gate = await requireAiFeature(guard.actor.tenantId);
  if (gate) return gate;
  try {
    return NextResponse.json(await getAiStatus(guard.actor));
  } catch (e) {
    return errorResponse(e);
  }
}
