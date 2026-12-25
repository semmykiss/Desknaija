import { NextResponse } from "next/server";
import {
  guardActor,
  readJson,
  errorResponse,
  forbidden,
} from "@/lib/authz/http";
import { hasPermission, hasTenantScope } from "@/lib/authz/policy";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { deactivateUser, reactivateUser } from "@/lib/services/rbac";
import { z } from "zod";

const patchSchema = z.object({
  name: z.string().min(2).max(200).optional(),
  title: z.string().max(150).nullable().optional(),
  /** Legacy role is read-only through this endpoint; use role assignments instead. */
  role: z.enum(["owner", "admin", "agent"]).optional(),
  availability: z.enum(["online", "away", "offline"]).optional(),
  /** true reactivates a deactivated member (requires user.manage). */
  isActive: z.boolean().optional(),
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardActor();
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  const { id } = await params;
  const isSelf = actor.userId === id;

  const parsed = patchSchema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const data = { ...parsed.data };

  if (!isSelf) {
    if (!hasPermission(actor, "user.manage"))
      return forbidden("Missing permission: user.manage");
    // Only tenant-scoped member managers may edit other members.
    if (!hasTenantScope(actor, "user.manage"))
      return forbidden(
        "Editing other members requires tenant-scoped user.manage",
      );
  }
  if (data.role !== undefined) {
    return NextResponse.json(
      {
        error:
          "Legacy role changes are disabled. Grant or revoke role assignments instead.",
      },
      { status: 400 },
    );
  }

  try {
    if (data.isActive !== undefined) {
      if (isSelf)
        return NextResponse.json(
          { error: "You cannot change your own active status" },
          { status: 400 },
        );
      const result = data.isActive
        ? await reactivateUser(actor, id)
        : await deactivateUser(actor, id);
      return NextResponse.json({
        agent: { id: result.id, isActive: data.isActive },
      });
    }

    const patch: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };
    if (data.name !== undefined) patch.name = data.name;
    if (data.title !== undefined) patch.title = data.title;
    if (data.availability !== undefined) patch.availability = data.availability;

    const [updated] = await db
      .update(users)
      .set(patch)
      .where(and(eq(users.id, id), eq(users.tenantId, actor.tenantId)))
      .returning({
        id: users.id,
        name: users.name,
        role: users.role,
        availability: users.availability,
        title: users.title,
      });
    if (!updated)
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ agent: updated });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Hard-deleting members is disabled: members with history are deactivated instead. */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardActor();
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  const { id } = await params;
  if (id === actor.userId)
    return NextResponse.json(
      { error: "You cannot deactivate yourself." },
      { status: 400 },
    );
  try {
    const result = await deactivateUser(actor, id);
    return NextResponse.json({
      ok: true,
      agent: {
        id: result.id,
        isActive: false,
        deactivatedAt: (result as any).deactivatedAt ?? null,
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
