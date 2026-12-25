import { NextResponse } from "next/server";
import { z } from "zod";
import {
  guardPermission,
  guardTenantPermission,
  readJson,
  errorResponse,
} from "@/lib/authz/http";
import { PERMISSIONS, PERMISSION_CODES } from "@/lib/authz/permissions";
import { listRoles, createRole } from "@/lib/services/rbac";

const createSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(500).nullable().optional(),
  permissions: z.array(z.string()).max(200).default([]),
});

export async function GET() {
  const guard = await guardPermission("role.view");
  if (!guard.ok) return guard.response;
  const roles = await listRoles(guard.actor.tenantId);
  return NextResponse.json({
    roles,
    permissions: PERMISSION_CODES.map((code) => ({
      code,
      ...PERMISSIONS[code],
    })),
  });
}

export async function POST(req: Request) {
  const guard = await guardTenantPermission("role.manage");
  if (!guard.ok) return guard.response;
  const parsed = createSchema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const role = await createRole(guard.actor, parsed.data);
    return NextResponse.json({ role }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
