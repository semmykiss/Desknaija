import { NextResponse } from "next/server";
import { guardPermission } from "@/lib/authz/http";
import { ServiceError } from "@/lib/services/errors";
import { handleSocialOAuthCallback } from "@/lib/services/social-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function settingsRedirect(
  req: Request,
  key: string,
  value: string,
): NextResponse {
  const base = process.env.NEXTAUTH_URL?.trim() || new URL(req.url).origin;
  const url = new URL("/dashboard/settings", base);
  url.searchParams.set(key, value);
  return NextResponse.redirect(url);
}

/**
 * Browser OAuth callback. The session must be the same admin who started the
 * handshake, and the single-use state row binds the redirect to that tenant.
 */
export async function GET(req: Request) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  const params = new URL(req.url).searchParams;
  try {
    const result = await handleSocialOAuthCallback(guard.actor, params);
    if (result.kind === "connected")
      return settingsRedirect(req, "social", "connected");
    return settingsRedirect(req, "socialOAuth", result.pendingId);
  } catch (e) {
    const message =
      e instanceof ServiceError ? e.message : "Social connection failed";
    return settingsRedirect(req, "socialError", message);
  }
}
