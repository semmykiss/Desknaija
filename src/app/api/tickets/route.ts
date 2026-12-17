import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { createTicket } from "@/lib/services/tickets";
import { db } from "@/lib/db";
import { customers, tags } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

const schema = z.object({
  subject: z.string().min(2).max(300),
  body: z.string().min(1),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  type: z.enum(["question", "incident", "problem", "feature"]).optional(),
  category: z.string().max(100).optional(),
  customerId: z.string().uuid().optional(),
  channel: z.enum(["email", "portal", "chat", "call", "whatsapp", "api"]).optional(),
  tags: z.array(z.string()).optional(),
});

export async function POST(req: Request) {
  const session = await getSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (session.user.role === "customer") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const { subject, body, priority, type, category, customerId, channel, tags: ticketTags } = parsed.data;
  const tenantId = session.user.tenantId;

  let customerName = session.user.name;
  if (customerId) {
    const [customer] = await db
      .select({ name: customers.name })
      .from(customers)
      .where(and(eq(customers.id, customerId), eq(customers.tenantId, tenantId)))
      .limit(1);
    if (!customer) return NextResponse.json({ error: "Customer not found" }, { status: 404 });
    customerName = customer.name;
  }

  const ticket = await createTicket({
    tenantId,
    subject,
    body,
    priority,
    type,
    category: category || null,
    customerId: customerId ?? null,
    channel: channel ?? "portal",
    tags: ticketTags ?? [],
    authorName: customerName,
    authorId: session.user.id,
  });

  // Ensure any new tags exist in the tag library for filtering.
  for (const name of ticketTags ?? []) {
    const exists = await db.select({ id: tags.id }).from(tags).where(and(eq(tags.tenantId, tenantId), eq(tags.name, name))).limit(1);
    if (!exists.length) await db.insert(tags).values({ tenantId, name }).onConflictDoNothing();
  }

  return NextResponse.json({ ticket }, { status: 201 });
}
