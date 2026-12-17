import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { tenants, customers } from "@/lib/db/schema";
import { createTicket } from "@/lib/services/tickets";
import { eq, and } from "drizzle-orm";
import { z } from "zod";

const schema = z.object({
  name: z.string().min(2).max(200),
  email: z.string().email(),
  subject: z.string().min(2).max(300),
  body: z.string().min(1),
  category: z.enum(["question", "incident", "problem", "feature"]).optional(),
});

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Please check your details." }, { status: 400 });
  const { name, email, subject, body, category } = parsed.data;

  try {
    // Single-tenant portal demo: pick the first workspace.
    const [tenant] = await db.select().from(tenants).limit(1);
    if (!tenant) return NextResponse.json({ error: "No workspace configured yet." }, { status: 503 });

    const normalizedEmail = email.toLowerCase();
    let [customer] = await db
      .select()
      .from(customers)
      .where(and(eq(customers.tenantId, tenant.id), eq(customers.email, normalizedEmail)))
      .limit(1);

    if (!customer) {
      [customer] = await db
        .insert(customers)
        .values({ tenantId: tenant.id, name, email: normalizedEmail })
        .returning();
    }

    const ticket = await createTicket({
      tenantId: tenant.id,
      subject,
      body,
      customerId: customer.id,
      channel: "portal",
      type: category ?? "question",
      authorName: name,
    });

    return NextResponse.json(
      { ticket, trackingUrl: `/portal/tickets/${ticket.id}?token=${ticket.portalToken}` },
      { status: 201 }
    );
  } catch (err) {
    console.error("Portal ticket error", err);
    return NextResponse.json({ error: "Could not submit request. Try again." }, { status: 500 });
  }
}
