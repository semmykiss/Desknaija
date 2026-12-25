import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import {
  createRoutingRule,
  getRoutingSettings,
  listRoutingRules,
  updateRoutingSettings,
} from "@/lib/services/chat-routing";

/** Tenant-scoped routing rules, highest priority first. */
export async function GET() {
  const guard = await guardPermission("chat.view");
  if (!guard.ok) return guard.response;
  try {
    const [rows, settings] = await Promise.all([
      listRoutingRules(guard.actor.tenantId),
      getRoutingSettings(guard.actor.tenantId),
    ]);
    return NextResponse.json({ rows, settings });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Update workspace routing settings (e.g. auto-assign unmatched chats). */
export async function PATCH(req: Request) {
  const guard = await guardPermission("chat.manage");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body || typeof body !== "object")
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const settings = await updateRoutingSettings(
      guard.actor,
      body as { autoAssignUnmatched?: boolean },
    );
    return NextResponse.json({ settings });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(req: Request) {
  const guard = await guardPermission("chat.manage");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    return NextResponse.json(
      { row: await createRoutingRule(guard.actor, body) },
      { status: 201 },
    );
  } catch (e) {
    return errorResponse(e);
  }
}
