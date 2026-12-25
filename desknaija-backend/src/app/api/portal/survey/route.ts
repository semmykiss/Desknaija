import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { tickets } from "@/lib/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import { addTicketEvent, notifyUsers } from "@/lib/services/events";
import { writeAudit } from "@/lib/audit";
import { checkPortalRateLimit } from "@/lib/rate-limit";
import { resolvePortalTenant } from "@/lib/portal";
import { z } from "zod";

const schema = z.object({
  token: z.string().min(10),
  rating: z.number().int().min(1).max(5),
  comment: z.string().max(1000).optional(),
  tenant: z.string().trim().min(1).max(100).optional(),
});

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json(
      { error: "Please choose a rating." },
      { status: 400 },
    );

  const limited = checkPortalRateLimit(req, "portal_survey", {
    limit: 120,
    envVar: "PORTAL_RATE_LIMIT_SURVEY",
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

  const [ticket] = await db
    .select()
    .from(tickets)
    .where(eq(tickets.csatToken, parsed.data.token))
    .limit(1);
  if (!ticket)
    return NextResponse.json({ error: "Survey not found." }, { status: 404 });

  // When a workspace reference is supplied, the survey must belong to it;
  // never accept a cross-workspace reference.
  if (parsed.data.tenant) {
    const tenant = await resolvePortalTenant(parsed.data.tenant);
    if (!tenant || tenant.id !== ticket.tenantId) {
      return NextResponse.json({ error: "Survey not found." }, { status: 404 });
    }
  }

  if (ticket.satisfactionScore != null) {
    return NextResponse.json(
      { error: "This survey has already been submitted." },
      { status: 409 },
    );
  }

  const comment = parsed.data.comment?.trim() || null;
  // Atomic once-only write: guards against two concurrent submissions.
  const [updated] = await db
    .update(tickets)
    .set({
      satisfactionScore: parsed.data.rating,
      csatComment: comment,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(tickets.id, ticket.id),
        eq(tickets.tenantId, ticket.tenantId),
        isNull(tickets.satisfactionScore),
      ),
    )
    .returning({ id: tickets.id });
  if (!updated) {
    return NextResponse.json(
      { error: "This survey has already been submitted." },
      { status: 409 },
    );
  }

  await addTicketEvent({
    tenantId: ticket.tenantId,
    ticketId: ticket.id,
    type: "csat",
    actorName: "Customer",
    message: `rated the support ${parsed.data.rating}/5${comment ? ` - "${comment}"` : ""}`,
  });

  await writeAudit({
    tenantId: ticket.tenantId,
    actorId: null,
    actorName: "Customer",
    action: "ticket.csat_received",
    entityType: "ticket",
    entityId: ticket.id,
    details: {
      rating: parsed.data.rating,
      hasComment: Boolean(comment),
      portal: true,
    },
  });

  if (ticket.assigneeId) {
    await notifyUsers(ticket.tenantId, [ticket.assigneeId], {
      title: `CSAT ${parsed.data.rating}/5 received - #${ticket.number}`,
      body: comment || ticket.subject,
      type: "csat",
      link: `/dashboard/tickets/${ticket.id}`,
    });
  }

  return NextResponse.json({ ok: true });
}
