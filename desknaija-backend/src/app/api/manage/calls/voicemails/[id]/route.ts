import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { getVoicemail, updateVoicemail } from "@/lib/services/call-voicemail";
import { z } from "zod";

type Params = { params: Promise<{ id: string }> };

const patchBody = z.object({
  status: z.enum(["new", "read", "archived"]),
});

export async function GET(_req: Request, { params }: Params) {
  const guard = await guardPermission("call.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    const row = await getVoicemail(guard.actor.tenantId, id);
    if (!row)
      return NextResponse.json(
        { error: "Voicemail not found" },
        { status: 404 },
      );
    return NextResponse.json({ row });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  const guard = await guardPermission("call.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const parsed = patchBody.safeParse(body);
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid status" }, { status: 400 });
  try {
    const row = await updateVoicemail({
      tenantId: guard.actor.tenantId,
      actorId: guard.actor.userId,
      actorName: guard.actor.name,
      id,
      status: parsed.data.status,
    });
    return NextResponse.json({ row });
  } catch (e) {
    return errorResponse(e);
  }
}
