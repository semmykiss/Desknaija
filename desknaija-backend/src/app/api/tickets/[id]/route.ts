import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { getTicket } from "@/lib/services/tickets";
import { describeWhatsAppWindowForTicket } from "@/lib/channels/whatsapp-outbound";
import {
  addStaffTicketMessage,
  updateStaffTicket,
  type UpdateStaffTicketInput,
} from "@/lib/services/staff-tickets";
import { z } from "zod";

const patchSchema = z.object({
  /** Any active status key from the tenant's editable status catalogue. */
  status: z.string().min(1).max(60).optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  /** Ticket type slug; validated against the tenant catalogue when customFields is on. */
  type: z.string().max(60).optional(),
  category: z.string().max(100).nullable().optional(),
  assigneeId: z.string().uuid().nullable().optional(),
  teamId: z.string().uuid().nullable().optional(),
  tags: z.array(z.string().max(50)).optional(),
  followers: z.array(z.string().uuid()).optional(),
  subject: z.string().min(2).max(300).optional(),
  /** custom field values keyed by field slug (merged with existing). */
  customFields: z.record(z.unknown()).optional(),
  /** link/unlink a parent ticket (ticketLinks flag). */
  parentTicketId: z.string().uuid().nullable().optional(),
  /** Per-ticket requester email override; null falls back to the customer. */
  requesterEmail: z.string().email().max(320).nullable().optional(),
  /** Ticket CC list used by Reply All. */
  ccs: z.array(z.string().email().max(320)).optional(),
});

/** Ticket detail (staff). Only visible tickets are returned. */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const data = await getTicket(guard.actor.tenantId, id, guard.actor);
  if (!data)
    return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
  const whatsappWindow = await describeWhatsAppWindowForTicket(
    data.ticket,
  ).catch(() => null);
  return NextResponse.json({
    ticket: data.ticket,
    customer: data.customer,
    messages: data.messages,
    events: data.events,
    whatsappWindow: whatsappWindow
      ? {
          open: whatsappWindow.open,
          remainingMs: whatsappWindow.remainingMs,
          lastInboundAt: whatsappWindow.lastInboundAt,
          expiresAt: whatsappWindow.expiresAt,
          serverNow: whatsappWindow.serverNow,
        }
      : null,
  });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;

  const { id } = await params;
  const parsed = patchSchema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  try {
    const ticket = await updateStaffTicket(
      guard.actor,
      id,
      parsed.data as UpdateStaffTicketInput,
    );
    return NextResponse.json({ ticket });
  } catch (e) {
    return errorResponse(e);
  }
}

const replySchema = z.object({
  body: z.string().min(1),
  isInternal: z.boolean().default(false),
  resolve: z.boolean().optional(),
  /** "reply" (default) emails the requester; "replyAll" also emails ticket CCs. */
  replyMode: z.enum(["reply", "replyAll"]).optional(),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;

  const { id } = await params;
  const parsed = replySchema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  try {
    const message = await addStaffTicketMessage(guard.actor, id, {
      body: parsed.data.body,
      isInternal: parsed.data.isInternal,
      resolve: parsed.data.resolve,
      replyMode: parsed.data.replyMode,
    });
    return NextResponse.json({ message }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}

