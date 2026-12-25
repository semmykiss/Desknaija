import { NextResponse } from "next/server";
import { guardActor, readJson } from "@/lib/authz/http";
import { db } from "@/lib/db";
import { notifications } from "@/lib/db/schema";
import { and, desc, eq, sql } from "drizzle-orm";

export async function GET() {
  const guard = await guardActor();
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const items = await db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, actor.userId),
        eq(notifications.tenantId, actor.tenantId),
        eq(notifications.read, false),
      ),
    )
    .orderBy(desc(notifications.createdAt))
    .limit(25);

  return NextResponse.json({
    items,
    unread: items.length,
  });
}

/** Clear every notification for the signed-in user in this workspace. */
export async function DELETE() {
  const guard = await guardActor();
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  await db
    .delete(notifications)
    .where(
      and(
        eq(notifications.userId, actor.userId),
        eq(notifications.tenantId, actor.tenantId),
      ),
    );

  return NextResponse.json({ ok: true });
}

export async function PATCH(req: Request) {
  const guard = await guardActor();
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const body = await readJson(req);
  if (body?.id && typeof body.id === "string") {
    await db
      .update(notifications)
      .set({ read: true })
      .where(
        and(
          eq(notifications.id, body.id),
          eq(notifications.userId, actor.userId),
          eq(notifications.tenantId, actor.tenantId),
        ),
      );
  } else {
    await db
      .update(notifications)
      .set({ read: true })
      .where(
        and(
          eq(notifications.userId, actor.userId),
          eq(notifications.tenantId, actor.tenantId),
          sql`${notifications.read} = false`,
        ),
      );
  }
  return NextResponse.json({ ok: true });
}
