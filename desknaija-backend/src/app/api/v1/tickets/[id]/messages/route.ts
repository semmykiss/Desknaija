import { z } from "zod";
import {
  handlePublicApiRequest,
  parseApiInput,
  parseApiJsonObject,
} from "@/lib/api/http";
import { serializeApiMessage } from "@/lib/api/serialize";
import { assertApiScopes } from "@/lib/api/scopes";
import { addStaffTicketMessage } from "@/lib/services/staff-tickets";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const messageSchema = z
  .object({
    body: z.string().min(1).max(20_000),
    internal: z.boolean().optional(),
    /** "reply" (default) emails the requester; "replyAll" also emails ticket CCs. */
    replyMode: z.enum(["reply", "replyAll"]).optional(),
  })
  .strict();

/**
 * POST /api/v1/tickets/[id]/messages
 * Public replies need `ticket.reply` (and email the customer when a customer
 * email is on file); internal notes need `ticket.note` and are never emailed.
 */
export async function POST(req: Request, { params }: Params) {
  return handlePublicApiRequest(req, async (ctx) => {
    const { id } = await params;
    const input = parseApiInput(messageSchema, parseApiJsonObject(ctx.rawBody));
    const isInternal = input.internal ?? false;
    assertApiScopes(ctx.actor, [isInternal ? "ticket.note" : "ticket.reply"]);

    const message = await addStaffTicketMessage(ctx.actor, id, {
      body: input.body,
      isInternal,
      replyMode: input.replyMode,
    });
    return { status: 201, body: { data: serializeApiMessage(message) } };
  });
}
