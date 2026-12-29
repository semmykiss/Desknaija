import { NextResponse } from "next/server";
import { z } from "zod";
import {
  errorResponse,
  forbidden,
  guardPermission,
  readJson,
} from "@/lib/authz/http";
import { authorizeTicket } from "@/lib/authz/tickets";
import { canAccessTicket } from "@/lib/authz/policy";
import {
  listTemplatesForTicket,
  sendWhatsAppTemplateForTicket,
} from "@/lib/services/whatsapp-templates";

type Params = { params: Promise<{ id: string }> };

const sendSchema = z.object({
  templateId: z.string().uuid(),
  parameters: z.array(z.string().max(1024)).max(10).optional(),
});

/** Approved WhatsApp templates available to send on this ticket. */
export async function GET(_req: Request, { params }: Params) {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    await authorizeTicket(guard.actor, id, "ticket.view");
    const templates = await listTemplatesForTicket(guard.actor, id);
    return NextResponse.json({ templates });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Queue an approved template message (allowed outside the 24-hour window). */
export async function POST(req: Request, { params }: Params) {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const parsed = sendSchema.safeParse(await readJson(req));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }
  try {
    const target = await authorizeTicket(guard.actor, id, "ticket.update");
    if (
      !canAccessTicket(
        guard.actor,
        target,
        target.isRestricted,
        "ticket.reply",
      )
    ) {
      return forbidden("Missing permission: ticket.reply");
    }
    const result = await sendWhatsAppTemplateForTicket(guard.actor, id, {
      templateId: parsed.data.templateId,
      parameters: parsed.data.parameters,
    });
    return NextResponse.json(result, { status: 202 });
  } catch (e) {
    return errorResponse(e);
  }
}
