import { NextResponse } from "next/server";
import { guardPermission, errorResponse } from "@/lib/authz/http";
import { revokeAssignment } from "@/lib/services/rbac";

/** Revoke (soft-delete) a role assignment. Never hard-deletes; audit trail is kept. */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("role.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    const result = await revokeAssignment(guard.actor, id);
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
