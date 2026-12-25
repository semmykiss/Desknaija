import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { authenticatePlatformOwner } from "@/lib/services/platform";
import {
  errorToResponse,
  readJsonBody,
  withPlatformFlag,
} from "@/lib/platform-http";
import {
  OWNER_SESSION_COOKIE,
  ownerSessionMaxAge,
  ownerSessionSecret,
  signOwnerSession,
} from "@/lib/platform-session";
import { ServiceError } from "@/lib/services/errors";

export async function POST(req: Request) {
  return withPlatformFlag(async () => {
    const body = await readJsonBody(req);
    const email = (body as { email?: unknown })?.email;
    const password = (body as { password?: unknown })?.password;
    if (
      typeof email !== "string" ||
      typeof password !== "string" ||
      !email.trim() ||
      !password
    ) {
      return errorToResponse(
        new ServiceError(400, "Email and password are required"),
      );
    }
    const owner = await authenticatePlatformOwner(email, password);
    const token = signOwnerSession(
      { id: owner.id, email: owner.email },
      ownerSessionSecret(),
    );
    const store = await cookies();
    store.set(OWNER_SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: ownerSessionMaxAge(token),
    });
    return NextResponse.json({
      owner: { id: owner.id, name: owner.name, email: owner.email },
    });
  });
}
