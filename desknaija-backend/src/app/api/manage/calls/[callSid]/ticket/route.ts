import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { createTicketFromCall } from "@/lib/services/call-center";
import { z } from "zod";

type Params = { params: Promise<{ callSid: string }> };

const bodySchema = z.object({
  subject: z.string().max(300).optional(),
  body: z.string().max(20000).optional(),
  departmentId: z.string().uuid().nullable().optional(),
});

export async function POST(req: Request, { params }: Params) {
  const guard = await guardPermission("call.manage");
  if (!guard.ok) return guard.response;
  const { callSid } = await params;
  const body = await readJson(req);
  const parsed = bodySchema.safeParse(body ?? {});
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const ticket = await createTicketFromCall({
      tenantId: guard.actor.tenantId,
      actorId: guard.actor.userId,
      actorName: guard.actor.name,
      callSid,
      ...parsed.data,
    });
    return NextResponse.json({ ticket }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
