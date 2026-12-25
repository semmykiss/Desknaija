import { NextResponse } from "next/server";
import { guardActor } from "@/lib/authz/http";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { generateTotpSecret, otpauthUri } from "@/lib/auth/totp";
import { totpMfaEnabled } from "@/lib/auth/options";

/**
 * Start MFA enrollment: generates a fresh secret and stores it as
 * PENDING (mfaEnabledAt stays null until the user confirms with a code).
 * Re-running replaces any pending secret.
 */
export async function POST() {
  const guard = await guardActor();
  if (!guard.ok) return guard.response;
  if (!totpMfaEnabled()) {
    return NextResponse.json(
      { error: "MFA is not enabled on this deployment" },
      { status: 404 },
    );
  }

  const secret = generateTotpSecret();
  await db
    .update(users)
    .set({ mfaSecret: secret })
    .where(eq(users.id, guard.actor.userId));

  const [row] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, guard.actor.userId))
    .limit(1);
  return NextResponse.json({
    secret,
    uri: otpauthUri(secret, row?.email ?? guard.actor.userId),
  });
}
