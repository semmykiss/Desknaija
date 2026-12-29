/**
 * Durable WhatsApp active-conversation uniqueness (Phase 3).
 *
 * One non-resolved ticket per (tenant, business-number connection, customer
 * wa_id). The unique key on `whatsapp_active_conversations` is the source of
 * truth and is claimed atomically before ticket creation, so duplicate
 * webhooks, retries and concurrent workers can never open a second active
 * ticket for the same contact on the same business number. Resolving/closing
 * the ticket releases the slot; the next inbound message then creates a new
 * ticket.
 */
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  tickets,
  whatsappActiveConversations,
} from "@/lib/db/schema";
import { ServiceError } from "@/lib/services/errors";
import { resolveStatusStage } from "@/lib/services/ticket-statuses";
import { createTicket, type CreateTicketInput } from "@/lib/services/tickets";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type WhatsAppConversationKey = {
  tenantId: string;
  connectionId: string;
  waId: string;
};

export type ActiveClaim =
  | { claimed: true; lockId: string }
  | { claimed: false; ticketId: string };

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Pure helper used by tests and callers: resolved/closed tickets are inactive. */
export function isActiveTicketStage(stage: string): boolean {
  return stage !== "resolved" && stage !== "closed";
}

export function normalizeWaId(value: string): string {
  return value.replace(/[^0-9]/g, "");
}

export function whatsAppConversationKeyFromTicket(ticket: {
  metadata?: Record<string, unknown> | null;
}): { connectionId: string; waId: string } | null {
  const metadata = ticket.metadata ?? {};
  const connectionId =
    typeof metadata.whatsappConnectionId === "string"
      ? metadata.whatsappConnectionId
      : "";
  const waId =
    typeof metadata.whatsappWaId === "string"
      ? normalizeWaId(metadata.whatsappWaId)
      : "";
  if (!UUID_RE.test(connectionId) || !waId) return null;
  return { connectionId, waId };
}

async function ticketStage(
  tenantId: string,
  ticketId: string,
): Promise<{ id: string; stage: string } | null> {
  const [row] = await db
    .select({ id: tickets.id, status: tickets.status })
    .from(tickets)
    .where(and(eq(tickets.id, ticketId), eq(tickets.tenantId, tenantId)))
    .limit(1);
  if (!row) return null;
  const stage = await resolveStatusStage(tenantId, row.status);
  return { id: row.id, stage };
}

/**
 * Durable lookup of the active ticket for a contact on a business number.
 * Returns null when the slot is free or only points at a resolved/closed
 * (stale) ticket.
 */
export async function findActiveConversationTicket(
  key: WhatsAppConversationKey,
): Promise<{ id: string } | null> {
  const [row] = await db
    .select({ ticketId: whatsappActiveConversations.ticketId })
    .from(whatsappActiveConversations)
    .where(
      and(
        eq(whatsappActiveConversations.tenantId, key.tenantId),
        eq(whatsappActiveConversations.connectionId, key.connectionId),
        eq(whatsappActiveConversations.waId, key.waId),
      ),
    )
    .limit(1);
  if (!row?.ticketId) return null;
  const current = await ticketStage(key.tenantId, row.ticketId);
  if (!current || !isActiveTicketStage(current.stage)) return null;
  return { id: current.id };
}

/**
 * Atomically claim the active-conversation slot before creating a ticket.
 * Returns the existing ticket id when another request/worker already owns an
 * active conversation for this contact. Stale slots (ticket resolved/closed)
 * are reclaimed. A slot whose ticket is still being created is awaited
 * briefly and then retried.
 */
export async function claimActiveConversation(
  key: WhatsAppConversationKey,
): Promise<ActiveClaim> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const inserted = await db
      .insert(whatsappActiveConversations)
      .values({
        tenantId: key.tenantId,
        connectionId: key.connectionId,
        waId: key.waId,
        ticketId: null,
      })
      .onConflictDoNothing()
      .returning({ id: whatsappActiveConversations.id });
    if (inserted.length) {
      return { claimed: true, lockId: inserted[0].id };
    }

    const [existing] = await db
      .select({
        id: whatsappActiveConversations.id,
        ticketId: whatsappActiveConversations.ticketId,
      })
      .from(whatsappActiveConversations)
      .where(
        and(
          eq(whatsappActiveConversations.tenantId, key.tenantId),
          eq(whatsappActiveConversations.connectionId, key.connectionId),
          eq(whatsappActiveConversations.waId, key.waId),
        ),
      )
      .limit(1);
    if (!existing) continue;

    if (existing.ticketId) {
      const current = await ticketStage(key.tenantId, existing.ticketId);
      if (current && isActiveTicketStage(current.stage)) {
        return { claimed: false, ticketId: current.id };
      }
      // Stale slot (resolved/closed/missing ticket): release it atomically and
      // retry the claim. Only one contender wins the delete/insert race.
      await db
        .delete(whatsappActiveConversations)
        .where(
          and(
            eq(whatsappActiveConversations.id, existing.id),
            eq(whatsappActiveConversations.ticketId, existing.ticketId),
          ),
        );
      continue;
    }

    // Another request claimed the slot and is creating the ticket. Wait for it
    // to link the ticket id, then re-evaluate.
    for (let poll = 0; poll < 20; poll++) {
      await sleep(50);
      const [waiting] = await db
        .select({ ticketId: whatsappActiveConversations.ticketId })
        .from(whatsappActiveConversations)
        .where(eq(whatsappActiveConversations.id, existing.id))
        .limit(1);
      if (!waiting) break;
      if (waiting.ticketId) {
        const current = await ticketStage(key.tenantId, waiting.ticketId);
        if (current && isActiveTicketStage(current.stage)) {
          return { claimed: false, ticketId: current.id };
        }
        break;
      }
    }
  }
  throw new ServiceError(
    503,
    "WhatsApp conversation is being created; please retry the message",
  );
}

/** Link the freshly created ticket to the claimed slot. */
export async function linkActiveConversationTicket(
  lockId: string,
  ticketId: string,
): Promise<boolean> {
  const updated = await db
    .update(whatsappActiveConversations)
    .set({ ticketId, updatedAt: new Date() })
    .where(
      and(
        eq(whatsappActiveConversations.id, lockId),
        isNull(whatsappActiveConversations.ticketId),
      ),
    )
    .returning({ id: whatsappActiveConversations.id });
  return updated.length > 0;
}

export async function releaseActiveConversationLock(
  lockId: string,
): Promise<void> {
  await db
    .delete(whatsappActiveConversations)
    .where(eq(whatsappActiveConversations.id, lockId));
}

/** Release the active slot when a ticket reaches resolved/closed. */
export async function releaseActiveConversationForTicket(
  tenantId: string,
  ticketId: string,
): Promise<void> {
  await db
    .delete(whatsappActiveConversations)
    .where(
      and(
        eq(whatsappActiveConversations.tenantId, tenantId),
        eq(whatsappActiveConversations.ticketId, ticketId),
      ),
    );
}

/**
 * Throw 409 when reopening this WhatsApp ticket would create a second active
 * conversation for the contact on the same business number.
 */
export async function assertCanActivateWhatsAppTicket(
  tenantId: string,
  ticket: { id: string; metadata?: Record<string, unknown> | null },
): Promise<void> {
  const key = whatsAppConversationKeyFromTicket(ticket);
  if (!key) return;
  const active = await findActiveConversationTicket({ tenantId, ...key });
  if (active && active.id !== ticket.id) {
    throw new ServiceError(
      409,
      "Another active WhatsApp ticket already exists for this contact on this business number.",
    );
  }
}

/** Re-acquire the active slot for a reopened WhatsApp ticket (idempotent). */
export async function activateWhatsAppConversationForTicket(
  tenantId: string,
  ticket: { id: string; metadata?: Record<string, unknown> | null },
): Promise<void> {
  const key = whatsAppConversationKeyFromTicket(ticket);
  if (!key) return;
  const existing = await findActiveConversationTicket({ tenantId, ...key });
  if (existing) {
    if (existing.id === ticket.id) return;
    throw new ServiceError(
      409,
      "Another active WhatsApp ticket already exists for this contact on this business number.",
    );
  }
  // Remove any stale slot for the contact first, then insert ours.
  await db
    .delete(whatsappActiveConversations)
    .where(
      and(
        eq(whatsappActiveConversations.tenantId, tenantId),
        eq(whatsappActiveConversations.connectionId, key.connectionId),
        eq(whatsappActiveConversations.waId, key.waId),
        isNull(whatsappActiveConversations.ticketId),
      ),
    );
  const [slot] = await db
    .select({ ticketId: whatsappActiveConversations.ticketId })
    .from(whatsappActiveConversations)
    .where(
      and(
        eq(whatsappActiveConversations.tenantId, tenantId),
        eq(whatsappActiveConversations.connectionId, key.connectionId),
        eq(whatsappActiveConversations.waId, key.waId),
      ),
    )
    .limit(1);
  if (slot) {
    if (slot.ticketId === ticket.id) return;
    if (slot.ticketId) {
      const current = await ticketStage(tenantId, slot.ticketId);
      if (current && isActiveTicketStage(current.stage)) {
        throw new ServiceError(
          409,
          "Another active WhatsApp ticket already exists for this contact on this business number.",
        );
      }
      await db
        .delete(whatsappActiveConversations)
        .where(
          and(
            eq(whatsappActiveConversations.tenantId, tenantId),
            eq(whatsappActiveConversations.connectionId, key.connectionId),
            eq(whatsappActiveConversations.waId, key.waId),
            eq(whatsappActiveConversations.ticketId, slot.ticketId),
          ),
        );
    } else {
      await db
        .delete(whatsappActiveConversations)
        .where(
          and(
            eq(whatsappActiveConversations.tenantId, tenantId),
            eq(whatsappActiveConversations.connectionId, key.connectionId),
            eq(whatsappActiveConversations.waId, key.waId),
            isNull(whatsappActiveConversations.ticketId),
          ),
        );
    }
  }
  await db
    .insert(whatsappActiveConversations)
    .values({
      tenantId,
      connectionId: key.connectionId,
      waId: key.waId,
      ticketId: ticket.id,
    })
    .onConflictDoNothing();
}

/**
 * Create a new WhatsApp ticket under the durable active-conversation slot, or
 * reuse the existing active ticket when another message/worker won the race.
 */
export async function createOrReuseWhatsAppTicket(args: {
  tenantId: string;
  connectionId: string;
  phoneNumberId: string;
  waId: string;
  ticket: Omit<CreateTicketInput, "metadata" | "tenantId" | "channel"> & {
    metadata?: Record<string, unknown>;
  };
}): Promise<{
  id: string;
  number: number;
  subject: string;
  departmentId: string | null;
  groupId: string | null;
  messageId?: string | null;
  created: boolean;
}> {
  const key = {
    tenantId: args.tenantId,
    connectionId: args.connectionId,
    waId: args.waId,
  };
  const claim = await claimActiveConversation(key);
  if (!claim.claimed) {
    const [existing] = await db
      .select({
        id: tickets.id,
        number: tickets.number,
        subject: tickets.subject,
        departmentId: tickets.departmentId,
        groupId: tickets.groupId,
      })
      .from(tickets)
      .where(
        and(
          eq(tickets.id, claim.ticketId),
          eq(tickets.tenantId, args.tenantId),
        ),
      )
      .limit(1);
    if (existing) return { ...existing, created: false };
    throw new ServiceError(409, "Active WhatsApp conversation could not be resolved");
  }

  let created: {
    id: string;
    number: number;
    subject: string;
    departmentId: string | null;
    groupId: string | null;
    messageId?: string | null;
  };
  try {
    const ticket = await createTicket({
      ...args.ticket,
      tenantId: args.tenantId,
      channel: "whatsapp",
      source: "whatsapp-cloud",
      metadata: {
        ...(args.ticket.metadata ?? {}),
        whatsappConnectionId: args.connectionId,
        whatsappPhoneNumberId: args.phoneNumberId,
        whatsappWaId: args.waId,
      },
    });
    created = {
      id: ticket.id,
      number: ticket.number,
      subject: ticket.subject,
      departmentId: ticket.departmentId,
      groupId: ticket.groupId,
      messageId: ticket.messageId ?? null,
    };
  } catch (error) {
    await releaseActiveConversationLock(claim.lockId).catch(() => {});
    throw error;
  }

  const linked = await linkActiveConversationTicket(claim.lockId, created.id);
  if (!linked) {
    // Extremely unlikely (only if another actor released/reclaimed the slot);
    // remove the duplicate ticket and return whichever ticket owns the slot.
    const active = await findActiveConversationTicket(key);
    if (active && active.id !== created.id) {
      await db
        .delete(tickets)
        .where(
          and(
            eq(tickets.id, created.id),
            eq(tickets.tenantId, args.tenantId),
          ),
        );
      const [winner] = await db
        .select({
          id: tickets.id,
          number: tickets.number,
          subject: tickets.subject,
          departmentId: tickets.departmentId,
          groupId: tickets.groupId,
        })
        .from(tickets)
        .where(
          and(eq(tickets.id, active.id), eq(tickets.tenantId, args.tenantId)),
        )
        .limit(1);
      if (winner) return { ...winner, created: false };
    }
    await releaseActiveConversationLock(claim.lockId).catch(() => {});
    throw new ServiceError(409, "WhatsApp conversation slot could not be linked");
  }
  return { ...created, created: true };
}
