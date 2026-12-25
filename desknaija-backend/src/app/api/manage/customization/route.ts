import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import {
  getWorkspaceCustomization,
  updateWorkspaceCustomization,
} from "@/lib/services/workspace-studio";

/** Current workspace terminology + industry selection. */
export async function GET() {
  const guard = await guardPermission("customize.manage");
  if (!guard.ok) return guard.response;
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, guard.actor.tenantId))
    .limit(1);
  if (!tenant)
    return NextResponse.json({ error: "Workspace not found" }, { status: 404 });
  return NextResponse.json({
    customization: getWorkspaceCustomization(tenant.settings),
  });
}

/** Update terminology overrides and/or the selected industry key. */
export async function PATCH(req: Request) {
  const guard = await guardPermission("customize.manage");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const customization = await updateWorkspaceCustomization(guard.actor, {
      ...(body.terminology !== undefined
        ? { terminology: body.terminology }
        : {}),
      ...(body.industry !== undefined ? { industry: body.industry } : {}),
    });
    return NextResponse.json({ customization });
  } catch (e) {
    return errorResponse(e);
  }
}
