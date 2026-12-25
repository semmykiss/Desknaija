import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { db } from "@/lib/db";
import { users, passwordResetTokens } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { sendEmail, appUrl } from "@/lib/services/email";
import { z } from "zod";

const schema = z.object({ email: z.string().email() });

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success)
    return NextResponse.json(
      { error: "Enter a valid email address." },
      { status: 400 },
    );
  const email = parsed.data.email.toLowerCase();

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  // Always respond the same way so we don't reveal which emails exist.
  if (!user || !user.tenantId) return NextResponse.json({ ok: true });

  const token = randomBytes(24).toString("hex");
  await db.insert(passwordResetTokens).values({
    userId: user.id,
    token,
    expiresAt: new Date(Date.now() + 60 * 60_000),
  });

  const link = `${appUrl()}/reset-password?token=${token}`;
  const result = await sendEmail({
    tenantId: user.tenantId,
    to: user.email,
    subject: "Reset your DeskNaija password",
    body: `Hi ${user.name},\n\nWe received a request to reset your password. Use the link below within the next hour:\n${link}\n\nIf you didn't request this, you can safely ignore this email.`,
    kind: "password_reset",
  });

  // Without a real email provider, surface the link so local/demo flows still work.
  return NextResponse.json({
    ok: true,
    resetLink: result.status === "stub" ? link : undefined,
  });
}
