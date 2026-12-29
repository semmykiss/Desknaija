import { NextResponse } from "next/server";
import {
  guardTenantPermission,
  errorResponse,
  notFound,
} from "@/lib/authz/http";
import { isUuid } from "@/lib/authz/actor";
import { resetMemberMfa } from "@/lib/services/members";

/** Admin action: clear a user's TOTP / 2FA enrollment. */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardTenantPermission("user.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isUuid(id)) return notFound("User not found");
  try {
    const result = await resetMemberMfa(guard.actor, id);
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
