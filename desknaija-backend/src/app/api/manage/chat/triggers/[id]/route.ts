import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import {
  updateEngagementTrigger,
  disableEngagementTrigger,
} from "@/lib/services/chat-engagement";
import { z } from "zod";

type Params = { params: Promise<{ id: string }> };

const patchBody = z.object({
  name: z.string().min(2).max(150).optional(),
  kind: z
    .enum([
      "time_on_page",
      "scroll_depth",
      "exit_intent",
      "page_views",
      "url_match",
    ])
    .optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  message: z.string().min(1).max(500).optional(),
  priority: z.number().int().min(0).max(10000).optional(),
  status: z.enum(["active", "disabled"]).optional(),
});

export async function PATCH(req: Request, { params }: Params) {
  const guard = await guardPermission("chat.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const parsed = patchBody.safeParse(body);
  if (!parsed.success)
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 },
    );
  try {
    const row = await updateEngagementTrigger({
      tenantId: guard.actor.tenantId,
      actorId: guard.actor.userId,
      actorName: guard.actor.name,
      id,
      patch: parsed.data,
    });
    return NextResponse.json({ row });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  const guard = await guardPermission("chat.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    const row = await disableEngagementTrigger({
      tenantId: guard.actor.tenantId,
      actorId: guard.actor.userId,
      actorName: guard.actor.name,
      id,
    });
    return NextResponse.json({ row });
  } catch (e) {
    return errorResponse(e);
  }
}
