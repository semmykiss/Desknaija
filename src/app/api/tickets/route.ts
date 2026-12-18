import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse, forbidden } from "@/lib/authz/http";
import { coveredDepartments } from "@/lib/authz/policy";
import { createTicket, listTickets, resolveQueueFilters } from "@/lib/services/tickets";
import { getDefaultDepartment } from "@/lib/services/rbac";
import { activeTenantUser } from "@/lib/authz/tickets";
import { validateTicketFields } from "@/lib/services/ticket-fields";
import { isFeatureEnabled } from "@/lib/features";
import { db } from "@/lib/db";
import { customers, tags, teams, departments, userDepartments, tenants, services } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

const schema = z.object({
  subject: z.string().min(2).max(300),
  body: z.string().min(1),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  /** Ticket type slug; validated against the tenant catalogue when customFields is on. */
  type: z.string().max(60).optional(),
  category: z.string().max(100).optional(),
  customerId: z.string().uuid().optional(),
  channel: z.enum(["email", "portal", "chat", "call", "whatsapp", "api"]).optional(),
  tags: z.array(z.string()).optional(),
  departmentId: z.string().uuid().optional(),
  groupId: z.string().uuid().optional(),
  assigneeId: z.string().uuid().optional(),
  /** Phase 1b: custom field values keyed by field slug. */
  customFields: z.record(z.unknown()).optional(),
  /** Phase 1g: catalogue service this ticket is filed for. */
  serviceId: z.string().uuid().optional(),
});

/** Scoped ticket list. Supports the same filters as the ticket list page. */
export async function GET(req: Request) {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  const sp = new URL(req.url).searchParams;

  // Phase 1e: a shared queue provides base filters; explicit params override.
  const queueId = sp.get("queueId");
  const queueFilters = queueId ? await resolveQueueFilters(actor, queueId) : null;
  if (queueId && !queueFilters) return NextResponse.json({ error: "Queue not found" }, { status: 404 });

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
      departmentId: param("departmentId") ?? queueFilters?.departmentId ?? undefined,
      search: param("search") ?? param("q") ?? undefined,
      sort: param("sort") ?? queueFilters?.sort ?? undefined,
      limit: Math.min(300, Math.max(1, Number(sp.get("limit") ?? 300) || 300)),
    },
    actor
  );
  return NextResponse.json({ tickets });
}

export async function POST(req: Request) {
  const guard = await guardPermission("ticket.create");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const parsed = schema.safeParse(await readJson(req));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const { subject, body, priority, type, category, customerId, channel, tags: ticketTags, groupId, assigneeId, serviceId } = parsed.data;
  const tenantId = actor.tenantId;

  // Phase 1g: the service must exist, be active and belong to this tenant.
  if (serviceId) {
    const [service] = await db
      .select({ id: services.id })
      .from(services)
      .where(and(eq(services.id, serviceId), eq(services.tenantId, tenantId), eq(services.isActive, true)))
      .limit(1);
    if (!service) return NextResponse.json({ error: "Service not found" }, { status: 400 });
  }

  // Department + group must be inside the actor's scope for ticket.create.
  const covered = coveredDepartments(actor, "ticket.create");
  let departmentId: string | null = parsed.data.departmentId ?? null;
  if (departmentId) {
    if (!covered.all && !covered.ids.includes(departmentId)) return forbidden("You cannot create tickets in that department");
    const [dept] = await db
      .select({ id: departments.id, isActive: departments.isActive, isRestricted: departments.isRestricted })
      .from(departments)
      .where(and(eq(departments.id, departmentId), eq(departments.tenantId, tenantId)))
      .limit(1);
    if (!dept || !dept.isActive) return NextResponse.json({ error: "Department not found" }, { status: 400 });
    if (dept.isRestricted && !covered.all && !actor.departmentIds.includes(dept.id)) {
      return forbidden("You are not a member of this restricted department");
    }
  }
  if (groupId) {
    const [group] = await db
      .select({ id: teams.id, departmentId: teams.departmentId, isActive: teams.isActive })
      .from(teams)
      .where(and(eq(teams.id, groupId), eq(teams.tenantId, tenantId)))
      .limit(1);
    if (!group || !group.isActive) return NextResponse.json({ error: "Group not found" }, { status: 400 });
    if (!departmentId) departmentId = group.departmentId;
    if (group.departmentId !== departmentId) return NextResponse.json({ error: "Group does not belong to that department" }, { status: 400 });
    if (!covered.all) {
      const groupCovered = actor.assignments.some(
        (a) =>
          a.permissions.includes("ticket.create") &&
          a.scopeType === "group" &&
          a.scopeId === groupId
      );
      const deptCovered = actor.assignments.some(
        (a) =>
          a.permissions.includes("ticket.create") &&
          a.scopeType === "department" &&
          a.scopeId === group.departmentId
      );
      if (!groupCovered && !deptCovered) return forbidden("You cannot create tickets in that group");
    }
  }
  if (!departmentId) {
    if (covered.all) {
      departmentId = (await getDefaultDepartment(tenantId))?.id ?? null;
    } else {
      departmentId = covered.ids[0] ?? null;
    }
  }
  if (!departmentId) return NextResponse.json({ error: "No department available" }, { status: 400 });

  // Phase 1b: validate ticket type + custom fields against the tenant catalogue.
  let typeValue: string | undefined = type;
  let customFieldsValue: Record<string, unknown> | undefined;
  const [tenantRow] = await db.select({ settings: tenants.settings }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  if (isFeatureEnabled("customFields", tenantRow?.settings)) {
    const result = await validateTicketFields({
      tenantId,
      departmentId,
      type: type ?? null,
      customFields: parsed.data.customFields ?? null,
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
    typeValue = result.typeSlug ?? typeValue;
    customFieldsValue = result.values;
  }

  if (assigneeId) {
    const assignee = await activeTenantUser(tenantId, assigneeId);
    if (!assignee) return NextResponse.json({ error: "Assignee not found" }, { status: 400 });
    const restricted = (
      await db.select({ isRestricted: departments.isRestricted }).from(departments).where(eq(departments.id, departmentId)).limit(1)
    )[0]?.isRestricted;
    if (restricted) {
      // Restricted departments: only members may be assigned their tickets.
      const member = await db
        .select({ userId: userDepartments.userId })
        .from(userDepartments)
        .where(
          and(
            eq(userDepartments.departmentId, departmentId),
            eq(userDepartments.userId, assigneeId),
            eq(userDepartments.isActive, true)
          )
        )
        .limit(1);
      if (!member.length) return NextResponse.json({ error: "Assignee is not a member of this restricted department" }, { status: 400 });
    }
  }

  let customerName = actor.name;
  if (customerId) {
    const [customer] = await db
      .select({ name: customers.name })
      .from(customers)
      .where(and(eq(customers.id, customerId), eq(customers.tenantId, tenantId)))
      .limit(1);
    if (!customer) return NextResponse.json({ error: "Customer not found" }, { status: 404 });
    customerName = customer.name;
  }

  try {
    const ticket = await createTicket({
      tenantId,
      subject,
      body,
      priority,
      type: typeValue,
      category: category || null,
      customerId: customerId ?? null,
      channel: channel ?? "portal",
      departmentId,
      groupId: groupId ?? null,
      assigneeId: assigneeId ?? null,
      tags: ticketTags ?? [],
      authorName: customerName,
      authorId: actor.userId,
      customFields: customFieldsValue,
      serviceId: serviceId ?? null,
    });

    for (const name of ticketTags ?? []) {
      const exists = await db.select({ id: tags.id }).from(tags).where(and(eq(tags.tenantId, tenantId), eq(tags.name, name))).limit(1);
      if (!exists.length) await db.insert(tags).values({ tenantId, name }).onConflictDoNothing();
    }

    return NextResponse.json({ ticket }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
