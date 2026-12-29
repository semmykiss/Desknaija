/**
 * Phase 5 durable database integration tests.
 *
 * Opt-in because they need a migrated database:
 *   WHATSAPP_DB_E2E=1 node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/whatsapp-phase5-db.test.ts
 *
 * Covers consent opt-out recording + template blocking + admin restore with
 * tenant isolation, bot triage (menu on new tickets, handover on keyword and
 * unrecognised-limit, disabled bot, opted-out contacts), the reports summary
 * and the retention sweep (dry run, real purge, idempotency, isolation).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  existsSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  attachments,
  channelConnections,
  messages,
  tenants,
  ticketEvents,
  tickets,
  users,
  whatsappConsents,
  whatsappMessages,
  whatsappRoutingDecisions,
} from "@/lib/db/schema";
import { encryptSecret } from "@/lib/crypto/secrets";
import { parseWhatsAppWebhook } from "@/lib/channels/whatsapp-webhook";
import {
  dbWhatsAppIngestDeps,
  ingestWhatsAppWebhookPayload,
} from "@/lib/channels/whatsapp-inbound";
import {
  isWhatsAppContactOptedOut,
  listWhatsAppConsents,
  recordWhatsAppOptOut,
  restoreWhatsAppConsent,
} from "@/lib/services/whatsapp-consent";
import { sendWhatsAppTemplateForTicket } from "@/lib/services/whatsapp-templates";
import { getWhatsAppReportSummary } from "@/lib/services/whatsapp-reports";
import {
  runWhatsAppRetentionSweep,
  whatsappRetentionCutoff,
  WHATSAPP_RETENTION_REDACTION,
} from "@/lib/services/whatsapp-retention";
import { buildActor } from "@/lib/authz/actor";
import { whatsappTemplates } from "@/lib/db/schema";

const run = process.env.WHATSAPP_DB_E2E === "1" ? describe : describe.skip;
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

function textWebhook(phoneNumberId: string, messages: unknown[]): string {
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba-p5",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: {
                display_phone_number: "2348000000000",
                phone_number_id: phoneNumberId,
              },
              contacts: [],
              messages,
            },
          },
        ],
      },
    ],
  });
}

function textMessage(id: string, from: string, body: string) {
  return {
    from,
    id,
    timestamp: String(Math.floor(Date.now() / 1000)),
    type: "text",
    text: { body },
  };
}

run("Phase 5 WhatsApp consent, bot, reports and retention", () => {
  let tenantA = "";
  let tenantB = "";
  let connA = "";
  let connB = "";
  let userA = "";
  let phoneA = "";
  let phoneB = "";
  let tempAttachDir = "";
  let prevAttachmentDir: string | undefined;
  let ticketCounter = 400;

  async function insertTicket(
    tenantId: string,
    connectionId: string | null,
    opts: {
      waId?: string;
      resolvedAt?: Date | null;
      status?: string;
    } = {},
  ): Promise<string> {
    // Ingest numbers tickets with max(number)+1 per tenant; derive the same
    // way so manual inserts never collide with routed tickets.
    const [{ max }] = await db
      .select({ max: sql<number>`coalesce(max(${tickets.number}), 0)` })
      .from(tickets)
      .where(eq(tickets.tenantId, tenantId));
    ticketCounter = Number(max) + 1;
    const [row] = await db
      .insert(tickets)
      .values({
        tenantId,
        number: ticketCounter,
        subject: "Phase 5 WhatsApp test",
        status: opts.status ?? "open",
        channel: "whatsapp",
        resolvedAt: opts.resolvedAt ?? null,
        metadata: connectionId
          ? {
              whatsappConnectionId: connectionId,
              whatsappPhoneNumberId:
                connectionId === connA ? phoneA : phoneB,
              whatsappWaId: opts.waId ?? "2348012345678",
            }
          : {},
      })
      .returning({ id: tickets.id });
    return row.id;
  }

  beforeAll(async () => {
    prevAttachmentDir = process.env.ATTACHMENT_DIR;
    tempAttachDir = mkdtempSync(path.join(tmpdir(), "desknaija-p5-attach-"));
    process.env.ATTACHMENT_DIR = tempAttachDir;

    const [a] = await db
      .insert(tenants)
      .values({
        name: `Phase5 A ${suffix}`,
        slug: `p5a-${suffix}`,
        settings: { features: { whatsapp: true, attachments: true } },
      })
      .returning({ id: tenants.id });
    const [b] = await db
      .insert(tenants)
      .values({
        name: `Phase5 B ${suffix}`,
        slug: `p5b-${suffix}`,
        settings: { features: { whatsapp: true, attachments: true } },
      })
      .returning({ id: tenants.id });
    tenantA = a.id;
    tenantB = b.id;
    phoneA = `p5-${suffix}-a`;
    phoneB = `p5-${suffix}-b`;

    if (!process.env.APP_ENCRYPTION_KEY) {
      throw new Error("APP_ENCRYPTION_KEY is required for Phase 5 DB tests");
    }
    const connections = await db
      .insert(channelConnections)
      .values([
        {
          tenantId: tenantA,
          type: "whatsapp",
          name: "Phase5 A WhatsApp",
          address: "+2348000000021",
          config: {
            phoneNumberId: phoneA,
            businessAccountId: `waba-p5a-${suffix}`,
          },
          secret: encryptSecret(`token-p5a-${suffix}`, process.env),
        },
        {
          tenantId: tenantB,
          type: "whatsapp",
          name: "Phase5 B WhatsApp",
          address: "+2348000000022",
          config: {
            phoneNumberId: phoneB,
            businessAccountId: `waba-p5b-${suffix}`,
          },
          secret: encryptSecret(`token-p5b-${suffix}`, process.env),
        },
      ])
      .returning({
        id: channelConnections.id,
        name: channelConnections.name,
      });
    connA = connections.find((c) => c.name === "Phase5 A WhatsApp")!.id;
    connB = connections.find((c) => c.name === "Phase5 B WhatsApp")!.id;

    const [staff] = await db
      .insert(users)
      .values({
        tenantId: tenantA,
        name: "Phase5 Agent",
        email: `p5-agent-${suffix}@example.test`,
        role: "agent",
      })
      .returning({ id: users.id });
    userA = staff.id;
  });

  afterAll(async () => {
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`select set_config('app.audit_maintenance', 'on', true)`,
      );
      if (tenantA) await tx.delete(tenants).where(eq(tenants.id, tenantA));
      if (tenantB) await tx.delete(tenants).where(eq(tenants.id, tenantB));
    });
    if (prevAttachmentDir === undefined) delete process.env.ATTACHMENT_DIR;
    else process.env.ATTACHMENT_DIR = prevAttachmentDir;
    if (tempAttachDir) {
      rmSync(tempAttachDir, { recursive: true, force: true });
    }
  });

  // -------------------------------------------------------------------------
  // Consent
  // -------------------------------------------------------------------------

  it("records STOP opt-outs through ingest without creating tickets", async () => {
    const parsed = parseWhatsAppWebhook(
      textWebhook(phoneA, [
        textMessage(`wamid.p5.stop.${suffix}`, "2348012345678", "STOP"),
      ]),
    );
    const summary = await ingestWhatsAppWebhookPayload(
      parsed,
      dbWhatsAppIngestDeps,
    );
    expect(summary.consentOptOuts).toBe(1);
    expect(summary.created).toBe(0);
    expect(summary.processed).toBe(1);

    expect(
      await isWhatsAppContactOptedOut({
        tenantId: tenantA,
        connectionId: connA,
        waId: "2348012345678",
      }),
    ).toBe(true);
    // Other tenant / connection unaffected.
    expect(
      await isWhatsAppContactOptedOut({
        tenantId: tenantB,
        connectionId: connB,
        waId: "2348012345678",
      }),
    ).toBe(false);

    const consents = await listWhatsAppConsents(tenantA, {
      optedOutOnly: true,
    });
    expect(consents).toHaveLength(1);
    expect(consents[0].waId).toBe("2348012345678");
    expect(consents[0].optedOut).toBe(true);
  });

  it("blocks template sends to opted-out contacts and allows them after restore", async () => {
    const actor = buildActor({
      userId: userA,
      tenantId: tenantA,
      name: "Phase5 Agent",
      email: "p5@example.test",
      legacyRole: "agent",
      rbacV2: false,
    });
    const [template] = await db
      .insert(whatsappTemplates)
      .values({
        tenantId: tenantA,
        connectionId: connA,
        externalId: `tpl-p5-${suffix}`,
        name: `order_update_p5_${suffix}`,
        language: "en_US",
        category: "UTILITY",
        status: "APPROVED",
        components: [
          {
            type: "BODY",
            text: "Hi {{1}}, your order {{2}} is ready.",
            example: { body_text: [["Ada", "DN-9"]] },
          },
        ],
        isActive: true,
        lastSyncedAt: new Date(),
      })
      .returning();
    const ticketId = await insertTicket(tenantA, connA, {
      waId: "2348012345678",
    });

    // Contact is opted out from the previous test: template send is blocked.
    await expect(
      sendWhatsAppTemplateForTicket(actor, ticketId, {
        templateId: template.id,
        parameters: ["Ada", "DN-9"],
      }),
    ).rejects.toMatchObject({ status: 409 });
    const queued = await db
      .select({ id: whatsappMessages.id })
      .from(whatsappMessages)
      .where(
        and(
          eq(whatsappMessages.ticketId, ticketId),
          eq(whatsappMessages.direction, "outbound"),
        ),
      );
    expect(queued).toHaveLength(0);

    // Admin restore clears the opt-out; the send then queues.
    const [consent] = await db
      .select()
      .from(whatsappConsents)
      .where(
        and(
          eq(whatsappConsents.tenantId, tenantA),
          eq(whatsappConsents.connectionId, connA),
        ),
      );
    const restored = await restoreWhatsAppConsent({
      tenantId: tenantA,
      actorId: userA,
      actorName: "Phase5 Agent",
      consentId: consent.id,
    });
    expect(restored.optedOut).toBe(false);
    expect(
      await isWhatsAppContactOptedOut({
        tenantId: tenantA,
        connectionId: connA,
        waId: "2348012345678",
      }),
    ).toBe(false);

    const result = await sendWhatsAppTemplateForTicket(actor, ticketId, {
      templateId: template.id,
      parameters: ["Ada", "DN-9"],
    });
    expect(result.body).toContain("Ada");

    // Another tenant cannot restore this tenant's consent record.
    const actorB = buildActor({
      userId: userA,
      tenantId: tenantB,
      name: "Phase5 Other",
      email: "p5b@example.test",
      legacyRole: "agent",
      rbacV2: false,
    });
    await expect(
      restoreWhatsAppConsent({
        tenantId: tenantB,
        actorId: userA,
        actorName: "Phase5 Other",
        consentId: consent.id,
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("re-records the opt-out when the customer writes STOP again", async () => {
    await recordWhatsAppOptOut({
      tenantId: tenantA,
      connectionId: connA,
      waId: "2348012345678",
    });
    expect(
      await isWhatsAppContactOptedOut({
        tenantId: tenantA,
        connectionId: connA,
        waId: "2348012345678",
      }),
    ).toBe(true);
    // Clean up so later bot tests are not blocked.
    const [consent] = await db
      .select()
      .from(whatsappConsents)
      .where(
        and(
          eq(whatsappConsents.tenantId, tenantA),
          eq(whatsappConsents.connectionId, connA),
        ),
      );
    await restoreWhatsAppConsent({
      tenantId: tenantA,
      actorId: userA,
      actorName: "Phase5 Agent",
      consentId: consent.id,
    });
  });

  // -------------------------------------------------------------------------
  // Bot triage
  // -------------------------------------------------------------------------

  it("sends the triage menu on new tickets and hands over on a keyword", async () => {
    const waId = `234802${suffix.slice(0, 6)}`;
    const parsed = parseWhatsAppWebhook(
      textWebhook(phoneA, [
        textMessage(`wamid.p5.bot1.${suffix}`, waId, "I need help"),
      ]),
    );
    const summary = await ingestWhatsAppWebhookPayload(
      parsed,
      dbWhatsAppIngestDeps,
    );
    expect(summary.created).toBe(1);

    const [active] = await db
      .select({
        id: tickets.id,
        metadata: tickets.metadata,
        assigneeId: tickets.assigneeId,
      })
      .from(tickets)
      .where(
        and(
          eq(tickets.tenantId, tenantA),
          eq(tickets.channel, "whatsapp"),
          sql`${tickets.metadata}->>'whatsappWaId' = ${waId}`,
        ),
      )
      .limit(1);
    expect(active).toBeTruthy();
    expect((active.metadata as any)?.whatsappBot).toMatchObject({
      stage: "menu",
      unrecognized: 0,
    });

    // The menu was queued through the durable outbound ledger. Filter on the
    // menu body so a same-window after-hours auto-reply cannot interfere.
    const [menu] = await db
      .select()
      .from(whatsappMessages)
      .where(
        and(
          eq(whatsappMessages.ticketId, active.id),
          eq(whatsappMessages.direction, "outbound"),
          sql`${whatsappMessages.body} like '%1. Sales%'`,
        ),
      )
      .limit(1);
    expect(menu).toBeTruthy();
    expect(menu.body).toContain("4. Talk to an agent");
    expect(menu.status).toBe("queued");

    // Customer asks for a human: handover.
    const handover = await ingestWhatsAppWebhookPayload(
      parseWhatsAppWebhook(
        textWebhook(phoneA, [
          textMessage(`wamid.p5.bot2.${suffix}`, waId, "AGENT"),
        ]),
      ),
      dbWhatsAppIngestDeps,
    );
    expect(handover.replies).toBe(1);

    const [afterHandover] = await db
      .select({ metadata: tickets.metadata })
      .from(tickets)
      .where(eq(tickets.id, active.id));
    expect((afterHandover.metadata as any)?.whatsappBot).toMatchObject({
      stage: "handed_off",
    });

    const events = await db
      .select({ type: ticketEvents.type })
      .from(ticketEvents)
      .where(eq(ticketEvents.ticketId, active.id));
    expect(events.map((e) => e.type)).toContain("bot_menu");
    expect(events.map((e) => e.type)).toContain("bot_handover");

    // Confirmation message queued for the handover.
    const outboundCount = await db
      .select({ id: whatsappMessages.id })
      .from(whatsappMessages)
      .where(
        and(
          eq(whatsappMessages.ticketId, active.id),
          eq(whatsappMessages.direction, "outbound"),
        ),
      );
    expect(outboundCount.length).toBeGreaterThanOrEqual(2);
  });

  it("hands over after the unrecognised-reply limit and stops messaging afterwards", async () => {
    const waId = `234803${suffix.slice(0, 6)}`;
    await ingestWhatsAppWebhookPayload(
      parseWhatsAppWebhook(
        textWebhook(phoneA, [
          textMessage(`wamid.p5.lim1.${suffix}`, waId, "hello"),
        ]),
      ),
      dbWhatsAppIngestDeps,
    );
    const [ticket] = await db
      .select({ id: tickets.id })
      .from(tickets)
      .where(
        and(
          eq(tickets.tenantId, tenantA),
          sql`${tickets.metadata}->>'whatsappWaId' = ${waId}`,
        ),
      )
      .limit(1);
    expect(ticket).toBeTruthy();

    // First unrecognised reply: menu resent, still in menu stage.
    await ingestWhatsAppWebhookPayload(
      parseWhatsAppWebhook(
        textWebhook(phoneA, [
          textMessage(`wamid.p5.lim2.${suffix}`, waId, "zzz qq"),
        ]),
      ),
      dbWhatsAppIngestDeps,
    );
    const [mid] = await db
      .select({ metadata: tickets.metadata })
      .from(tickets)
      .where(eq(tickets.id, ticket.id));
    expect((mid.metadata as any)?.whatsappBot).toMatchObject({
      stage: "menu",
      unrecognized: 1,
    });

    // Second unrecognised reply: automatic handover.
    await ingestWhatsAppWebhookPayload(
      parseWhatsAppWebhook(
        textWebhook(phoneA, [
          textMessage(`wamid.p5.lim3.${suffix}`, waId, "???"),
        ]),
      ),
      dbWhatsAppIngestDeps,
    );
    const [after] = await db
      .select({ metadata: tickets.metadata })
      .from(tickets)
      .where(eq(tickets.id, ticket.id));
    expect((after.metadata as any)?.whatsappBot).toMatchObject({
      stage: "handed_off",
      unrecognized: 2,
    });

    // Further messages do not queue more bot messages.
    const before = await db
      .select({ id: whatsappMessages.id })
      .from(whatsappMessages)
      .where(
        and(
          eq(whatsappMessages.ticketId, ticket.id),
          eq(whatsappMessages.direction, "outbound"),
        ),
      );
    await ingestWhatsAppWebhookPayload(
      parseWhatsAppWebhook(
        textWebhook(phoneA, [
          textMessage(`wamid.p5.lim4.${suffix}`, waId, "still here"),
        ]),
      ),
      dbWhatsAppIngestDeps,
    );
    const afterRows = await db
      .select({ id: whatsappMessages.id })
      .from(whatsappMessages)
      .where(
        and(
          eq(whatsappMessages.ticketId, ticket.id),
          eq(whatsappMessages.direction, "outbound"),
        ),
      );
    expect(afterRows).toHaveLength(before.length);
  });

  it("records a menu choice on the ticket", async () => {
    const waId = `234804${suffix.slice(0, 6)}`;
    await ingestWhatsAppWebhookPayload(
      parseWhatsAppWebhook(
        textWebhook(phoneA, [
          textMessage(`wamid.p5.ch1.${suffix}`, waId, "hi"),
        ]),
      ),
      dbWhatsAppIngestDeps,
    );
    const [ticket] = await db
      .select({ id: tickets.id })
      .from(tickets)
      .where(
        and(
          eq(tickets.tenantId, tenantA),
          sql`${tickets.metadata}->>'whatsappWaId' = ${waId}`,
        ),
      )
      .limit(1);
    await ingestWhatsAppWebhookPayload(
      parseWhatsAppWebhook(
        textWebhook(phoneA, [
          textMessage(`wamid.p5.ch2.${suffix}`, waId, "2"),
        ]),
      ),
      dbWhatsAppIngestDeps,
    );
    const [row] = await db
      .select({ metadata: tickets.metadata })
      .from(tickets)
      .where(eq(tickets.id, ticket.id));
    expect((row.metadata as any)?.whatsappBot).toMatchObject({
      stage: "collected",
      choice: { key: "2", label: "Support" },
    });
  });

  it("does not run the bot for tenants that disabled it", async () => {
    await db
      .update(tenants)
      .set({
        settings: {
          features: { whatsapp: true },
          whatsapp: {
            bot: { enabled: false },
            // Keep the assertion about the bot menu exact: no auto-replies.
            afterHoursAutoReply: false,
          },
        },
      })
      .where(eq(tenants.id, tenantB));
    const waId = `234805${suffix.slice(0, 6)}`;
    await ingestWhatsAppWebhookPayload(
      parseWhatsAppWebhook(
        textWebhook(phoneB, [
          textMessage(`wamid.p5.off1.${suffix}`, waId, "hello"),
        ]),
      ),
      dbWhatsAppIngestDeps,
    );
    const [ticket] = await db
      .select({ id: tickets.id, metadata: tickets.metadata })
      .from(tickets)
      .where(
        and(
          eq(tickets.tenantId, tenantB),
          sql`${tickets.metadata}->>'whatsappWaId' = ${waId}`,
        ),
      )
      .limit(1);
    expect(ticket).toBeTruthy();
    expect(
      (ticket.metadata as any)?.whatsappBot,
    ).toBeUndefined();
    const outbound = await db
      .select({ id: whatsappMessages.id })
      .from(whatsappMessages)
      .where(
        and(
          eq(whatsappMessages.ticketId, ticket.id),
          eq(whatsappMessages.direction, "outbound"),
        ),
      );
    expect(outbound).toHaveLength(0);
  });

  it("does not message opted-out contacts with the bot menu", async () => {
    const waId = `234806${suffix.slice(0, 6)}`;
    await recordWhatsAppOptOut({
      tenantId: tenantA,
      connectionId: connA,
      waId,
    });
    // The contact writes in: a ticket is still created (customer-initiated
    // contact must reach staff) but NO business-initiated message is queued —
    // neither the bot menu nor an after-hours auto-reply.
    const summary = await ingestWhatsAppWebhookPayload(
      parseWhatsAppWebhook(
        textWebhook(phoneA, [
          textMessage(`wamid.p5.opt1.${suffix}`, waId, "hello"),
        ]),
      ),
      dbWhatsAppIngestDeps,
    );
    expect(summary.created).toBe(1);
    const [ticket] = await db
      .select({ id: tickets.id, metadata: tickets.metadata })
      .from(tickets)
      .where(
        and(
          eq(tickets.tenantId, tenantA),
          sql`${tickets.metadata}->>'whatsappWaId' = ${waId}`,
        ),
      )
      .limit(1);
    expect(ticket).toBeTruthy();
    expect((ticket.metadata as any)?.whatsappBot).toBeUndefined();
    const outbound = await db
      .select({ id: whatsappMessages.id })
      .from(whatsappMessages)
      .where(
        and(
          eq(whatsappMessages.tenantId, tenantA),
          eq(whatsappMessages.direction, "outbound"),
          eq(whatsappMessages.toWaId, waId),
        ),
      );
    expect(outbound).toHaveLength(0);
  });

  // -------------------------------------------------------------------------
  // Reports
  // -------------------------------------------------------------------------

  it("summarises WhatsApp activity for the tenant", async () => {
    const summary = await getWhatsAppReportSummary(tenantA, { days: 30 });
    expect(summary.windowDays).toBe(30);
    expect(summary.messages.inbound).toBeGreaterThan(0);
    expect(summary.tickets.created).toBeGreaterThan(0);
    expect(summary.routing.assigned + summary.routing.unassigned).toBeGreaterThan(0);
    expect(summary.consents.optedOut).toBeGreaterThanOrEqual(0);
    // Tenant B's data never leaks into A's summary.
    const summaryB = await getWhatsAppReportSummary(tenantB, { days: 30 });
    expect(summaryB.messages.inbound).toBeGreaterThan(0);
    expect(summaryB.tickets.created).toBe(1);
  });

  // -------------------------------------------------------------------------
  // Retention
  // -------------------------------------------------------------------------

  it("purges WhatsApp media past the retention window and redacts bodies", async () => {
    const old = new Date(Date.now() - 25 * 30 * 24 * 3600 * 1000);
    const ticketId = await insertTicket(tenantA, connA, {
      waId: "2348099999999",
      resolvedAt: old,
      status: "resolved",
    });
    // Tenant B's old-but-UNRESOLVED ticket must survive the sweep.
    const otherTicketId = await insertTicket(tenantB, connB, {
      waId: "2348088888888",
      resolvedAt: null,
      status: "open",
    });

    const [msgA] = await db
      .insert(messages)
      .values({
        tenantId: tenantA,
        ticketId,
        authorType: "customer",
        authorName: "Old Customer",
        body: "Old secret content",
      })
      .returning({ id: messages.id });
    await db.insert(whatsappMessages).values({
      tenantId: tenantA,
      connectionId: connA,
      ticketId,
      messageId: msgA.id,
      direction: "inbound",
      messageType: "text",
      externalId: `wamid.p5.old.${suffix}`,
      status: "processed",
      body: "Old secret content",
      fromWaId: "2348099999999",
    });

    const storageKey = `tenants/${tenantA}/tickets/${ticketId}/old-receipt.png`;
    const filePath = path.join(tempAttachDir, storageKey);
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, "old-bytes");
    await db.insert(attachments).values({
      tenantId: tenantA,
      ticketId,
      fileName: "old-receipt.png",
      mimeType: "image/png",
      sizeBytes: 9,
      sha256: "a".repeat(64),
      storageKey,
      scanStatus: "clean",
    });
    // A recent ticket for the same tenant must survive.
    const recentTicketId = await insertTicket(tenantA, connA, {
      waId: "2348077777777",
    });
    const recentKey = `tenants/${tenantA}/tickets/${recentTicketId}/recent.png`;
    const recentPath = path.join(tempAttachDir, recentKey);
    mkdirSync(path.dirname(recentPath), { recursive: true });
    writeFileSync(recentPath, "recent-bytes");
    await db.insert(attachments).values({
      tenantId: tenantA,
      ticketId: recentTicketId,
      fileName: "recent.png",
      mimeType: "image/png",
      sizeBytes: 12,
      sha256: "b".repeat(64),
      storageKey: recentKey,
      scanStatus: "clean",
    });
    // Tenant B's unresolved-ticket attachment must survive (isolation).
    const otherKey = `tenants/${tenantB}/tickets/${otherTicketId}/other.png`;
    await db.insert(attachments).values({
      tenantId: tenantB,
      ticketId: otherTicketId,
      fileName: "other.png",
      mimeType: "image/png",
      sizeBytes: 5,
      sha256: "c".repeat(64),
      storageKey: otherKey,
      scanStatus: "clean",
    });

    // Dry run reports without deleting.
    const dry = await runWhatsAppRetentionSweep({ dryRun: true });
    const dryTenant = dry.tenants.find((t) => t.tenantId === tenantA);
    expect(dryTenant).toBeTruthy();
    expect(dryTenant!.tickets).toBeGreaterThanOrEqual(1);
    expect(dryTenant!.attachments).toBeGreaterThanOrEqual(1);
    expect(existsSync(filePath)).toBe(true);

    // Real run purges.
    const real = await runWhatsAppRetentionSweep({ dryRun: false });
    const realTenant = real.tenants.find((t) => t.tenantId === tenantA);
    expect(realTenant).toBeTruthy();
    expect(realTenant!.attachments).toBeGreaterThanOrEqual(1);
    expect(existsSync(filePath)).toBe(false);
    expect(existsSync(recentPath)).toBe(true);

    const [attachmentRow] = await db
      .select()
      .from(attachments)
      .where(eq(attachments.storageKey, storageKey));
    expect(attachmentRow).toBeUndefined();
    const [otherAttachment] = await db
      .select({ id: attachments.id })
      .from(attachments)
      .where(eq(attachments.storageKey, otherKey));
    expect(otherAttachment).toBeTruthy();
    const [redacted] = await db
      .select({ body: messages.body })
      .from(messages)
      .where(eq(messages.id, msgA.id));
    expect(redacted.body).toBe(WHATSAPP_RETENTION_REDACTION);
    const [redactedLedger] = await db
      .select({ body: whatsappMessages.body })
      .from(whatsappMessages)
      .where(
        eq(whatsappMessages.externalId, `wamid.p5.old.${suffix}`),
      );
    expect(redactedLedger.body).toBe(WHATSAPP_RETENTION_REDACTION);

    // Repeat run is a no-op for this tenant.
    const again = await runWhatsAppRetentionSweep({ dryRun: false });
    const againTenant = again.tenants.find((t) => t.tenantId === tenantA);
    expect(againTenant?.attachments ?? 0).toBe(0);

    // Cutoff helper sanity within the DB test environment.
    expect(whatsappRetentionCutoff(24).getTime()).toBeLessThan(Date.now());
  });
});
