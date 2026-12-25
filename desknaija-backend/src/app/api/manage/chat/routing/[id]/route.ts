import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import {
  disableRoutingRule,
  updateRoutingRule,
} from "@/lib/services/chat-routing";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Params) {
  const guard = await guardPermission("chat.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    return NextResponse.json({
      row: await updateRoutingRule(guard.actor, id, body),
    });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Soft-disable: the rule and its round-robin history are retained. */
export async function DELETE(_req: Request, { params }: Params) {
  const guard = await guardPermission("chat.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json({
      row: await disableRoutingRule(guard.actor, id),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
