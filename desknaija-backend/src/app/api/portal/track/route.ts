import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { tickets, customers } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { resolvePortalTenantForRequest } from "@/lib/portal";
import { checkPortalRateLimit } from "@/lib/rate-limit";

const schema = z.object({
  number: z.string().min(1),
  email: z.string().email(),
  tenant: z.string().trim().min(1).max(100).optional(),
});

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json(
      { error: "Enter your ticket number and email." },
      { status: 400 },
    );

  const limited = checkPortalRateLimit(req, "portal_track", {
    limit: 120,
    envVar: "PORTAL_RATE_LIMIT_TRACK",
  });
  if (!limited.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      {
        status: 429,
        headers: { "Retry-After": String(limited.retryAfterSeconds) },
      },
    );
  }

  const digits = parsed.data.number.replace(/[^0-9]/g, "");
  const number = Number(digits);
  if (!number)
    return NextResponse.json(
      { error: "Enter a valid ticket number." },
      { status: 400 },
    );

  const tenant = await resolvePortalTenantForRequest(req, {
    bodyTenant: parsed.data.tenant,
  });
  if (!tenant)
    return NextResponse.json(
      { error: "Workspace not found." },
      { status: 404 },
    );

  const [row] = await db
    .select({
      id: tickets.id,
      number: tickets.number,
      subject: tickets.subject,
      portalToken: tickets.portalToken,
    })
    .from(tickets)
    .innerJoin(customers, eq(tickets.customerId, customers.id))
    .where(
      and(
        eq(tickets.tenantId, tenant.id),
        eq(tickets.number, number),
        eq(customers.email, parsed.data.email.trim().toLowerCase()),
      ),
    )
    .limit(1);

  if (!row?.portalToken)
    return NextResponse.json(
      { error: "We couldn't find a ticket with those details." },
      { status: 404 },
    );
  return NextResponse.json({
    id: row.id,
    token: row.portalToken,
    number: row.number,
    subject: row.subject,
  });
}
