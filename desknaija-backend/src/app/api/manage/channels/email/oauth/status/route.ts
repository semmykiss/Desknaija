import { NextResponse } from "next/server";
import { guardPermission } from "@/lib/authz/http";
import { getEmailOAuthProviderStatus } from "@/lib/services/provider-apps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Effective per-provider Connect availability for support mailboxes. */
export async function GET() {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  return NextResponse.json(await getEmailOAuthProviderStatus());
}
