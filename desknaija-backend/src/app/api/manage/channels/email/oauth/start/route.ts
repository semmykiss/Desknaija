import { NextResponse } from "next/server";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import { startEmailOAuth } from "@/lib/services/email-oauth";

/** Begin the provider OAuth handshake for a support mailbox. */
export async function POST(req: Request) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }
  try {
    const result = await startEmailOAuth(guard.actor, body.provider);
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
