import { NextResponse } from "next/server";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import { createScimToken, listScimTokens } from "@/lib/services/scim-tokens";

/** Tenant-scoped list of SCIM token metadata (never the secret). */
export async function GET() {
  const guard = await guardPermission("scim.view");
  if (!guard.ok) return guard.response;
  try {
    return NextResponse.json({ rows: await listScimTokens(guard.actor) });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Creates a SCIM bearer token. The full token is returned only in this response. */
export async function POST(req: Request) {
  const guard = await guardPermission("scim.manage");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const result = await createScimToken(guard.actor, body);
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
