import { NextResponse } from "next/server";
import { z } from "zod";
import {
  guardTenantPermission,
  readJson,
  errorResponse,
  notFound,
} from "@/lib/authz/http";
import { isUuid } from "@/lib/authz/actor";
import { resetMemberPassword } from "@/lib/services/members";

const schema = z.object({
  password: z.string().min(8).max(200),
});

/** Admin action: set a new password for a workspace user. */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardTenantPermission("user.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isUuid(id)) return notFound("User not found");
  const parsed = schema.safeParse(await readJson(req));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 },
    );
  }
  try {
    const result = await resetMemberPassword(guard.actor, id, parsed.data.password);
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
