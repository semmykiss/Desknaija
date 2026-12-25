import { NextResponse } from "next/server";
import { z } from "zod";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { updateDepartment } from "@/lib/services/rbac";

const patchSchema = z.object({
  name: z.string().min(2).max(200).optional(),
  description: z.string().max(500).nullable().optional(),
  isRestricted: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("department.manage");
  if (!guard.ok) return guard.response;
  const parsed = patchSchema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { id } = await params;
  try {
    const department = await updateDepartment(guard.actor, id, parsed.data);
    return NextResponse.json({ department });
  } catch (e) {
    return errorResponse(e);
  }
}
