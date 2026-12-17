import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { updateResource, deleteResource, RESOURCES } from "@/lib/services/resources";

export async function PATCH(req: Request, { params }: { params: Promise<{ resource: string; id: string }> }) {
  const session = await getSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { resource, id } = await params;
  const def = RESOURCES[resource];
  if (!def) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!def.roles.includes(session.user.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const result = await updateResource(resource, id, body, { userId: session.user.id, tenantId: session.user.tenantId });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ row: result.row });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ resource: string; id: string }> }) {
  const session = await getSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { resource, id } = await params;
  const def = RESOURCES[resource];
  if (!def) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!def.roles.includes(session.user.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const result = await deleteResource(resource, id, { userId: session.user.id, tenantId: session.user.tenantId });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true });
}
