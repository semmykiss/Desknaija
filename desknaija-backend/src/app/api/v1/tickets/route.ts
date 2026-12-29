import { z } from "zod";
import {
  handlePublicApiRequest,
  parseApiInput,
  parseApiJsonObject,
} from "@/lib/api/http";
import { serializeApiListRow, serializeApiTicket } from "@/lib/api/serialize";
import { assertApiScopes } from "@/lib/api/scopes";
import { createStaffTicket } from "@/lib/services/staff-tickets";
import { listTickets } from "@/lib/services/tickets";
import { assertApiStatusKey } from "@/lib/api/status";

export const dynamic = "force-dynamic";

const listQuerySchema = z
  .object({
    status: z.string().min(1).max(60).optional(),
    priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
    type: z.string().min(1).max(60).optional(),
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
    tag: z.string().min(1).max(50).optional(),
    assigneeId: z.string().uuid().optional(),
    departmentId: z.string().uuid().optional(),
    q: z.string().min(1).max(200).optional(),
    sort: z.enum(["newest", "oldest", "priority", "due", "updated"]).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    offset: z.coerce.number().int().min(0).max(100_000).optional(),
  })
  .strict();

const createTicketSchema = z
  .object({
    subject: z.string().trim().min(2).max(300),
    body: z.string().min(1).max(20_000),
    priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
    type: z.string().min(1).max(60).optional(),
    category: z.string().trim().max(100).optional(),
    customerId: z.string().uuid().optional(),
    departmentId: z.string().uuid().optional(),
    groupId: z.string().uuid().optional(),
    assigneeId: z.string().uuid().optional(),
    tags: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
    customFields: z.record(z.unknown()).optional(),
    serviceId: z.string().uuid().optional(),
  })
  .strict();

/** GET /api/v1/tickets - scope: ticket.view */
export async function GET(req: Request) {
  return handlePublicApiRequest(req, async (ctx) => {
    assertApiScopes(ctx.actor, ["ticket.view"]);
    const query = parseApiInput(
      listQuerySchema,
      Object.fromEntries(ctx.url.searchParams.entries()),
    );
    await assertApiStatusKey(ctx.actor.tenantId, query.status);
    const limit = query.limit ?? 25;
    const offset = query.offset ?? 0;

    const rows = await listTickets(
      ctx.actor.tenantId,
      {
        status: query.status,
        priority: query.priority,
        type: query.type,
        channel: query.channel,
        tag: query.tag,
        assigneeId: query.assigneeId,
        departmentId: query.departmentId,
        search: query.q,
        sort: query.sort === "updated" ? undefined : query.sort,
        limit: limit + 1,
        offset,
      },
      ctx.actor,
    );

    const hasMore = rows.length > limit;
    return {
      status: 200,
      body: {
        data: rows.slice(0, limit).map(serializeApiListRow),
        pagination: { limit, offset, hasMore },
      },
    };
  });
}

/** POST /api/v1/tickets - scope: ticket.create. Tickets are always channel "api". */
export async function POST(req: Request) {
  return handlePublicApiRequest(req, async (ctx) => {
    assertApiScopes(ctx.actor, ["ticket.create"]);
    const input = parseApiInput(
      createTicketSchema,
      parseApiJsonObject(ctx.rawBody),
    );
    const ticket = await createStaffTicket(ctx.actor, {
      ...input,
      channel: "api",
      source: "rest-api",
    });
    return { status: 201, body: { data: serializeApiTicket(ticket) } };
  });
}
