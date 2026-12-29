/**
 * Phase 3 durable database integration tests.
 *
 * Opt-in because they need a migrated database:
 *   WHATSAPP_DB_E2E=1 node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/whatsapp-phase3-db.test.ts
 *
 * Covers durable active-conversation uniqueness per tenant + business number,
 * release on resolution, tenant/business-number isolation, durable presence
 * and the reply collision guard.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  channelConnections,
  notifications,
  tenants,
  ticketPresence,
  ticketTransfers,
  tickets,
  users,
  whatsappMessages,
  whatsappRoutingCursors,
  whatsappRoutingDecisions,
} from "@/lib/db/schema";
import {
  claimActiveConversation,
  findActiveConversationTicket,
  linkActiveConversationTicket,
  releaseActiveConversationForTicket,
} from "@/lib/channels/whatsapp-active";
import {
  assertNoReplyingPeer,
  heartbeatPresence,
  leavePresence,
  listPresence,
} from "@/lib/ticket-presence";
import {
  listWhatsAppRoutingDecisions,
  routeNewWhatsAppTicket,
} from "@/lib/services/whatsapp-routing";
import {
  addMessage,
  addCustomerMessage,
  transferTicket,
} from "@/lib/services/tickets";
import { addStaffTicketMessage } from "@/lib/services/staff-tickets";
import { buildActor } from "@/lib/authz/actor";

const run = process.env.WHATSAPP_DB_E2E === "1" ? describe : describe.skip;
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

run("Phase 3 WhatsApp durable conversations + presence", () => {
  let tenantA = "";
  let tenantB = "";
  let connA1 = "";
  let connA2 = "";
  let connB1 = "";
  let userA1 = "";
  let userA2 = "";

  async function insertTicket(
    tenantId: string,
    number: number,
    connectionId: string,
    status = "open",
    waId = "2348012345678",
  ) {
    const [row] = await db
      .insert(tickets)
      .values({
        tenantId,
        number,
        subject: "WhatsApp test",
        status,
        channel: "whatsapp",
        metadata: {
          whatsappConnectionId: connectionId,
          whatsappWaId: waId,
        },
      })
      .returning({ id: tickets.id });
    return row.id;
  }

  beforeAll(async () => {
    const [a] = await db
      .insert(tenants)
      .values({ name: `Phase3 A ${suffix}`, slug: `p3a-${suffix}` })
      .returning({ id: tenants.id });
    const [b] = await db
      .insert(tenants)
      .values({ name: `Phase3 B ${suffix}`, slug: `p3b-${suffix}` })
      .returning({ id: tenants.id });
    tenantA = a.id;
    tenantB = b.id;

    const connections = await db
      .insert(channelConnections)
      .values([
        {
          tenantId: tenantA,
          type: "whatsapp",
          name: "A1",
          address: "+2348000000001",
          config: { phoneNumberId: `p3-${suffix}-a1` },
        },
        {
          tenantId: tenantA,
          type: "whatsapp",
          name: "A2",
          address: "+2348000000002",
          config: { phoneNumberId: `p3-${suffix}-a2` },
        },
        {
          tenantId: tenantB,
          type: "whatsapp",
          name: "B1",
          address: "+2348000000003",
          config: { phoneNumberId: `p3-${suffix}-b1` },
        },
      ])
      .returning({ id: channelConnections.id, name: channelConnections.name });
    connA1 = connections.find((c) => c.name === "A1")!.id;
    connA2 = connections.find((c) => c.name === "A2")!.id;
    connB1 = connections.find((c) => c.name === "B1")!.id;

    const staff = await db
      .insert(users)
      .values([
        {
          tenantId: tenantA,
          name: "Agent One",
          email: `p3-agent1-${suffix}@example.test`,
          role: "agent",
        },
        {
          tenantId: tenantA,
          name: "Agent Two",
          email: `p3-agent2-${suffix}@example.test`,
          role: "agent",
        },
      ])
      .returning({ id: users.id, name: users.name });
    userA1 = staff.find((u) => u.name === "Agent One")!.id;
    userA2 = staff.find((u) => u.name === "Agent Two")!.id;
  });

  afterAll(async () => {
    // Audit rows are append-only; test teardown opts into maintenance mode on
    // the same transaction so cascade deletes can clean up the test tenants.
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`select set_config('app.audit_maintenance', 'on', true)`,
      );
      if (tenantA) await tx.delete(tenants).where(eq(tenants.id, tenantA));
      if (tenantB) await tx.delete(tenants).where(eq(tenants.id, tenantB));
    });
  });

  it("keeps exactly one active conversation per tenant + business number and contact", async () => {
    const waId = `234801${Math.floor(Math.random() * 1e7)}`;
    const key = { tenantId: tenantA, connectionId: connA1, waId };
    const ticket1 = await insertTicket(tenantA, 101, connA1);

    const first = await claimActiveConversation(key);
    expect(first.claimed).toBe(true);
    if (!first.claimed) throw new Error("expected claim");
    expect(await linkActiveConversationTicket(first.lockId, ticket1)).toBe(true);

    const found = await findActiveConversationTicket(key);
    expect(found?.id).toBe(ticket1);

    // A duplicate webhook/worker sees the existing active ticket instead of
    // opening a second one.
    const duplicate = await claimActiveConversation(key);
    expect(duplicate).toEqual({ claimed: false, ticketId: ticket1 });

    // Same contact on a different business number of the same tenant is a
    // separate conversation.
    const otherNumber = {
      tenantId: tenantA,
      connectionId: connA2,
      waId,
    };
    const second = await claimActiveConversation(otherNumber);
    expect(second.claimed).toBe(true);
    if (!second.claimed) throw new Error("expected claim");
    const ticket2 = await insertTicket(tenantA, 102, connA2);
    expect(await linkActiveConversationTicket(second.lockId, ticket2)).toBe(
      true,
    );

    // Same contact on the same business-number id in another tenant is
    // isolated by tenant.
    const otherTenant = { tenantId: tenantB, connectionId: connB1, waId };
    const third = await claimActiveConversation(otherTenant);
    expect(third.claimed).toBe(true);
    if (!third.claimed) throw new Error("expected claim");
    const ticketB = await insertTicket(tenantB, 101, connB1);
    expect(await linkActiveConversationTicket(third.lockId, ticketB)).toBe(
      true,
    );
    expect((await claimActiveConversation(otherTenant)).claimed).toBe(false);
  });

  it("releases the slot when the ticket resolves so the next message opens a new ticket", async () => {
    const waId = `234802${Math.floor(Math.random() * 1e7)}`;
    const key = { tenantId: tenantA, connectionId: connA1, waId };
    const oldTicket = await insertTicket(tenantA, 103, connA1);
    const claim = await claimActiveConversation(key);
    if (!claim.claimed) throw new Error("expected claim");
    await linkActiveConversationTicket(claim.lockId, oldTicket);

    // Resolving/closing releases the active slot.
    await db
      .update(tickets)
      .set({ status: "resolved" })
      .where(eq(tickets.id, oldTicket));
    expect(await findActiveConversationTicket(key)).toBeNull();

    // Even before explicit release, a stale resolved slot is reclaimed.
    const reclaim = await claimActiveConversation(key);
    expect(reclaim.claimed).toBe(true);
    if (!reclaim.claimed) throw new Error("expected reclaim");
    const nextTicket = await insertTicket(tenantA, 104, connA1);
    await linkActiveConversationTicket(reclaim.lockId, nextTicket);
    expect((await findActiveConversationTicket(key))?.id).toBe(nextTicket);

    // Explicit release (called by ticket close/resolve paths) clears it too.
    await releaseActiveConversationForTicket(tenantA, nextTicket);
    expect(await findActiveConversationTicket(key)).toBeNull();
  });

  it("persists presence durably and blocks a second agent while someone is replying", async () => {
    const ticketId = await insertTicket(tenantA, 105, connA1);
    await heartbeatPresence(
      tenantA,
      ticketId,
      { userId: userA1, name: "Agent One" },
      true,
    );
    const peers = await listPresence(tenantA, ticketId, userA2);
    expect(peers).toHaveLength(1);
    expect(peers[0]).toMatchObject({
      userId: userA1,
      name: "Agent One",
      replying: true,
    });

    await expect(
      assertNoReplyingPeer(tenantA, ticketId, userA2),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      assertNoReplyingPeer(tenantA, ticketId, userA1),
    ).resolves.toBeUndefined();

    // Presence is tenant-scoped: another tenant sees nothing and cannot be
    // blocked by it.
    expect(await listPresence(tenantB, ticketId, userA2)).toEqual([]);

    await leavePresence(tenantA, ticketId, userA1);
    await expect(
      assertNoReplyingPeer(tenantA, ticketId, userA2),
    ).resolves.toBeUndefined();
    expect(
      await db
        .select()
        .from(ticketPresence)
        .where(
          and(
            eq(ticketPresence.tenantId, tenantA),
            eq(ticketPresence.ticketId, ticketId),
          ),
        ),
    ).toEqual([]);
  });

  it("round-robins new tickets to online agents with a durable cursor and logs transfers/decisions", async () => {
    const sorted = [userA1, userA2].sort((a, b) => a.localeCompare(b));
    const ticketA = await insertTicket(tenantA, 201, connA1);
    const ticketB = await insertTicket(tenantA, 202, connA1);
    const [rowA] = await db
      .select()
      .from(tickets)
      .where(eq(tickets.id, ticketA));
    const [rowB] = await db
      .select()
      .from(tickets)
      .where(eq(tickets.id, ticketB));

    const insideHours = new Date("2026-01-05T09:00:00Z"); // Mon 10:00 Lagos
    const first = await routeNewWhatsAppTicket({
      tenantId: tenantA,
      connectionId: connA1,
      ticket: rowA,
      waId: "2348012345678",
      now: insideHours,
    });
    expect(first).toMatchObject({
      outcome: "assigned",
      reason: "assigned",
      assigneeId: sorted[0],
      withinBusinessHours: true,
      alertSupervisors: false,
    });
    const second = await routeNewWhatsAppTicket({
      tenantId: tenantA,
      connectionId: connA1,
      ticket: rowB,
      waId: "2348012345699",
      now: insideHours,
    });
    expect(second.assigneeId).toBe(sorted[1]);

    const updatedA = await db
      .select({ assigneeId: tickets.assigneeId })
      .from(tickets)
      .where(eq(tickets.id, ticketA));
    expect(updatedA[0].assigneeId).toBe(sorted[0]);

    const transfers = await db
      .select({
        ticketId: ticketTransfers.ticketId,
        fromAssigneeId: ticketTransfers.fromAssigneeId,
        toAssigneeId: ticketTransfers.toAssigneeId,
        reason: ticketTransfers.reason,
      })
      .from(ticketTransfers)
      .where(
        and(
          eq(ticketTransfers.tenantId, tenantA),
          eq(ticketTransfers.ticketId, ticketA),
        ),
      );
    expect(transfers).toEqual([
      {
        ticketId: ticketA,
        fromAssigneeId: null,
        toAssigneeId: sorted[0],
        reason: "Round-robin auto-assignment",
      },
    ]);

    const decisions = await listWhatsAppRoutingDecisions(tenantA, ticketA);
    expect(decisions[0]).toMatchObject({
      ticketId: ticketA,
      strategy: "round_robin",
      outcome: "assigned",
      reason: "assigned",
      assigneeId: sorted[0],
    });

    const cursor = await db
      .select({ last: whatsappRoutingCursors.lastAssignedUserId })
      .from(whatsappRoutingCursors)
      .where(
        and(
          eq(whatsappRoutingCursors.tenantId, tenantA),
          eq(whatsappRoutingCursors.connectionId, connA1),
        ),
      );
    expect(cursor[0]?.last).toBe(sorted[1]);
  });

  it("manual mode leaves new tickets unassigned and logs the decision", async () => {
    await db
      .update(tenants)
      .set({ settings: { whatsapp: { assignment: "manual" } } })
      .where(eq(tenants.id, tenantA));
    try {
      const ticketId = await insertTicket(tenantA, 203, connA1);
      const [row] = await db
        .select()
        .from(tickets)
        .where(eq(tickets.id, ticketId));
      const result = await routeNewWhatsAppTicket({
        tenantId: tenantA,
        connectionId: connA1,
        ticket: row,
        waId: "2348012345678",
        now: new Date("2026-01-05T09:00:00Z"),
      });
      expect(result).toMatchObject({
        outcome: "unassigned",
        reason: "manual_mode",
        assigneeId: null,
        alertSupervisors: false,
      });
      const [updated] = await db
        .select({ assigneeId: tickets.assigneeId })
        .from(tickets)
        .where(eq(tickets.id, ticketId));
      expect(updated.assigneeId).toBeNull();
      const decisions = await listWhatsAppRoutingDecisions(tenantA, ticketId);
      expect(decisions[0]).toMatchObject({
        outcome: "unassigned",
        reason: "manual_mode",
      });
    } finally {
      await db
        .update(tenants)
        .set({ settings: { whatsapp: { assignment: "round_robin" } } })
        .where(eq(tenants.id, tenantA));
    }
  });

  it("after-hours inbound queues the auto-reply and alerts supervisors", async () => {
    const [supervisor] = await db
      .insert(users)
      .values({
        tenantId: tenantA,
        name: "Supervisor",
        email: `p3-supervisor-${suffix}@example.test`,
        role: "admin",
        availability: "away",
      })
      .returning({ id: users.id });
    await db
      .update(tenants)
      .set({
        settings: {
          whatsapp: {
            assignment: "round_robin",
            afterHoursAutoReply: true,
            afterHoursMessage: "We are closed; we will reply in the morning.",
            businessHours: {
              days: [1, 2, 3, 4, 5],
              start: "08:00",
              end: "17:00",
              timezone: "Africa/Lagos",
            },
          },
        },
      })
      .where(eq(tenants.id, tenantA));
    try {
      const waId = "2348099990001";
      const ticketId = await insertTicket(tenantA, 204, connA1, "open", waId);
      const [row] = await db
        .select()
        .from(tickets)
        .where(eq(tickets.id, ticketId));
      const result = await routeNewWhatsAppTicket({
        tenantId: tenantA,
        connectionId: connA1,
        ticket: row,
        waId,
        now: new Date("2026-01-05T19:00:00Z"), // Mon 20:00 Lagos
      });
      expect(result).toMatchObject({
        outcome: "unassigned",
        reason: "after_hours",
        withinBusinessHours: false,
        afterHoursReplyQueued: true,
        alertSupervisors: true,
        assigneeId: null,
      });

      const queued = await db
        .select({
          direction: whatsappMessages.direction,
          status: whatsappMessages.status,
          toWaId: whatsappMessages.toWaId,
          body: whatsappMessages.body,
          connectionId: whatsappMessages.connectionId,
          ticketId: whatsappMessages.ticketId,
        })
        .from(whatsappMessages)
        .where(
          and(
            eq(whatsappMessages.tenantId, tenantA),
            eq(whatsappMessages.ticketId, ticketId),
          ),
        );
      expect(queued).toEqual([
        {
          direction: "outbound",
          status: "queued",
          toWaId: waId,
          body: "We are closed; we will reply in the morning.",
          connectionId: connA1,
          ticketId,
        },
      ]);

      const alerts = await db
        .select({ title: notifications.title })
        .from(notifications)
        .where(
          and(
            eq(notifications.tenantId, tenantA),
            eq(notifications.userId, supervisor.id),
          ),
        );
      expect(alerts.some((n) => n.title.includes("#204"))).toBe(true);

      const decision = await db
        .select({
          outcome: whatsappRoutingDecisions.outcome,
          reason: whatsappRoutingDecisions.reason,
        })
        .from(whatsappRoutingDecisions)
        .where(eq(whatsappRoutingDecisions.ticketId, ticketId));
      expect(decision).toEqual([
        { outcome: "unassigned", reason: "after_hours" },
      ]);
    } finally {
      await db
        .update(tenants)
        .set({ settings: {} })
        .where(eq(tenants.id, tenantA));
    }
  });

  it("alerts supervisors when no agent is online during business hours", async () => {
    const [supervisor] = await db
      .insert(users)
      .values({
        tenantId: tenantA,
        name: "Supervisor Two",
        email: `p3-supervisor2-${suffix}@example.test`,
        role: "admin",
        availability: "away",
      })
      .returning({ id: users.id });
    await db
      .update(users)
      .set({ availability: "away" })
      .where(and(eq(users.tenantId, tenantA), inArray(users.id, [userA1, userA2])));
    try {
      const ticketId = await insertTicket(tenantA, 205, connA1);
      const [row] = await db
        .select()
        .from(tickets)
        .where(eq(tickets.id, ticketId));
      const result = await routeNewWhatsAppTicket({
        tenantId: tenantA,
        connectionId: connA1,
        ticket: row,
        waId: "2348012345678",
        now: new Date("2026-01-05T09:00:00Z"),
      });
      expect(result).toMatchObject({
        outcome: "unassigned",
        reason: "no_online_agent",
        withinBusinessHours: true,
        alertSupervisors: true,
        assigneeId: null,
      });
      const alerts = await db
        .select({ title: notifications.title })
        .from(notifications)
        .where(
          and(
            eq(notifications.tenantId, tenantA),
            eq(notifications.userId, supervisor.id),
          ),
        );
      expect(alerts.some((n) => n.title.includes("#205"))).toBe(true);
    } finally {
      await db
        .update(users)
        .set({ availability: "online" })
        .where(and(eq(users.tenantId, tenantA), inArray(users.id, [userA1, userA2])));
    }
  });

  it("releases the WhatsApp slot on resolve and blocks reopening when another active ticket exists", async () => {
    const waId = "2348077770001";
    const ticketId = await insertTicket(tenantA, 206, connA1, "open", waId);
    const key = { tenantId: tenantA, connectionId: connA1, waId };
    const claim = await claimActiveConversation(key);
    if (!claim.claimed) throw new Error("expected claim");
    await linkActiveConversationTicket(claim.lockId, ticketId);

    // Inbound ledger row keeps the 24-hour reply window open for addMessage.
    await db.insert(whatsappMessages).values({
      tenantId: tenantA,
      connectionId: connA1,
      ticketId,
      direction: "inbound",
      fromWaId: waId,
      toWaId: "2348000000001",
      body: "hello",
      status: "processed",
      externalId: `p3-inbound-${Date.now()}`,
    });

    await addMessage({
      tenantId: tenantA,
      ticketId,
      authorId: userA1,
      authorName: "Agent One",
      body: "resolved",
      isInternal: false,
      resolve: true,
    });
    expect(await findActiveConversationTicket(key)).toBeNull();

    // Customer reply reopens and re-acquires the same ticket's slot.
    await addCustomerMessage({
      tenantId: tenantA,
      ticketId,
      body: "one more thing",
      authorName: "Customer",
    });
    expect((await findActiveConversationTicket(key))?.id).toBe(ticketId);

    // A second resolved ticket for the same contact cannot reopen while the
    // first is active: only one active conversation per contact/number.
    const secondTicket = await insertTicket(tenantA, 207, connA1, "resolved", waId);
    await expect(
      addCustomerMessage({
        tenantId: tenantA,
        ticketId: secondTicket,
        body: "from old thread",
        authorName: "Customer",
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("transfers a ticket agent-to-agent and logs the transfer + notification", async () => {
    const ticketId = await insertTicket(tenantA, 208, connA1);
    await db
      .update(tickets)
      .set({ assigneeId: userA1 })
      .where(eq(tickets.id, ticketId));
    const actor = buildActor({
      userId: userA1,
      tenantId: tenantA,
      name: "Agent One",
      email: "agent.one@example.test",
      legacyRole: "agent",
      rbacV2: false,
    });
    const updated = await transferTicket({
      actor,
      ticketId,
      toAssigneeId: userA2,
      reason: "Shift handoff",
    });
    expect(updated.assigneeId).toBe(userA2);

    const transfers = await db
      .select({
        fromAssigneeId: ticketTransfers.fromAssigneeId,
        toAssigneeId: ticketTransfers.toAssigneeId,
        reason: ticketTransfers.reason,
        actorId: ticketTransfers.actorId,
      })
      .from(ticketTransfers)
      .where(
        and(
          eq(ticketTransfers.tenantId, tenantA),
          eq(ticketTransfers.ticketId, ticketId),
        ),
      );
    expect(transfers).toEqual([
      {
        fromAssigneeId: userA1,
        toAssigneeId: userA2,
        reason: "Shift handoff",
        actorId: userA1,
      },
    ]);
    const notes = await db
      .select({ title: notifications.title, userId: notifications.userId })
      .from(notifications)
      .where(
        and(
          eq(notifications.tenantId, tenantA),
          eq(notifications.userId, userA2),
        ),
      );
    expect(notes.some((n) => n.title.includes("#208"))).toBe(true);

    await expect(
      transferTicket({ actor, ticketId, toAssigneeId: userA2 }),
    ).rejects.toMatchObject({ status: 400 });

    // Another tenant's agent cannot transfer this ticket.
    const otherTenantActor = buildActor({
      userId: userA1,
      tenantId: tenantB,
      name: "Other Tenant Agent",
      email: "other@example.test",
      legacyRole: "agent",
      rbacV2: false,
    });
    await expect(
      transferTicket({ actor: otherTenantActor, ticketId, toAssigneeId: userA1 }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("blocks a second agent's public reply while another agent is replying, but allows internal notes", async () => {
    const waId = "2348088880002";
    const ticketId = await insertTicket(tenantA, 209, connA1, "open", waId);
    await db.insert(whatsappMessages).values({
      tenantId: tenantA,
      connectionId: connA1,
      ticketId,
      direction: "inbound",
      fromWaId: waId,
      toWaId: "2348000000001",
      body: "customer message",
      status: "processed",
      externalId: `p3-inbound-collision-${Date.now()}`,
    });
    const agentOne = buildActor({
      userId: userA1,
      tenantId: tenantA,
      name: "Agent One",
      email: "agent.one@example.test",
      legacyRole: "agent",
      rbacV2: false,
    });
    const agentTwo = buildActor({
      userId: userA2,
      tenantId: tenantA,
      name: "Agent Two",
      email: "agent.two@example.test",
      legacyRole: "agent",
      rbacV2: false,
    });
    await heartbeatPresence(
      tenantA,
      ticketId,
      { userId: userA1, name: "Agent One" },
      true,
    );
    await expect(
      addStaffTicketMessage(agentTwo, ticketId, {
        body: "I can take this",
        isInternal: false,
      }),
    ).rejects.toMatchObject({ status: 409 });

    // Internal notes never collide with public replies.
    await expect(
      addStaffTicketMessage(agentTwo, ticketId, {
        body: "Internal context",
        isInternal: true,
      }),
    ).resolves.toMatchObject({ isInternal: true });

    // The replying agent can still send their own reply.
    await expect(
      addStaffTicketMessage(agentOne, ticketId, {
        body: "Sending my reply",
        isInternal: false,
      }),
    ).resolves.toMatchObject({ body: "Sending my reply" });

    await leavePresence(tenantA, ticketId, userA1);
    await expect(
      addStaffTicketMessage(agentTwo, ticketId, {
        body: "Taking over now",
        isInternal: false,
      }),
    ).resolves.toMatchObject({ body: "Taking over now" });
  });
});



