import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import {
  createResource,
  listResources,
  RESOURCES,
} from "@/lib/services/resources";
import { createGroup } from "@/lib/services/rbac";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ resource: string }> },
) {
  const { resource } = await params;
  const def = RESOURCES[resource];
  if (!def) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const guard = await guardPermission(def.viewPermission);
  if (!guard.ok) return guard.response;
  const rows = await listResources(resource, guard.actor);
  return NextResponse.json({ rows });
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ resource: string }> },
) {
  const { resource } = await params;
  const def = RESOURCES[resource];
  if (!def) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const guard = await guardPermission(def.managePermission);
  if (!guard.ok) return guard.response;

  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  try {
    if (resource === "teams") {
      // Groups live inside a department and go through the organisation service.
      const group = await createGroup(guard.actor, {
        name: String(body.name ?? ""),
        description:
          typeof body.description === "string" ? body.description : null,
        departmentId: String(body.departmentId ?? ""),
        memberIds: Array.isArray(body.memberIds)
          ? (body.memberIds as string[])
          : [],
      });
      return NextResponse.json({ row: group }, { status: 201 });
    }
    const result = await createResource(resource, body, guard.actor);
    if (!result.ok)
      return NextResponse.json(
        { error: result.error },
        { status: result.status },
      );
    return NextResponse.json({ row: result.row }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
