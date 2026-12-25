import { NextResponse } from "next/server";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import { completeSocialOAuth } from "@/lib/services/social-oauth";

/** Turn selected provider accounts into encrypted, subscribed channels. */
export async function POST(req: Request) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const pendingId = typeof body.pendingId === "string" ? body.pendingId : "";
  const accountKeys = Array.isArray(body.accountKeys)
    ? body.accountKeys.filter((key): key is string => typeof key === "string")
    : [];
  try {
    const rows = await completeSocialOAuth(guard.actor, pendingId, accountKeys);
    return NextResponse.json({ rows }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
