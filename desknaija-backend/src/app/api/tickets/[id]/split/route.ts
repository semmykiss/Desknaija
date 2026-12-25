import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { splitTicketMessage } from "@/lib/services/ticket-links";
import { z } from "zod";

const schema = z.object({
  messageId: z.string().uuid(),
  subject: z.string().trim().max(300).nullable().optional(),
  body: z.string().max(20000).nullable().optional(),
});

type Params = { params: Promise<{ id: string }> };

/** Split a message out of this ticket into a new child ticket. */
export async function POST(req: Request, { params }: Params) {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const parsed = schema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const result = await splitTicketMessage(
      guard.actor,
      id,
      parsed.data.messageId,
      {
        subject: parsed.data.subject,
        body: parsed.data.body,
      },
    );
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
