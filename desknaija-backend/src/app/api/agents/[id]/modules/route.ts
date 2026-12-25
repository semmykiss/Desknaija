import { NextResponse } from "next/server";
import { z } from "zod";
import {
  guardActor,
  guardPermission,
  readJson,
  errorResponse,
} from "@/lib/authz/http";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import {
  listAgentModuleAccess,
  resetAgentModules,
  setAgentModules,
} from "@/lib/services/rbac";

const putSchema = z.object({
  modules: z.array(z.unknown()),
  jobDescription: z.string().max(2000).nullable().optional(),
});

async function memberExists(tenantId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, id), eq(users.tenantId, tenantId)))
    .limit(1);
  return Boolean(row);
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("user.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!(await memberExists(guard.actor.tenantId, id)))
    return NextResponse.json({ error: "Member not found" }, { status: 404 });
  const accessMap = await listAgentModuleAccess(guard.actor.tenantId);
  const access = accessMap[id] ?? {
    userId: id,
    modules: [],
    jobDescription: null,
    hasCustomProfile: false,
    effectivePermissions: [],
    updatedAt: null,
  };
  return NextResponse.json({ access });
}

export async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("user.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const parsed = putSchema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const access = await setAgentModules(guard.actor, id, parsed.data);
    return NextResponse.json({ access });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("user.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    const access = await resetAgentModules(guard.actor, id);
    return NextResponse.json({ access });
  } catch (e) {
    return errorResponse(e);
  }
}
