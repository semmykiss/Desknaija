import { NextResponse } from "next/server";
import { guardActor } from "@/lib/authz/http";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { totpMfaEnabled } from "@/lib/auth/options";

/** MFA status for the signed-in user (Phase 1f). */
export async function GET() {
  const guard = await guardActor();
  if (!guard.ok) return guard.response;
  const [row] = await db
    .select({ mfaEnabledAt: users.mfaEnabledAt, mfaSecret: users.mfaSecret })
    .from(users)
    .where(eq(users.id, guard.actor.userId))
    .limit(1);
  return NextResponse.json({
    enabled: Boolean(row?.mfaEnabledAt),
    enrolled: Boolean(row?.mfaSecret),
    featureEnabled: totpMfaEnabled(),
  });
}
