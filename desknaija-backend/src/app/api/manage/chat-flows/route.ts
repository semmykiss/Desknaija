import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { createChatFlow, listChatFlows } from "@/lib/services/chat-flows";

export async function GET() {
  const guard = await guardPermission("chat.view");
  if (!guard.ok) return guard.response;
  try {
    return NextResponse.json({
      flows: await listChatFlows(guard.actor.tenantId),
    });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(req: Request) {
  const guard = await guardPermission("chat.manage");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body || typeof body !== "object")
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const flow = await createChatFlow(
      guard.actor.tenantId,
      { userId: guard.actor.userId, name: guard.actor.name },
      body as Record<string, unknown>,
    );
    return NextResponse.json({ flow }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
