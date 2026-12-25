import { NextResponse } from "next/server";
import { z } from "zod";
import { guardActor, readJson } from "@/lib/authz/http";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { verifyTotp } from "@/lib/auth/totp";
import { totpMfaEnabled } from "@/lib/auth/options";
import { writeAudit } from "@/lib/audit";

const schema = z.object({ code: z.string().regex(/^\d{6}$/) });

/** Confirm enrollment with a valid code from the authenticator app. */
export async function POST(req: Request) {
  const guard = await guardActor();
  if (!guard.ok) return guard.response;
  if (!totpMfaEnabled()) {
    return NextResponse.json(
      { error: "MFA is not enabled on this deployment" },
      { status: 404 },
    );
  }

  const parsed = schema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json(
      { error: "Enter the 6-digit code" },
      { status: 400 },
    );

  const [row] = await db
    .select({
      mfaSecret: users.mfaSecret,
      mfaEnabledAt: users.mfaEnabledAt,
      tenantId: users.tenantId,
    })
    .from(users)
    .where(eq(users.id, guard.actor.userId))
    .limit(1);
  if (!row?.mfaSecret)
    return NextResponse.json({ error: "Run setup first" }, { status: 400 });
  if (row.mfaEnabledAt)
    return NextResponse.json(
      { error: "MFA is already enabled" },
      { status: 400 },
    );
  if (!verifyTotp(row.mfaSecret, parsed.data.code)) {
    return NextResponse.json(
      {
        error: "That code is not valid - check your device clock and try again",
      },
      { status: 400 },
    );
  }

  await db
    .update(users)
    .set({ mfaEnabledAt: new Date() })
    .where(eq(users.id, guard.actor.userId));
  await writeAudit({
    tenantId: row.tenantId ?? guard.actor.tenantId,
    actorId: guard.actor.userId,
    actorName: guard.actor.name,
    action: "user.mfa_enabled",
    entityType: "user",
    entityId: guard.actor.userId,
    details: {},
  });
  return NextResponse.json({ ok: true });
}
