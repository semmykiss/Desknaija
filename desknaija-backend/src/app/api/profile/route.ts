import { NextResponse } from "next/server";
import { guardActor, readJson } from "@/lib/authz/http";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { z } from "zod";

const schema = z.object({
  name: z.string().min(2).max(200).optional(),
  title: z.string().max(150).nullable().optional(),
  currentPassword: z.string().optional(),
  newPassword: z.string().min(8).optional(),
});

/** Own profile only - the id always comes from the freshly resolved actor, never the JWT or body. */
export async function PATCH(req: Request) {
  const guard = await guardActor();
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const parsed = schema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { name, title, currentPassword, newPassword } = parsed.data;

  const [user] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, actor.userId), eq(users.tenantId, actor.tenantId)))
    .limit(1);
  if (!user) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const patch: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };
  if (name) patch.name = name;
  if (title !== undefined) patch.title = title;

  if (newPassword) {
    if (
      !currentPassword ||
      !(await verifyPassword(currentPassword, user.passwordHash))
    ) {
      return NextResponse.json(
        { error: "Your current password is incorrect." },
        { status: 400 },
      );
    }
    patch.passwordHash = await hashPassword(newPassword);
  }

  await db.update(users).set(patch).where(eq(users.id, user.id));
  return NextResponse.json({ ok: true });
}
