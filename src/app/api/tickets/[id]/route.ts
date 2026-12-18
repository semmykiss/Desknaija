import { NextResponse } from "next/server";
import { guardPermission, readJson, unauthorized, errorResponse, forbidden } from "@/lib/authz/http";
import { canAccessTicket, hasPermission, type Actor } from "@/lib/authz/policy";
import { authorizeTicket, activeTenantUser } from "@/lib/authz/tickets";
import { addMessage, updateTicket, getTicket, type TicketChanges } from "@/lib/services/tickets";
import { validateTicketFields } from "@/lib/services/ticket-fields";
import { isFeatureEnabled } from "@/lib/features";
import { ServiceError } from "@/lib/services/errors";
import { db } from "@/lib/db";
import { teams, departments, userDepartments, tenants, tickets } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

const patchSchema = z.object({
  status: z.enum(["open", "pending", "resolved", "closed"]).optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  /** Ticket type slug; validated against the tenant catalogue when customFields is on. */
  type: z.string().max(60).optional(),
  category: z.string().max(100).nullable().optional(),
  assigneeId: z.string().uuid().nullable().optional(),
  teamId: z.string().uuid().nullable().optional(),
  tags: z.array(z.string().max(50)).optional(),
  followers: z.array(z.string().uuid()).optional(),
  subject: z.string().min(2).max(300).optional(),
  /** Phase 1b: custom field values keyed by field slug (merged with existing). */
  customFields: z.record(z.unknown()).optional(),
  /** Phase 1d: link/unlink a parent ticket (ticketLinks flag). */
  parentTicketId: z.string().uuid().nullable().optional(),
});

async function isDepartmentMember(userId: string, departmentId: string): Promise<boolean> {
  const rows = await db
    .select({ userId: userDepartments.userId })
    .from(userDepartments)
    .where(
      and(
        eq(userDepartments.departmentId, departmentId),
        eq(userDepartments.userId, userId),
        eq(userDepartments.isActive, true)
      )
    )
    .limit(1);
  return rows.length > 0;
}

/** Ticket detail (staff). Only visible tickets are returned. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const data = await getTicket(guard.actor.tenantId, id, guard.actor);
  if (!data) return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
  return NextResponse.json({ ticket: data.ticket, customer: data.customer, messages: data.messages, events: data.events });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const { id } = await params;
  const parsed = patchSchema.safeParse(await readJson(req));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const changes = parsed.data as TicketChanges;

  try {
    const target = await authorizeTicket(actor, id, "ticket.update");

    if (changes.status === "resolved" || changes.status === "closed") {
      if (!canAccessTicket(actor, target, target.isRestricted, "ticket.close")) return forbidden("Missing permission: ticket.close");
    }
    if (changes.assigneeId !== undefined || changes.teamId !== undefined) {
      if (!canAccessTicket(actor, target, target.isRestricted, "ticket.assign")) return forbidden("Missing permission: ticket.assign");
    }
    if (changes.assigneeId) {
      const assignee = await activeTenantUser(actor.tenantId, changes.assigneeId);
      if (!assignee) return NextResponse.json({ error: "Assignee not found" }, { status: 400 });
      if (target.departmentId && target.isRestricted && !(await isDepartmentMember(assignee.id, target.departmentId))) {
        return NextResponse.json({ error: "Assignee is not a member of this restricted department" }, { status: 400 });
      }
    }
    if (changes.teamId) {
      const [group] = await db
        .select({ id: teams.id, departmentId: teams.departmentId, isActive: teams.isActive })
        .from(teams)
        .where(and(eq(teams.id, changes.teamId), eq(teams.tenantId, actor.tenantId)))
        .limit(1);
      if (!group || !group.isActive) return NextResponse.json({ error: "Group not found" }, { status: 400 });
      if (target.departmentId && group.departmentId !== target.departmentId) {
        return NextResponse.json({ error: "Group does not belong to the ticket's department. Transfer the ticket instead." }, { status: 400 });
      }
    }
    if (changes.tags !== undefined && !hasPermission(actor, "ticket.update")) return forbidden();
    if ((changes.type !== undefined || changes.customFields !== undefined) && !canAccessTicket(actor, target, target.isRestricted, "ticket.update")) {
      return forbidden("Missing permission: ticket.update");
    }

    // Phase 1b: validate type + custom fields against the tenant catalogue.
    const [tenantRow] = await db.select({ settings: tenants.settings }).from(tenants).where(eq(tenants.id, actor.tenantId)).limit(1);
    if (isFeatureEnabled("customFields", tenantRow?.settings)) {
      const [row] = await db
        .select({ customFields: tickets.customFields })
        .from(tickets)
        .where(and(eq(tickets.id, id), eq(tickets.tenantId, actor.tenantId)))
        .limit(1);
      const merged = { ...((row?.customFields as Record<string, unknown>) ?? {}), ...(changes.customFields ?? {}) };
      const result = await validateTicketFields({
        tenantId: actor.tenantId,
        departmentId: target.departmentId,
        type: changes.type ?? null,
        customFields: changes.customFields !== undefined ? merged : null,
        checkType: changes.type !== undefined,
        skipRequiredCheck: changes.customFields === undefined,
      });
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
      if (changes.type !== undefined) changes.type = result.typeSlug ?? changes.type;
      if (changes.customFields !== undefined) changes.customFields = result.values;
    }

    // Phase 1d: parent linking is handled separately (cycle-safe, audited).
    const { parentTicketId, ...rest } = changes as TicketChanges & { parentTicketId?: string | null };
    const updated = await updateTicket({
      tenantId: actor.tenantId,
      ticketId: id,
      actorId: actor.userId,
      actorName: actor.name,
      changes: rest,
    });

    if (parentTicketId !== undefined) {
      if (!isFeatureEnabled("ticketLinks", tenantRow?.settings)) {
        return NextResponse.json({ error: "Ticket links are disabled for this workspace" }, { status: 404 });
      }
      const { setParentTicket } = await import("@/lib/services/ticket-links");
      const linked = await setParentTicket(actor, id, parentTicketId);
      return NextResponse.json({ ticket: linked });
    }

    return NextResponse.json({ ticket: updated });
  } catch (e) {
    if (e instanceof ServiceError) return errorResponse(e);
    if (e instanceof Error && /not found|does not belong/i.test(e.message)) {
      return NextResponse.json({ error: e.message }, { status: e.message === "Ticket not found" ? 404 : 400 });
    }
    return errorResponse(e);
  }
}

const replySchema = z.object({
  body: z.string().min(1),
  isInternal: z.boolean().default(false),
  resolve: z.boolean().optional(),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const { id } = await params;
  const parsed = replySchema.safeParse(await readJson(req));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  try {
    const target = await authorizeTicket(actor, id, parsed.data.isInternal ? "ticket.note" : "ticket.reply");
    if (parsed.data.resolve && !canAccessTicket(actor, target, target.isRestricted, "ticket.close")) {
      return forbidden("Missing permission: ticket.close");
    }
    const message = await addMessage({
      tenantId: actor.tenantId,
      ticketId: id,
      authorId: actor.userId,
      authorName: actor.name,
      body: parsed.data.body,
      isInternal: parsed.data.isInternal,
      resolve: parsed.data.resolve,
    });
    return NextResponse.json({ message }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
