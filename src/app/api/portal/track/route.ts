import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { tickets, customers } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

const schema = z.object({ number: z.string().min(1), email: z.string().email() });

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Enter your ticket number and email." }, { status: 400 });

  const digits = parsed.data.number.replace(/[^0-9]/g, "");
  const number = Number(digits);
  if (!number) return NextResponse.json({ error: "Enter a valid ticket number." }, { status: 400 });

  const [row] = await db
    .select({ id: tickets.id, portalToken: tickets.portalToken })
    .from(tickets)
    .innerJoin(customers, eq(tickets.customerId, customers.id))
    .where(and(eq(tickets.number, number), eq(customers.email, parsed.data.email.toLowerCase())))
    .limit(1);

  if (!row?.portalToken) return NextResponse.json({ error: "We couldn't find a ticket with those details." }, { status: 404 });
  return NextResponse.json({ id: row.id, token: row.portalToken });
}
