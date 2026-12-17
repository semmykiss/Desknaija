import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { createResource, RESOURCES, updateResource, deleteResource } from "@/lib/services/resources";

export async function POST(req: Request, { params }: { params: Promise<{ resource: string }> }) {
  const session = await getSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { resource } = await params;
  const def = RESOURCES[resource];
  if (!def) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!def.roles.includes(session.user.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const result = await createResource(resource, body, { userId: session.user.id, tenantId: session.user.tenantId });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ row: result.row }, { status: 201 });
}
