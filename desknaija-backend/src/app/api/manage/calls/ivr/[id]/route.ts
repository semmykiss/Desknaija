import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { updateIvrMenu } from "@/lib/services/call-center";
import { z } from "zod";

type Params = { params: Promise<{ id: string }> };

const routeSchema = z.object({
  type: z.enum([
    "ticket",
    "department",
    "menu",
    "forward",
    "voicemail",
    "client",
    "hangup",
  ]),
  target: z.string().max(200).optional(),
  label: z.string().max(200).optional(),
});

const patchBody = z.object({
  name: z.string().min(2).max(150).optional(),
  greeting: z.string().min(1).max(2000).optional(),
  routes: z.record(z.string(), routeSchema).optional(),
  fallback: routeSchema.optional(),
  status: z.enum(["active", "disabled"]).optional(),
});

export async function PATCH(req: Request, { params }: Params) {
  const guard = await guardPermission("call.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const parsed = patchBody.safeParse(body);
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const d = parsed.data;
  try {
    const row = await updateIvrMenu({
      tenantId: guard.actor.tenantId,
      actorId: guard.actor.userId,
      actorName: guard.actor.name,
      id,
      patch: {
        name: d.name,
        greeting: d.greeting,
        status: d.status,
        routes: d.routes as
          Record<string, import("@/lib/telephony/ivr").IvrRoute> | undefined,
        fallback: d.fallback as
          import("@/lib/telephony/ivr").IvrRoute | undefined,
      },
    });
    return NextResponse.json({ row });
  } catch (e) {
    return errorResponse(e);
  }
}
