import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import {
  updateResource,
  deleteResource,
  RESOURCES,
} from "@/lib/services/resources";
import { updateGroup, setGroupMembers } from "@/lib/services/rbac";

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ resource: string; id: string }> },
) {
  const { resource, id } = await params;
  const def = RESOURCES[resource];
  if (!def) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const guard = await guardPermission(def.managePermission);
  if (!guard.ok) return guard.response;

  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  try {
    if (resource === "teams") {
      const group = await updateGroup(guard.actor, id, {
        name: typeof body.name === "string" ? body.name : undefined,
        description:
          typeof body.description === "string" || body.description === null
            ? (body.description as string | null)
            : undefined,
        departmentId:
          typeof body.departmentId === "string" ? body.departmentId : undefined,
        isActive:
          typeof body.isActive === "boolean" ? body.isActive : undefined,
      });
      if (Array.isArray(body.memberIds)) {
        await setGroupMembers(guard.actor, id, body.memberIds as string[]);
      }
      return NextResponse.json({ row: group });
    }
    const result = await updateResource(resource, id, body, guard.actor);
    if (!result.ok)
      return NextResponse.json(
        { error: result.error },
        { status: result.status },
      );
    return NextResponse.json({ row: result.row });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ resource: string; id: string }> },
) {
  const { resource, id } = await params;
  const def = RESOURCES[resource];
  if (!def) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const guard = await guardPermission(def.managePermission);
  if (!guard.ok) return guard.response;

  const result = await deleteResource(resource, id, guard.actor);
  if (!result.ok)
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  return NextResponse.json({ ok: true });
}
