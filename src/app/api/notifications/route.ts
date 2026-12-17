import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { notifications } from "@/lib/db/schema";
import { and, desc, eq, sql } from "drizzle-orm";

export async function GET() {
  const session = await getSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const items = await db
    .select()
    .from(notifications)
    .where(and(eq(notifications.userId, session.user.id), eq(notifications.tenantId, session.user.tenantId)))
    .orderBy(desc(notifications.createdAt))
    .limit(25);

  return NextResponse.json({
    items,
    unread: items.filter((n) => !n.read).length,
  });
}

export async function PATCH(req: Request) {
  const session = await getSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  if (body?.id) {
    await db
      .update(notifications)
      .set({ read: true })
      .where(and(eq(notifications.id, body.id), eq(notifications.userId, session.user.id)));
  } else {
    await db
      .update(notifications)
      .set({ read: true })
      .where(and(eq(notifications.userId, session.user.id), sql`${notifications.read} = false`));
  }
  return NextResponse.json({ ok: true });
}
