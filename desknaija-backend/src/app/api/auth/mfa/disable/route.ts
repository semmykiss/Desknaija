import { NextResponse } from "next/server";
import { z } from "zod";
import { guardActor, readJson } from "@/lib/authz/http";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { verifyPassword } from "@/lib/auth/password";
import { totpMfaEnabled } from "@/lib/auth/options";
import { writeAudit } from "@/lib/audit";

const schema = z.object({ password: z.string().min(1) });

/** Turn MFA off (requires the account password - protects against session hijack). */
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
      { error: "Password is required" },
      { status: 400 },
    );

  const [row] = await db
    .select({
      passwordHash: users.passwordHash,
      mfaEnabledAt: users.mfaEnabledAt,
      tenantId: users.tenantId,
    })
    .from(users)
    .where(eq(users.id, guard.actor.userId))
    .limit(1);
  if (!row)
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  if (!(await verifyPassword(parsed.data.password, row.passwordHash))) {
    return NextResponse.json(
      { error: "Password is incorrect" },
      { status: 403 },
    );
  }
  if (!row.mfaEnabledAt)
    return NextResponse.json({ error: "MFA is not enabled" }, { status: 400 });

  await db
    .update(users)
    .set({ mfaSecret: null, mfaEnabledAt: null })
    .where(eq(users.id, guard.actor.userId));
  await writeAudit({
    tenantId: row.tenantId ?? guard.actor.tenantId,
    actorId: guard.actor.userId,
    actorName: guard.actor.name,
    action: "user.mfa_disabled",
    entityType: "user",
    entityId: guard.actor.userId,
    details: {},
  });
  return NextResponse.json({ ok: true });
}
