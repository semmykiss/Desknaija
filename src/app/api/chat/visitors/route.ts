import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { listVisitors } from "@/lib/services/chat";
import { z } from "zod";

const querySchema = z.object({
  status: z.string().optional(),
  search: z.string().optional(),
  limit: z.coerce.number().min(1).max(100).optional().default(50),
});

export async function GET(req: Request) {
  const session = await getSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const parsed = querySchema.safeParse(Object.fromEntries(searchParams.entries()));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const visitors = await listVisitors({
    tenantId: session.user.tenantId,
    status: parsed.data.status,
    search: parsed.data.search,
    limit: parsed.data.limit,
  });

  return NextResponse.json({ visitors });
}
