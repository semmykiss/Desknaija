import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * Fast-path gate for dashboard routes.
 *
 * This only checks that a session cookie is present so unauthenticated visits
 * are bounced to /login without decoding a JWT on every request. Real
 * authentication and authorization still happen server-side in the dashboard
 * layout/pages via `requireActor()` and `requirePermission()`, which resolve
 * the actor from the database (an invalid or expired cookie is rejected there).
 */
const SESSION_COOKIES = [
  "__Secure-next-auth.session-token",
  "next-auth.session-token",
];

export function middleware(request: NextRequest) {
  const hasSession = SESSION_COOKIES.some((name) =>
    Boolean(request.cookies.get(name)?.value),
  );
  if (hasSession) return NextResponse.next();

  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/dashboard/:path*"],
};
