import { NextResponse } from "next/server";
import { z } from "zod";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { canViewScoped } from "@/lib/authz/policy";
import { listGroups, createGroup } from "@/lib/services/rbac";

const createSchema = z.object({
  name: z.string().min(2).max(200),
  description: z.string().max(500).nullable().optional(),
  departmentId: z.string().uuid(),
  memberIds: z.array(z.string().uuid()).max(500).optional(),
});

export async function GET() {
  const guard = await guardPermission("group.view");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  const rows = await listGroups(actor.tenantId);
  const visible = rows.filter((g) =>
    canViewScoped(actor, "group.view", {
      departmentId: g.group.departmentId ?? null,
      groupId: g.group.id,
    }),
  );
  return NextResponse.json({ groups: visible });
}

export async function POST(req: Request) {
  const guard = await guardPermission("group.manage");
  if (!guard.ok) return guard.response;
  const parsed = createSchema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const group = await createGroup(guard.actor, parsed.data);
    return NextResponse.json({ group }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
