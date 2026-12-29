import { NextResponse } from "next/server";
import { guardPermission } from "@/lib/authz/http";
import { ServiceError } from "@/lib/services/errors";
import { handleWhatsAppEmbeddedSignupCallback } from "@/lib/services/whatsapp-signup";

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
 * Browser callback for Meta's Embedded Signup redirect. The session must be
 * the same admin who started the handshake; the single-use state row binds
 * the code to that tenant.
 */
export async function GET(req: Request) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  const params = new URL(req.url).searchParams;
  try {
    const result = await handleWhatsAppEmbeddedSignupCallback(
      guard.actor,
      params,
    );
    if (result.kind === "connected") {
      return settingsRedirect(req, "whatsapp", "connected");
    }
    return settingsRedirect(req, "whatsappSignup", result.pendingId);
  } catch (e) {
    const message =
      e instanceof ServiceError
        ? e.message
        : "WhatsApp Embedded Signup failed";
    return settingsRedirect(req, "whatsappError", message);
  }
}
