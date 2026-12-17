import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { tickets } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { addCustomerMessage } from "@/lib/services/tickets";
import { z } from "zod";

const schema = z.object({ token: z.string().min(10), body: z.string().min(1).max(5000) });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Please write a message." }, { status: 400 });

  const [ticket] = await db
    .select({ id: tickets.id, tenantId: tickets.tenantId, portalToken: tickets.portalToken })
    .from(tickets)
    .where(and(eq(tickets.id, id), eq(tickets.portalToken, parsed.data.token)))
    .limit(1);
  if (!ticket) return NextResponse.json({ error: "Ticket not found." }, { status: 404 });

  try {
    const message = await addCustomerMessage({ tenantId: ticket.tenantId, ticketId: ticket.id, body: parsed.data.body });
    return NextResponse.json({ message }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "Could not send your reply." }, { status: 400 });
  }
}
