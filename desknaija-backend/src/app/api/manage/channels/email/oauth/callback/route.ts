import { NextResponse } from "next/server";
import { guardPermission } from "@/lib/authz/http";
import { ServiceError } from "@/lib/services/errors";
import { handleEmailOAuthCallback } from "@/lib/services/email-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function settingsRedirect(
  req: Request,
  key: string,
  value: string,
): NextResponse {
  const base = process.env.NEXTAUTH_URL?.trim() || new URL(req.url).origin;
  const url = new URL("/dashboard/settings", base);
  url.searchParams.set("tab", "channels");
  url.searchParams.set(key, value);
  return NextResponse.redirect(url);
}

/**
 * Browser OAuth callback for support mailboxes. The session must be the same
 * admin who started the handshake, and the single-use state row binds the
 * redirect to that tenant.
 */
export async function GET(req: Request) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  const params = new URL(req.url).searchParams;
  try {
    const result = await handleEmailOAuthCallback(guard.actor, params);
    const redirect = settingsRedirect(req, "email", "connected");
    redirect.headers.set(
      "x-desknaija-email-provider",
      result.provider,
    );
    return redirect;
  } catch (e) {
    const message =
      e instanceof ServiceError ? e.message : "Email mailbox connection failed";
    return settingsRedirect(req, "emailError", message);
  }
}
