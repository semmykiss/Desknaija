import { NextResponse } from "next/server";
import {
  guardPermission,
  readJson,
  errorResponse,
  forbidden,
} from "@/lib/authz/http";
import { canAccessTicket } from "@/lib/authz/policy";
import { authorizeTicket } from "@/lib/authz/tickets";
import { db } from "@/lib/db";
import { macros, tickets } from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import {
  addMessage,
  updateTicket,
  type TicketChanges,
} from "@/lib/services/tickets";
import { addTicketEvent } from "@/lib/services/events";
import { z } from "zod";

const schema = z.object({ macroId: z.string().uuid() });

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  const { id } = await params;
  const parsed = schema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const tenantId = actor.tenantId;
  try {
    const target = await authorizeTicket(actor, id, "ticket.update");
    if (!canAccessTicket(actor, target, target.isRestricted, "ticket.reply"))
      return forbidden("Missing permission: ticket.reply");

    const [macro] = await db
      .select()
      .from(macros)
      .where(
        and(eq(macros.id, parsed.data.macroId), eq(macros.tenantId, tenantId)),
      )
      .limit(1);
    if (!macro)
      return NextResponse.json({ error: "Macro not found" }, { status: 404 });

    const [ticket] = await db
      .select()
      .from(tickets)
      .where(and(eq(tickets.id, id), eq(tickets.tenantId, tenantId)))
      .limit(1);
    if (!ticket)
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });

    const changes: TicketChanges = {};
    let replyText: string | null = macro.body?.trim() ? macro.body : null;

    for (const action of macro.actions ?? []) {
      switch (action.type) {
        case "set_status":
          if (
            ["open", "pending", "resolved", "closed"].includes(action.value)
          ) {
            if (
              (action.value === "resolved" || action.value === "closed") &&
              !canAccessTicket(
                actor,
                target,
                target.isRestricted,
                "ticket.close",
              )
            ) {
              return forbidden("This macro needs ticket.close for this ticket");
            }
            changes.status = action.value as TicketChanges["status"];
          }
          break;
        case "set_priority":
          if (["low", "medium", "high", "urgent"].includes(action.value))
            changes.priority = action.value as TicketChanges["priority"];
          break;
        case "set_type":
          changes.type = action.value;
          break;
        case "add_tag":
          if (action.value && !ticket.tags.includes(action.value))
            changes.tags = [...(changes.tags ?? ticket.tags), action.value];
          break;
        case "assign_me":
          changes.assigneeId = actor.userId;
          break;
        case "assign_user":
          changes.assigneeId = action.value;
          break;
        case "reply":
          if (action.value.trim()) replyText = action.value;
          break;
      }
    }
    if (
      changes.assigneeId !== undefined &&
      !canAccessTicket(actor, target, target.isRestricted, "ticket.assign")
    ) {
      return forbidden("Missing permission: ticket.assign");
    }

    if (replyText) {
      await addMessage({
        tenantId,
        ticketId: id,
        authorId: actor.userId,
        authorName: actor.name,
        body: replyText,
        isInternal:
          changes.status === "resolved" || changes.status === "closed",
        resolve: changes.status === "resolved",
      });
    }

    if (Object.keys(changes).length) {
      await updateTicket({
        tenantId,
        ticketId: id,
        actorId: actor.userId,
        actorName: actor.name,
        changes,
      });
    }

    await db
      .update(macros)
      .set({ useCount: sql`${macros.useCount} + 1` })
      .where(eq(macros.id, macro.id));
    await addTicketEvent({
      tenantId,
      ticketId: id,
      type: "macro",
      actorId: actor.userId,
      actorName: actor.name,
      message: `applied macro “${macro.name}”`,
    });

    const [updated] = await db
      .select()
      .from(tickets)
      .where(eq(tickets.id, id))
      .limit(1);
    return NextResponse.json({ ticket: updated });
  } catch (e) {
    return errorResponse(e);
  }
}
