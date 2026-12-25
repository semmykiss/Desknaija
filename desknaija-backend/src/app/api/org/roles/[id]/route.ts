import { NextResponse } from "next/server";
import { z } from "zod";
import {
  guardTenantPermission,
  readJson,
  errorResponse,
} from "@/lib/authz/http";
import { updateRole, deleteRole } from "@/lib/services/rbac";

const patchSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  description: z.string().max(500).nullable().optional(),
  permissions: z.array(z.string()).max(200).optional(),
  isActive: z.boolean().optional(),
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardTenantPermission("role.manage");
  if (!guard.ok) return guard.response;
  const parsed = patchSchema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { id } = await params;
  try {
    const role = await updateRole(guard.actor, id, parsed.data);
    return NextResponse.json({ role });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardTenantPermission("role.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    const result = await deleteRole(guard.actor, id);
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
