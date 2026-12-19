import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { updatePhoneNumber } from "@/lib/services/call-center";
import { z } from "zod";

type Params = { params: Promise<{ id: string }> };

const patchBody = z.object({
  friendlyName: z.string().max(150).nullable().optional(),
  ivrMenuId: z.string().uuid().nullable().optional(),
  status: z.enum(["active", "disabled"]).optional(),
});

export async function PATCH(req: Request, { params }: Params) {
  const guard = await guardPermission("call.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const body = await readJson(req);
  if (!body) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const parsed = patchBody.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const row = await updatePhoneNumber({
      tenantId: guard.actor.tenantId, actorId: guard.actor.userId, actorName: guard.actor.name,
      id, patch: parsed.data as { friendlyName?: string | null; ivrMenuId?: string | null; status?: string },
    });
    return NextResponse.json({ row });
  } catch (e) {
    return errorResponse(e);
  }
}
