import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { db } from "@/lib/db";
import { tenants, customers } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { createTicket } from "@/lib/services/tickets";
import { z } from "zod";

const schema = z.object({
  from: z.string().email(),
  name: z.string().max(200).optional(),
  subject: z.string().min(2).max(300).default("(no subject)"),
  text: z.string().min(1),
  tenantSlug: z.string().optional(),
});

function secretsMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Inbound email → ticket webhook.
 * Configure your email provider (Resend Inbound, Postmark, Mailgun…) to POST here
 * with the header `x-inbound-secret` matching INBOUND_EMAIL_SECRET.
 * There is no built-in fallback secret: if the variable is unset the endpoint
 * refuses every request.
 */
export async function POST(req: Request) {
  const secret = process.env.INBOUND_EMAIL_SECRET;
  const provided = req.headers.get("x-inbound-secret");
  if (!secret || !provided || !secretsMatch(provided, secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  const { from, name, subject, text, tenantSlug } = parsed.data;
  const email = from.toLowerCase();

  const [tenant] = tenantSlug
    ? await db
        .select()
        .from(tenants)
        .where(eq(tenants.slug, tenantSlug))
        .limit(1)
    : await db.select().from(tenants).limit(1);
  if (!tenant)
    return NextResponse.json(
      { error: "No workspace configured" },
      { status: 503 },
    );

  let [customer] = await db
    .select()
    .from(customers)
    .where(and(eq(customers.tenantId, tenant.id), eq(customers.email, email)))
    .limit(1);

  if (!customer) {
    [customer] = await db
      .insert(customers)
      .values({ tenantId: tenant.id, name: name || email.split("@")[0], email })
      .returning();
  }

  try {
    const ticket = await createTicket({
      tenantId: tenant.id,
      subject,
      body: text,
      customerId: customer.id,
      channel: "email",
      authorName: customer.name,
      source: "inbound-email",
    });

    return NextResponse.json(
      { ok: true, ticketId: ticket.id, number: ticket.number },
      { status: 201 },
    );
  } catch (e) {
    console.error("Inbound email failed", e);
    return NextResponse.json(
      { error: "Could not create ticket" },
      { status: 500 },
    );
  }
}
