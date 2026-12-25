import { NextResponse } from "next/server";
import { z } from "zod";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { listAssignments, assignRole } from "@/lib/services/rbac";

const createSchema = z.object({
  userId: z.string().uuid(),
  roleId: z.string().uuid(),
  scopeType: z.enum(["own", "group", "department", "tenant"]),
  scopeId: z.string().uuid().nullable().optional(),
});

export async function GET() {
  const guard = await guardPermission("role.view");
  if (!guard.ok) return guard.response;
  const assignments = await listAssignments(guard.actor.tenantId, guard.actor);
  return NextResponse.json({ assignments });
}

export async function POST(req: Request) {
  const guard = await guardPermission("role.manage");
  if (!guard.ok) return guard.response;
  const parsed = createSchema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const assignment = await assignRole(guard.actor, {
      userId: parsed.data.userId,
      roleId: parsed.data.roleId,
      scopeType: parsed.data.scopeType,
      scopeId: parsed.data.scopeId ?? null,
    });
    return NextResponse.json({ assignment }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
