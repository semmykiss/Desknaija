import { NextResponse } from "next/server";
import { guardPermission } from "@/lib/authz/http";
import { getSocialOAuthProviderStatus } from "@/lib/services/provider-apps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Effective Connect availability from saved owner apps + server env. */
export async function GET() {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  return NextResponse.json(await getSocialOAuthProviderStatus());
}
