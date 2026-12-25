import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import {
  createTicketStatus,
  listTicketStatuses,
} from "@/lib/services/ticket-statuses";
import { z } from "zod";

const createSchema = z.object({
  key: z.string().trim().min(2).max(60).optional(),
  label: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).nullable().optional(),
  stage: z.enum(["open", "pending", "resolved", "closed"]).optional(),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  position: z.number().int().min(0).optional(),
  isActive: z.boolean().optional(),
});

/** List editable ticket statuses (any ticket viewer). */
export async function GET() {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;
  try {
    return NextResponse.json({
      statuses: await listTicketStatuses(guard.actor.tenantId),
    });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Create a custom ticket status. */
export async function POST(req: Request) {
  const guard = await guardPermission("customize.manage");
  if (!guard.ok) return guard.response;
  const parsed = createSchema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const status = await createTicketStatus(
      guard.actor.tenantId,
      { userId: guard.actor.userId, name: guard.actor.name },
      parsed.data,
    );
    return NextResponse.json({ status }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
