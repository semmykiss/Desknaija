import { NextResponse } from "next/server";
import { z } from "zod";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { setGroupMembers } from "@/lib/services/rbac";

const schema = z.object({ userIds: z.array(z.string().uuid()).max(500) });

export async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("group.manage");
  if (!guard.ok) return guard.response;
  const parsed = schema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { id } = await params;
  try {
    const result = await setGroupMembers(guard.actor, id, parsed.data.userIds);
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
