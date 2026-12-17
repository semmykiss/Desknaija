import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { tickets } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { addTicketEvent, notifyUsers } from "@/lib/services/events";
import { z } from "zod";

const schema = z.object({
  token: z.string().min(10),
  rating: z.number().int().min(1).max(5),
  comment: z.string().max(1000).optional(),
});

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Please choose a rating." }, { status: 400 });

  const [ticket] = await db.select().from(tickets).where(eq(tickets.csatToken, parsed.data.token)).limit(1);
  if (!ticket) return NextResponse.json({ error: "Survey not found." }, { status: 404 });

  await db
    .update(tickets)
    .set({ satisfactionScore: parsed.data.rating, csatComment: parsed.data.comment?.trim() || null, updatedAt: new Date() })
    .where(eq(tickets.id, ticket.id));

  await addTicketEvent({
    tenantId: ticket.tenantId,
    ticketId: ticket.id,
    type: "csat",
    actorName: "Customer",
    message: `rated the support ${parsed.data.rating}/5${parsed.data.comment?.trim() ? ` — “${parsed.data.comment.trim()}”` : ""}`,
  });

  if (ticket.assigneeId) {
    await notifyUsers(ticket.tenantId, [ticket.assigneeId], {
      title: `CSAT ${parsed.data.rating}/5 received · #${ticket.number}`,
      body: parsed.data.comment?.trim() || ticket.subject,
      type: "csat",
      link: `/dashboard/tickets/${ticket.id}`,
    });
  }

  return NextResponse.json({ ok: true });
}
