import { NextResponse } from "next/server";
import { z } from "zod";
import {
  guardTenantPermission,
  readJson,
  errorResponse,
  notFound,
} from "@/lib/authz/http";
import { isUuid } from "@/lib/authz/actor";
import { updateMember, deleteMember } from "@/lib/services/members";

const patchSchema = z.object({
  name: z.string().trim().min(2).max(200).optional(),
  email: z.string().trim().email().max(320).optional(),
  password: z.string().min(8).max(200).optional(),
  role: z.enum(["admin", "agent", "customer"]).optional(),
  title: z.string().max(150).nullable().optional(),
  departmentId: z.string().uuid().nullable().optional(),
  availability: z.enum(["online", "away", "offline"]).optional(),
  isActive: z.boolean().optional(),
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardTenantPermission("user.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isUuid(id)) return notFound("User not found");
  const parsed = patchSchema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 },
    );
  try {
    const member = await updateMember(guard.actor, id, parsed.data);
    return NextResponse.json({ member });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardTenantPermission("user.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isUuid(id)) return notFound("User not found");
  try {
    const result = await deleteMember(guard.actor, id);
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
