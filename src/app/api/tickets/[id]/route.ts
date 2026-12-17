import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { addMessage, updateTicket, type TicketChanges } from "@/lib/services/tickets";
import { z } from "zod";

const patchSchema = z.object({
  status: z.enum(["open", "pending", "resolved", "closed"]).optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  type: z.enum(["question", "incident", "problem", "feature"]).optional(),
  category: z.string().max(100).nullable().optional(),
  assigneeId: z.string().uuid().nullable().optional(),
  teamId: z.string().uuid().nullable().optional(),
  tags: z.array(z.string().max(50)).optional(),
  followers: z.array(z.string().uuid()).optional(),
  subject: z.string().min(2).max(300).optional(),
});

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session?.user || session.user.role === "customer")
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const parsed = patchSchema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  try {
    const updated = await updateTicket({
      tenantId: session.user.tenantId,
      ticketId: id,
      actorId: session.user.id,
      actorName: session.user.name,
      changes: parsed.data as TicketChanges,
    });
    return NextResponse.json({ ticket: updated });
  } catch {
    return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
  }
}

const replySchema = z.object({
  body: z.string().min(1),
  isInternal: z.boolean().default(false),
  resolve: z.boolean().optional(),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session?.user || session.user.role === "customer")
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const parsed = replySchema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  try {
    const message = await addMessage({
      tenantId: session.user.tenantId,
      ticketId: id,
      authorId: session.user.id,
      authorName: session.user.name,
      body: parsed.data.body,
      isInternal: parsed.data.isInternal,
      resolve: parsed.data.resolve,
    });
    return NextResponse.json({ message }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
  }
}
