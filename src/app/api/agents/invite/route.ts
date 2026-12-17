import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { getSession } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { inviteTokens, users, tenants } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { sendEmail, appUrl } from "@/lib/services/email";
import { z } from "zod";

const schema = z.object({
  name: z.string().min(2).max(200),
  email: z.string().email(),
  role: z.enum(["admin", "agent"]).default("agent"),
  title: z.string().max(150).optional(),
});

export async function POST(req: Request) {
  const session = await getSession();
  if (!session?.user || !["owner", "admin"].includes(session.user.role))
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { name, email, role, title } = parsed.data;
  const normalized = email.toLowerCase();
  const tenantId = session.user.tenantId;

  const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, normalized)).limit(1);
  if (existing.length) return NextResponse.json({ error: "A user with that email already exists." }, { status: 409 });

  const token = randomBytes(24).toString("hex");
  await db.insert(inviteTokens).values({
    tenantId,
    email: normalized,
    name,
    role,
    token,
    expiresAt: new Date(Date.now() + 7 * 24 * 3600_000),
    createdBy: session.user.id,
  });

  const [tenant] = await db.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  const link = `${appUrl()}/invite/${token}`;
  const emailResult = await sendEmail({
    tenantId,
    to: normalized,
    subject: `You're invited to join ${tenant?.name ?? "a workspace"} on DeskNaija`,
    body: `Hi ${name},\n\n${session.user.name} invited you to join the ${tenant?.name ?? ""} support workspace on DeskNaija as ${role}${title ? ` (${title})` : ""}.\n\nAccept your invitation and set your password:\n${link}\n\nThis link expires in 7 days.`,
    kind: "invite",
  });

  // In demo mode (no real email provider) the link is returned so it can be copied.
  return NextResponse.json({ ok: true, link: emailResult.status === "stub" ? link : undefined, emailStatus: emailResult.status }, { status: 201 });
}
