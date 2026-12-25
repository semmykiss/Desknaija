import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import {
  listEngagementTriggers,
  createEngagementTrigger,
} from "@/lib/services/chat-engagement";
import { z } from "zod";

const createBody = z.object({
  name: z.string().min(2).max(150),
  kind: z.enum([
    "time_on_page",
    "scroll_depth",
    "exit_intent",
    "page_views",
    "url_match",
  ]),
  config: z.record(z.string(), z.unknown()).default({}),
  message: z
    .string()
    .min(1)
    .max(500)
    .default("Need a hand? We're here to help."),
  priority: z.number().int().min(0).max(10000).optional(),
});

export async function GET() {
  const guard = await guardPermission("chat.view");
  if (!guard.ok) return guard.response;
  try {
    return NextResponse.json({
      rows: await listEngagementTriggers(guard.actor.tenantId),
    });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(req: Request) {
  const guard = await guardPermission("chat.manage");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const parsed = createBody.safeParse(body);
  if (!parsed.success)
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 },
    );
  try {
    const row = await createEngagementTrigger({
      tenantId: guard.actor.tenantId,
      actorId: guard.actor.userId,
      actorName: guard.actor.name,
      ...parsed.data,
    });
    return NextResponse.json({ row }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
