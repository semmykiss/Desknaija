import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { tickets } from "@/lib/db/schema";
import {
  handlePublicApiRequest,
  parseApiInput,
  parseApiJsonObject,
} from "@/lib/api/http";
import {
  serializeApiTicket,
  serializeApiTicketDetail,
} from "@/lib/api/serialize";
import { assertApiScopes, type ApiScope } from "@/lib/api/scopes";
import { getTicket } from "@/lib/services/tickets";
import {
  updateStaffTicket,
  type UpdateStaffTicketInput,
} from "@/lib/services/staff-tickets";
import { resolveStatusStage } from "@/lib/services/ticket-statuses";
import { assertApiStatusKey } from "@/lib/api/status";
import { isUuid } from "@/lib/authz/actor";
import { ServiceError } from "@/lib/services/errors";
import type { PermissionCode } from "@/lib/authz/permissions";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const patchTicketSchema = z
  .object({
    subject: z.string().trim().min(2).max(300).optional(),
    status: z.string().min(1).max(60).optional(),
    priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
    type: z.string().min(1).max(60).optional(),
    category: z.string().trim().max(100).nullable().optional(),
    assigneeId: z.string().uuid().nullable().optional(),
    groupId: z.string().uuid().nullable().optional(),
    tags: z.array(z.string().trim().min(1).max(50)).max(50).optional(),
    customFields: z.record(z.unknown()).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one field to update",
  });

/** GET /api/v1/tickets/[id] - scope: ticket.view */
export async function GET(req: Request, { params }: Params) {
  return handlePublicApiRequest(req, async (ctx) => {
    assertApiScopes(ctx.actor, ["ticket.view"]);
    const { id } = await params;
    if (!isUuid(id))
      throw new ServiceError(404, "Ticket not found", "not_found");
    const data = await getTicket(ctx.actor.tenantId, id, ctx.actor);
    // Tickets outside the key's scope (including restricted departments the
    // key owner does not belong to) are indistinguishable from missing ones.
    if (!data) throw new ServiceError(404, "Ticket not found", "not_found");
    return { status: 200, body: { data: serializeApiTicketDetail(data) } };
  });
}

/** PATCH /api/v1/tickets/[id] - scopes depend on the fields changed. */
export async function PATCH(req: Request, { params }: Params) {
  return handlePublicApiRequest(req, async (ctx) => {
    const { id } = await params;
    const input = parseApiInput(
      patchTicketSchema,
      parseApiJsonObject(ctx.rawBody),
    );
    if (!isUuid(id))
      throw new ServiceError(404, "Ticket not found", "not_found");

    const required = new Set<ApiScope>();
    const changes: UpdateStaffTicketInput = {};
    let basePermission: PermissionCode = "ticket.assign";

    if (input.subject !== undefined) {
      required.add("ticket.update");
      changes.subject = input.subject;
    }
    if (input.priority !== undefined) {
      required.add("ticket.update");
      changes.priority = input.priority;
    }
    if (input.type !== undefined) {
      required.add("ticket.update");
      changes.type = input.type;
    }
    if (input.category !== undefined) {
      required.add("ticket.update");
      changes.category = input.category;
    }
    if (input.tags !== undefined) {
      required.add("ticket.update");
      changes.tags = input.tags;
    }
    if (input.customFields !== undefined) {
      required.add("ticket.update");
      changes.customFields = input.customFields;
    }
    if (input.status !== undefined) {
      // Keys come from the tenant's editable status catalogue; stages decide
      // whether this is a close, a reopen or a plain update.
      await assertApiStatusKey(ctx.actor.tenantId, input.status);
      const stage = await resolveStatusStage(ctx.actor.tenantId, input.status);
      if (stage === "resolved" || stage === "closed") {
        required.add("ticket.close");
      } else {
        // Moving a resolved/closed ticket back to open/pending is a reopen
        // (ticket.close); pausing or resuming an active ticket is a normal update.
        const [current] = await db
          .select({ status: tickets.status })
          .from(tickets)
          .where(
            and(eq(tickets.id, id), eq(tickets.tenantId, ctx.actor.tenantId)),
          )
          .limit(1);
        const currentStage = current
          ? await resolveStatusStage(ctx.actor.tenantId, current.status)
          : "open";
        const reopening =
          currentStage === "resolved" || currentStage === "closed";
        required.add(reopening ? "ticket.close" : "ticket.update");
      }
      changes.status = input.status;
    }
    if (input.assigneeId !== undefined) {
      required.add("ticket.assign");
      changes.assigneeId = input.assigneeId;
    }
    if (input.groupId !== undefined) {
      required.add("ticket.assign");
      changes.teamId = input.groupId;
    }

    assertApiScopes(ctx.actor, [...required]);
    if (required.has("ticket.update")) basePermission = "ticket.update";
    else if (required.has("ticket.close")) basePermission = "ticket.close";

    const updated = await updateStaffTicket(ctx.actor, id, changes, {
      basePermission,
    });
    return { status: 200, body: { data: serializeApiTicket(updated) } };
  });
}
