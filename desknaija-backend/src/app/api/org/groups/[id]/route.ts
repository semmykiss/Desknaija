import { NextResponse } from "next/server";
import { z } from "zod";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { updateGroup, deleteGroup } from "@/lib/services/rbac";

const patchSchema = z.object({
  name: z.string().min(2).max(200).optional(),
  description: z.string().max(500).nullable().optional(),
  departmentId: z.string().uuid().optional(),
  isActive: z.boolean().optional(),
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("group.manage");
  if (!guard.ok) return guard.response;
  const parsed = patchSchema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { id } = await params;
  try {
    const group = await updateGroup(guard.actor, id, parsed.data);
    return NextResponse.json({ group });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Hard delete is only allowed for groups without any ticket history (otherwise 409). */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("group.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    const result = await deleteGroup(guard.actor, id);
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
