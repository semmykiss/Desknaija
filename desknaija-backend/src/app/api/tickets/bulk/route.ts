import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { canAccessTicket } from "@/lib/authz/policy";
import { authorizeTicket, activeTenantUser } from "@/lib/authz/tickets";
import { updateTicket, type TicketChanges } from "@/lib/services/tickets";
import { db } from "@/lib/db";
import { tickets } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

const schema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(100),
  action: z.enum(["assign", "team", "status", "priority", "add_tag", "type"]),
  value: z.string().nullable(),
});

export async function POST(req: Request) {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const parsed = schema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { ids, action, value } = parsed.data;

  let done = 0;
  const errors: string[] = [];
  const denied: string[] = [];

  for (const ticketId of ids) {
    try {
      let changes: TicketChanges = {};
      let permission: "ticket.assign" | "ticket.update" | "ticket.close" =
        "ticket.update";
      let alsoClose = false;

      if (action === "assign") {
        if (!value) changes = { assigneeId: null };
        else {
          const assignee = await activeTenantUser(actor.tenantId, value);
          if (!assignee) throw new Error("Assignee not found");
          changes = { assigneeId: value };
        }
        permission = "ticket.assign";
      } else if (action === "team") {
        changes = { teamId: value || null };
        permission = "ticket.assign";
      } else if (
        action === "status" &&
        value &&
        ["open", "pending", "resolved", "closed"].includes(value)
      ) {
        changes = { status: value as TicketChanges["status"] };
        alsoClose = value === "resolved" || value === "closed";
      } else if (
        action === "priority" &&
        value &&
        ["low", "medium", "high", "urgent"].includes(value)
      ) {
        changes = { priority: value as TicketChanges["priority"] };
      } else if (action === "type" && value) {
        changes = { type: value };
      } else if (action === "add_tag" && value?.trim()) {
        const [t] = await db
          .select({ tags: tickets.tags })
          .from(tickets)
          .where(
            and(eq(tickets.id, ticketId), eq(tickets.tenantId, actor.tenantId)),
          )
          .limit(1);
        if (!t) {
          errors.push(ticketId);
          continue;
        }
        if (t.tags.includes(value.trim())) {
          done++;
          continue;
        }
        changes = { tags: [...t.tags, value.trim()] };
      } else {
        continue;
      }

      const target = await authorizeTicket(actor, ticketId, permission);
      if (
        alsoClose &&
        !canAccessTicket(actor, target, target.isRestricted, "ticket.close")
      ) {
        denied.push(ticketId);
        continue;
      }

      await updateTicket({
        tenantId: actor.tenantId,
        ticketId,
        actorId: actor.userId,
        actorName: actor.name,
        changes,
      });
      done++;
    } catch (e: any) {
      if (e?.status === 403) denied.push(ticketId);
      else errors.push(ticketId);
    }
  }

  return NextResponse.json({ updated: done, errors, denied });
}
