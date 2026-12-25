import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { OWNER_SESSION_COOKIE } from "@/lib/platform-session";
import { withPlatformFlag } from "@/lib/platform-http";

export async function POST() {
  return withPlatformFlag(async () => {
    const store = await cookies();
    store.set(OWNER_SESSION_COOKIE, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 0,
    });
    return NextResponse.json({ ok: true });
  });
}
