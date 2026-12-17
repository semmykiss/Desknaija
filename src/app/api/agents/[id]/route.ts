import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";

const patchSchema = z.object({
  name: z.string().min(2).max(200).optional(),
  title: z.string().max(150).nullable().optional(),
  role: z.enum(["owner", "admin", "agent"]).optional(),
  availability: z.enum(["online", "away", "offline"]).optional(),
});

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const isSelf = session.user.id === id;
  if (!isSelf && !["owner", "admin"].includes(session.user.role))
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const parsed = patchSchema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const data = parsed.data;
  // Only admins can change role; nobody can change their own role.
  if (data.role && (!["owner", "admin"].includes(session.user.role) || isSelf)) delete data.role;

  const [updated] = await db
    .update(users)
    .set({ ...data, updatedAt: new Date() })
    .where(and(eq(users.id, id), eq(users.tenantId, session.user.tenantId)))
    .returning({ id: users.id, name: users.name, role: users.role, availability: users.availability, title: users.title });
  if (!updated) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ agent: updated });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session?.user || !["owner", "admin"].includes(session.user.role))
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await params;
  if (session.user.id === id) return NextResponse.json({ error: "You cannot remove yourself." }, { status: 400 });

  const [target] = await db
    .select({ role: users.role })
    .from(users)
    .where(and(eq(users.id, id), eq(users.tenantId, session.user.tenantId), inArray(users.role, ["owner", "admin", "agent"])))
    .limit(1);
  if (!target) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (target.role === "owner") return NextResponse.json({ error: "The workspace owner cannot be removed." }, { status: 400 });

  await db.delete(users).where(eq(users.id, id));
  return NextResponse.json({ ok: true });
}
