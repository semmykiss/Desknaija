import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { updateTicket, type TicketChanges } from "@/lib/services/tickets";
import { z } from "zod";

const schema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(100),
  action: z.enum(["assign", "team", "status", "priority", "add_tag", "type"]),
  value: z.string().nullable(),
});

export async function POST(req: Request) {
  const session = await getSession();
  if (!session?.user || session.user.role === "customer")
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { ids, action, value } = parsed.data;

  let done = 0;
  const errors: string[] = [];
  for (const ticketId of ids) {
    try {
      let changes: TicketChanges = {};
      if (action === "assign") changes = { assigneeId: value || null };
      else if (action === "team") changes = { teamId: value || null };
      else if (action === "status" && value && ["open", "pending", "resolved", "closed"].includes(value))
        changes = { status: value as TicketChanges["status"] };
      else if (action === "priority" && value && ["low", "medium", "high", "urgent"].includes(value))
        changes = { priority: value as TicketChanges["priority"] };
      else if (action === "type" && value) changes = { type: value };
      else if (action === "add_tag" && value?.trim()) {
        const { db } = await import("@/lib/db");
        const { tickets } = await import("@/lib/db/schema");
        const { and, eq } = await import("drizzle-orm");
        const [t] = await db.select({ tags: tickets.tags }).from(tickets).where(and(eq(tickets.id, ticketId), eq(tickets.tenantId, session.user.tenantId))).limit(1);
        if (!t) continue;
        if (t.tags.includes(value.trim())) { done++; continue; }
        changes = { tags: [...t.tags, value.trim()] };
      } else continue;

      await updateTicket({
        tenantId: session.user.tenantId,
        ticketId,
        actorId: session.user.id,
        actorName: session.user.name,
        changes,
      });
      done++;
    } catch (e) {
      errors.push(ticketId);
    }
  }

  return NextResponse.json({ updated: done, errors });
}
