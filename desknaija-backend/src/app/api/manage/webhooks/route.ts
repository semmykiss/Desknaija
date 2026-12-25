import { NextResponse } from "next/server";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import { createWebhook, listWebhooks } from "@/lib/services/webhooks";

export async function GET() {
  const guard = await guardPermission("webhook.view");
  if (!guard.ok) return guard.response;
  try {
    return NextResponse.json({ rows: await listWebhooks(guard.actor) });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Creates a webhook. The signing secret is returned only in this response. */
export async function POST(req: Request) {
  const guard = await guardPermission("webhook.manage");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const result = await createWebhook(guard.actor, body);
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
