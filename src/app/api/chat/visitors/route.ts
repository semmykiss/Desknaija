import { NextResponse } from "next/server";
import { guardPermission } from "@/lib/authz/http";
import { chatRestrictToUserId } from "@/lib/authz/chat";
import { listVisitors } from "@/lib/services/chat";
import { z } from "zod";

const querySchema = z.object({
  status: z.string().optional(),
  search: z.string().optional(),
  limit: z.coerce.number().min(1).max(100).optional().default(50),
});

export async function GET(req: Request) {
  const guard = await guardPermission("chat.view");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const { searchParams } = new URL(req.url);
  const parsed = querySchema.safeParse(Object.fromEntries(searchParams.entries()));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const visitors = await listVisitors({
    tenantId: actor.tenantId,
    status: parsed.data.status,
    search: parsed.data.search,
    limit: parsed.data.limit,
    restrictToUserId: chatRestrictToUserId(actor),
  });

  return NextResponse.json({ visitors });
}
