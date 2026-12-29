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
    content: {
      eyebrow: "Password reset",
      heading: "Reset your password",
      preheader:
        "We received a request to reset your DeskNaija password. This link is valid for the next hour.",
      greeting: `Hi ${user.name},`,
      paragraphs: [
        "We received a request to reset the password for your DeskNaija account.",
        "Click the button below to choose a new password. For your security, this link expires in 1 hour and can only be used once.",
      ],
      cta: { label: "Reset password", url: link },
      callout: {
        title: "Didn't request this?",
        body: "You can safely ignore this email — your password will stay the same unless you use the link above.",
        tone: "info",
      },
    },
    kind: "password_reset",
  });

  // Without a real email provider, surface the link so local/demo flows still work.
  return NextResponse.json({
    ok: true,
    resetLink: result.status === "stub" ? link : undefined,
  });
}
