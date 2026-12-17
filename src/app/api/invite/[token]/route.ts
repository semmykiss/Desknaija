import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { inviteTokens, users } from "@/lib/db/schema";
import { and, eq, isNull, gt } from "drizzle-orm";
import { hashPassword } from "@/lib/auth/password";
import { z } from "zod";

const schema = z.object({ name: z.string().min(2).max(200), password: z.string().min(8) });

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Password must be at least 8 characters." }, { status: 400 });

  const [invite] = await db
    .select()
    .from(inviteTokens)
    .where(and(eq(inviteTokens.token, token), isNull(inviteTokens.acceptedAt), gt(inviteTokens.expiresAt, new Date())))
    .limit(1);
  if (!invite) return NextResponse.json({ error: "This invitation is invalid or has expired." }, { status: 404 });

  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, invite.email)).limit(1);
  if (existing) return NextResponse.json({ error: "An account with this email already exists." }, { status: 409 });

  await db.insert(users).values({
    tenantId: invite.tenantId,
    name: parsed.data.name,
    email: invite.email,
    passwordHash: await hashPassword(parsed.data.password),
    role: invite.role,
    title: invite.name,
    emailVerified: new Date(),
  });
  await db.update(inviteTokens).set({ acceptedAt: new Date() }).where(eq(inviteTokens.id, invite.id));

  return NextResponse.json({ ok: true }, { status: 201 });
}
