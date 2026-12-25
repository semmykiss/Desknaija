import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import {
  deleteTicketStatus,
  updateTicketStatus,
} from "@/lib/services/ticket-statuses";
import { z } from "zod";

const patchSchema = z.object({
  label: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(300).nullable().optional(),
  stage: z.enum(["open", "pending", "resolved", "closed"]).optional(),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  position: z.number().int().min(0).optional(),
  isActive: z.boolean().optional(),
  isDefault: z.boolean().optional(),
});

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Params) {
  const guard = await guardPermission("customize.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const parsed = patchSchema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const status = await updateTicketStatus(
      guard.actor.tenantId,
      { userId: guard.actor.userId, name: guard.actor.name },
      id,
      parsed.data,
    );
    return NextResponse.json({ status });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  const guard = await guardPermission("customize.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json(
      await deleteTicketStatus(
        guard.actor.tenantId,
        { userId: guard.actor.userId, name: guard.actor.name },
        id,
      ),
    );
  } catch (e) {
    return errorResponse(e);
  }
}
