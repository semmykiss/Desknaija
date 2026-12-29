import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { createStaffTicket } from "@/lib/services/staff-tickets";
import { listTickets, resolveQueueFilters } from "@/lib/services/tickets";
import { z } from "zod";

const schema = z.object({
  subject: z.string().min(2).max(300),
  body: z.string().min(1),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  /** Ticket type slug; validated against the tenant catalogue when customFields is on. */
  type: z.string().max(60).optional(),
  category: z.string().max(100).optional(),
  customerId: z.string().uuid().optional(),
  channel: z
    .enum([
      "email",
      "portal",
      "chat",
      "call",
      "whatsapp",
      "api",
      "facebook",
      "instagram",
      "x",
      "sms",
    ])
    .optional(),
  tags: z.array(z.string()).optional(),
  departmentId: z.string().uuid().optional(),
  groupId: z.string().uuid().optional(),
  assigneeId: z.string().uuid().optional(),
  /** custom field values keyed by field slug. */
  customFields: z.record(z.unknown()).optional(),
  /** catalogue service this ticket is filed for. */
  serviceId: z.string().uuid().optional(),
});

/** Scoped ticket list. Supports the same filters as the ticket list page. */
export async function GET(req: Request) {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  const sp = new URL(req.url).searchParams;

  // a shared queue provides base filters; explicit params override.
  const queueId = sp.get("queueId");
  const queueFilters = queueId
    ? await resolveQueueFilters(actor, queueId)
    : null;
  if (queueId && !queueFilters)
    return NextResponse.json({ error: "Queue not found" }, { status: 404 });

  const param = (key: string) => sp.get(key) ?? undefined;
  const tickets = await listTickets(
    actor.tenantId,
    {
      queue: param("queue") ?? undefined,
      status: param("status") ?? queueFilters?.status ?? undefined,
      priority: param("priority") ?? queueFilters?.priority ?? undefined,
      channel: param("channel") ?? queueFilters?.channel ?? undefined,
      type: param("type") ?? queueFilters?.type ?? undefined,
      tag: param("tag") ?? queueFilters?.tag ?? undefined,
      assigneeId: param("assigneeId") ?? queueFilters?.assigneeId ?? undefined,
      departmentId:
        param("departmentId") ?? queueFilters?.departmentId ?? undefined,
      search: param("search") ?? param("q") ?? undefined,
      sort: param("sort") ?? queueFilters?.sort ?? undefined,
      limit: Math.min(300, Math.max(1, Number(sp.get("limit") ?? 300) || 300)),
    },
    actor,
  );
  return NextResponse.json({ tickets });
}

export async function POST(req: Request) {
  const guard = await guardPermission("ticket.create");
  if (!guard.ok) return guard.response;

  const parsed = schema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  try {
    const ticket = await createStaffTicket(guard.actor, parsed.data);
    return NextResponse.json({ ticket }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
