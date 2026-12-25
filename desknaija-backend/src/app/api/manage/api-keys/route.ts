import { NextResponse } from "next/server";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import { createApiKey, listApiKeys } from "@/lib/services/api-keys";

/** Tenant-scoped list of API key metadata (never the secret). */
export async function GET() {
  const guard = await guardPermission("apikey.view");
  if (!guard.ok) return guard.response;
  try {
    return NextResponse.json({ rows: await listApiKeys(guard.actor) });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Creates an API key. The full key is returned only in this response. */
export async function POST(req: Request) {
  const guard = await guardPermission("apikey.manage");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const result = await createApiKey(guard.actor, body);
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
