import { NextResponse } from "next/server";
import { z } from "zod";
import {
  guardPermission,
  guardTenantPermission,
  readJson,
  errorResponse,
} from "@/lib/authz/http";
import { coveredDepartments } from "@/lib/authz/policy";
import { listDepartments, createDepartment } from "@/lib/services/rbac";

const createSchema = z.object({
  name: z.string().min(2).max(200),
  description: z.string().max(500).nullable().optional(),
  isRestricted: z.boolean().optional(),
});

export async function GET() {
  const guard = await guardPermission("department.view");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  const rows = await listDepartments(actor.tenantId);
  const covered = coveredDepartments(actor, "department.view");
  const visible = covered.all
    ? rows
    : rows.filter(
        (r) =>
          covered.ids.includes(r.department.id) ||
          actor.departmentIds.includes(r.department.id),
      );
  return NextResponse.json({ departments: visible });
}

export async function POST(req: Request) {
  const guard = await guardTenantPermission("department.manage");
  if (!guard.ok) return guard.response;
  const parsed = createSchema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const department = await createDepartment(guard.actor, parsed.data);
    return NextResponse.json({ department }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
