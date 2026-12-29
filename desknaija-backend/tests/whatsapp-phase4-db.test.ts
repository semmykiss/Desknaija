/**
 * Phase 4 durable database integration tests.
 *
 * Opt-in because they need a migrated database:
 *   WHATSAPP_DB_E2E=1 node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/whatsapp-phase4-db.test.ts
 *
 * Covers idempotent delivery status persistence + tenant/business-number
 * isolation, durable inbound media job enqueue/download/store/link, template
 * sync/toggle and queueing an approved template from a ticket outside the
 * 24-hour window.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  attachments,
  auditLogs,
  channelConnections,
  messages,
  tenants,
  tickets,
  users,
  whatsappMediaJobs,
  whatsappMessages,
  whatsappStatusUpdates,
  whatsappTemplates,
} from "@/lib/db/schema";
import { encryptSecret } from "@/lib/crypto/secrets";
import {
  parseWhatsAppWebhook,
  type WhatsAppInboundMessage,
} from "@/lib/channels/whatsapp-webhook";
import {
  dbWhatsAppIngestDeps,
  ingestWhatsAppWebhookPayload,
} from "@/lib/channels/whatsapp-inbound";
import { processWhatsAppMediaJob } from "@/lib/services/whatsapp-media";
import {
  listWhatsAppTemplatesCached,
  sendWhatsAppTemplateForTicket,
  setWhatsAppTemplateActive,
  syncWhatsAppTemplates,
} from "@/lib/services/whatsapp-templates";
import { buildActor } from "@/lib/authz/actor";

const run = process.env.WHATSAPP_DB_E2E === "1" ? describe : describe.skip;
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

function statusWebhook(phoneNumberId: string, statuses: unknown[]): string {
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba-p4",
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
              messages: [],
              statuses,
            },
          },
        ],
      },
    ],
  });
}

run("Phase 4 WhatsApp statuses, media and templates", () => {
  let tenantA = "";
  let tenantB = "";
  let connA = "";
  let connB = "";
  let userA = "";
  let phoneA = "";
  let phoneB = "";
  let tempAttachDir = "";
  let prevAttachmentDir: string | undefined;
  let ticketCounter = 300;

  async function insertTicket(
    tenantId: string,
    connectionId: string | null,
    opts: { channel?: "whatsapp"; waId?: string } = {},
  ): Promise<string> {
    ticketCounter += 1;
    const [row] = await db
      .insert(tickets)
      .values({
        tenantId,
        number: ticketCounter,
        subject: "Phase 4 WhatsApp test",
        status: "open",
        channel: opts.channel ?? "whatsapp",
        metadata: connectionId
          ? {
              whatsappConnectionId: connectionId,
              whatsappPhoneNumberId: connectionId === connA ? phoneA : phoneB,
              whatsappWaId: opts.waId ?? "2348012345678",
            }
          : {},
      })
      .returning({ id: tickets.id });
    return row.id;
  }

  async function insertInternalMessage(
    tenantId: string,
    ticketId: string,
    authorName = "Customer",
  ): Promise<string> {
    const [row] = await db
      .insert(messages)
      .values({
        tenantId,
        ticketId,
        authorType: "customer",
        authorName,
        body: "Inbound WhatsApp media",
      })
      .returning({ id: messages.id });
    return row.id;
  }

  beforeAll(async () => {
    prevAttachmentDir = process.env.ATTACHMENT_DIR;
    tempAttachDir = mkdtempSync(path.join(tmpdir(), "desknaija-p4-attach-"));
    process.env.ATTACHMENT_DIR = tempAttachDir;

    const [a] = await db
      .insert(tenants)
      .values({
        name: `Phase4 A ${suffix}`,
        slug: `p4a-${suffix}`,
        settings: { features: { whatsapp: true, attachments: true } },
      })
      .returning({ id: tenants.id });
    const [b] = await db
      .insert(tenants)
      .values({
        name: `Phase4 B ${suffix}`,
        slug: `p4b-${suffix}`,
        settings: { features: { whatsapp: true, attachments: true } },
      })
      .returning({ id: tenants.id });
    tenantA = a.id;
    tenantB = b.id;
    phoneA = `p4-${suffix}-a`;
    phoneB = `p4-${suffix}-b`;

    if (!process.env.APP_ENCRYPTION_KEY) {
      throw new Error("APP_ENCRYPTION_KEY is required for Phase 4 DB tests");
    }
    const secretA = encryptSecret(`token-a-${suffix}`, process.env);
    const secretB = encryptSecret(`token-b-${suffix}`, process.env);
    const connections = await db
      .insert(channelConnections)
      .values([
        {
          tenantId: tenantA,
          type: "whatsapp",
          name: "Phase4 A WhatsApp",
          address: "+2348000000011",
          config: {
            phoneNumberId: phoneA,
            businessAccountId: `waba-a-${suffix}`,
          },
          secret: secretA,
        },
        {
          tenantId: tenantB,
          type: "whatsapp",
          name: "Phase4 B WhatsApp",
          address: "+2348000000012",
          config: {
            phoneNumberId: phoneB,
            businessAccountId: `waba-b-${suffix}`,
          },
          secret: secretB,
        },
      ])
      .returning({
        id: channelConnections.id,
        name: channelConnections.name,
      });
    connA = connections.find((c) => c.name === "Phase4 A WhatsApp")!.id;
    connB = connections.find((c) => c.name === "Phase4 B WhatsApp")!.id;

    const [staff] = await db
      .insert(users)
      .values({
        tenantId: tenantA,
        name: "Phase4 Agent",
        email: `p4-agent-${suffix}@example.test`,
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

  it("stores delivery statuses idempotently with tenant + connection isolation and monotonic progression", async () => {
    const ticketA = await insertTicket(tenantA, connA);
    const ticketB = await insertTicket(tenantB, connB);
    const extA = `wamid.p4.out.a.${suffix}`;
    const extA2 = `wamid.p4.out.a2.${suffix}`;
    const extB = `wamid.p4.out.b.${suffix}`;

    await db.insert(whatsappMessages).values([
      {
        tenantId: tenantA,
        connectionId: connA,
        ticketId: ticketA,
        direction: "outbound",
        messageType: "text",
        externalId: extA,
        status: "queued",
        body: "Hello A",
      },
      {
        tenantId: tenantB,
        connectionId: connB,
        ticketId: ticketB,
        direction: "outbound",
        messageType: "text",
        externalId: extB,
        status: "queued",
        body: "Hello B",
      },
    ]);

    const withStatus = (status: string, extra: Record<string, unknown> = {}) =>
      parseWhatsAppWebhook(
        statusWebhook(phoneA, [
          { id: extA, status, timestamp: "1767225600", ...extra },
          { id: extB, status: "READ", timestamp: "1767225601" },
        ]),
      );

    const first = await ingestWhatsAppWebhookPayload(withStatus("DELIVERED"), dbWhatsAppIngestDeps);
    expect(first.statusUpdates).toBe(2);
    expect(first.statusesApplied).toBe(1);
    expect(first.statusesIgnored).toBe(1);

    const [rowA1] = await db
      .select()
      .from(whatsappMessages)
      .where(eq(whatsappMessages.externalId, extA));
    expect(rowA1.status).toBe("delivered");
    const [rowB1] = await db
      .select()
      .from(whatsappMessages)
      .where(eq(whatsappMessages.externalId, extB));
    expect(rowB1.status).toBe("queued");

    const statusRows1 = await db
      .select()
      .from(whatsappStatusUpdates)
      .where(
        and(
          eq(whatsappStatusUpdates.tenantId, tenantA),
          eq(whatsappStatusUpdates.messageExternalId, extA),
        ),
      );
    expect(statusRows1).toHaveLength(1);
    expect(statusRows1[0].status).toBe("delivered");
    expect(statusRows1[0].connectionId).toBe(connA);

    // Exact duplicate webhook status is absorbed.
    const duplicate = await ingestWhatsAppWebhookPayload(withStatus("DELIVERED"), dbWhatsAppIngestDeps);
    expect(duplicate.statusesDuplicate).toBe(1);
    expect(duplicate.statusesIgnored).toBe(1);
    expect(
      await db
        .select()
        .from(whatsappStatusUpdates)
        .where(eq(whatsappStatusUpdates.messageExternalId, extA)),
    ).toHaveLength(1);

    // Progression delivered -> read is applied.
    const read = await ingestWhatsAppWebhookPayload(withStatus("READ"), dbWhatsAppIngestDeps);
    expect(read.statusesApplied).toBe(1);
    const [rowA2] = await db
      .select()
      .from(whatsappMessages)
      .where(eq(whatsappMessages.externalId, extA));
    expect(rowA2.status).toBe("read");

    // Stale "sent" event is recorded idempotently but does not downgrade.
    const stale = await ingestWhatsAppWebhookPayload(withStatus("SENT"), dbWhatsAppIngestDeps);
    expect(stale.statusesApplied).toBe(1);
    const [rowA3] = await db
      .select()
      .from(whatsappMessages)
      .where(eq(whatsappMessages.externalId, extA));
    expect(rowA3.status).toBe("read");

    // Failed delivery on a separate queued message marks failed and audits.
    const ticketA2 = await insertTicket(tenantA, connA);
    await db.insert(whatsappMessages).values({
      tenantId: tenantA,
      connectionId: connA,
      ticketId: ticketA2,
      direction: "outbound",
      messageType: "text",
      externalId: extA2,
      status: "queued",
      body: "Will fail",
    });
    const failed = parseWhatsAppWebhook(
      statusWebhook(phoneA, [
        {
          id: extA2,
          status: "failed",
          timestamp: "1767225602",
          errors: [{ code: 131026, title: "Message undeliverable" }],
        },
      ]),
    );
    const failedSummary = await ingestWhatsAppWebhookPayload(failed, dbWhatsAppIngestDeps);
    expect(failedSummary.statusesApplied).toBe(1);
    const [rowFailed] = await db
      .select()
      .from(whatsappMessages)
      .where(eq(whatsappMessages.externalId, extA2));
    expect(rowFailed.status).toBe("failed");
    expect(rowFailed.error).toContain("131026");
    const audits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.tenantId, tenantA),
          eq(auditLogs.action, "ticket.whatsapp_delivery_failed"),
        ),
      );
    expect(audits.some((row) => row.entityId === ticketA2)).toBe(true);

    // Unknown ids and unsupported statuses are ignored and never create rows.
    const unknown = parseWhatsAppWebhook(
      statusWebhook(phoneA, [
        { id: "wamid.unknown", status: "DELIVERED", timestamp: "1767225603" },
        { id: extA, status: "bogus", timestamp: "1767225604" },
      ]),
    );
    const unknownSummary = await ingestWhatsAppWebhookPayload(unknown, dbWhatsAppIngestDeps);
    expect(unknownSummary.statusesIgnored).toBe(2);
  });

  it("syncs templates from the Graph API, isolates tenants and preserves local enable/disable choices", async () => {
    const actorA = buildActor({
      userId: userA,
      tenantId: tenantA,
      name: "Phase4 Agent",
      email: "p4@example.test",
      legacyRole: "agent",
      rbacV2: false,
    });
    const actorB = buildActor({
      userId: userA,
      tenantId: tenantB,
      name: "Phase4 Other",
      email: "p4b@example.test",
      legacyRole: "agent",
      rbacV2: false,
    });
    const metaTemplates = [
      {
        id: "tpl-order",
        name: `order_update_${suffix}`,
        language: "en_US",
        category: "UTILITY",
        status: "APPROVED",
        parameter_format: "POSITIONAL",
        components: [
          {
            type: "BODY",
            text: "Hi {{1}}, order {{2}} is ready.",
            example: { body_text: [["Ada", "DN-1"]] },
          },
        ],
      },
      {
        id: "tpl-rejected",
        name: `promo_${suffix}`,
        language: "en_US",
        category: "MARKETING",
        status: "REJECTED",
        rejected_reason: "INVALID_FORMAT",
        components: [{ type: "BODY", text: "Sale!" }],
      },
    ];
    const fetchImpl = vi.fn(async (url: string | URL) => {
      expect(String(url)).toContain(
        `/v27.0/waba-a-${suffix}/message_templates`,
      );
      return new Response(
        JSON.stringify({ data: metaTemplates, paging: {} }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;
    const env = {
      ...process.env,
      GRAPH_API_BASE: "http://127.0.0.1:4010",
      WHATSAPP_GRAPH_API_VERSION: "v27.0",
    };

    const synced = await syncWhatsAppTemplates(actorA, {
      connectionId: connA,
      fetchImpl,
      env,
    });
    expect(synced.synced).toBe(2);
    expect(await listWhatsAppTemplatesCached(tenantB)).toHaveLength(0);

    const orderTemplate = synced.templates.find(
      (t) => t.name === `order_update_${suffix}`,
    )!;
    expect(orderTemplate).toMatchObject({
      tenantId: tenantA,
      connectionId: connA,
      language: "en_US",
      status: "approved",
      isActive: true,
    });
    expect(orderTemplate.components).toHaveLength(1);

    // Disabling is local; a re-sync must not re-enable it.
    const disabled = await setWhatsAppTemplateActive(
      actorA,
      orderTemplate.id,
      false,
    );
    expect(disabled.isActive).toBe(false);
    await syncWhatsAppTemplates(actorA, {
      connectionId: connA,
      fetchImpl,
      env,
    });
    const [afterResync] = await db
      .select()
      .from(whatsappTemplates)
      .where(eq(whatsappTemplates.id, orderTemplate.id));
    expect(afterResync.isActive).toBe(false);
    await setWhatsAppTemplateActive(actorA, orderTemplate.id, true);

    // Another tenant cannot toggle this tenant's template.
    await expect(
      setWhatsAppTemplateActive(actorB, orderTemplate.id, false),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("queues an approved template from a ticket without requiring an open 24h window", async () => {
    const actor = buildActor({
      userId: userA,
      tenantId: tenantA,
      name: "Phase4 Agent",
      email: "p4-agent@example.test",
      legacyRole: "agent",
      rbacV2: false,
    });
    const [template] = await db
      .insert(whatsappTemplates)
      .values({
        tenantId: tenantA,
        connectionId: connA,
        externalId: `tpl-${suffix}`,
        name: `hello_${suffix}`,
        language: "en_US",
        category: "UTILITY",
        status: "APPROVED",
        components: [
          {
            type: "BODY",
            text: "Hi {{1}}, your ticket is being handled.",
            example: { body_text: [["Ada"]] },
          },
        ],
        isActive: true,
        lastSyncedAt: new Date(),
      })
      .returning();
    const ticketId = await insertTicket(tenantA, connA, {
      waId: "2348012345678",
    });

    const result = await sendWhatsAppTemplateForTicket(actor, ticketId, {
      templateId: template.id,
      parameters: ["Ada"],
    });
    expect(result.body).toBe("Hi Ada, your ticket is being handled.");

    const [internal] = await db
      .select()
      .from(messages)
      .where(eq(messages.id, result.messageId));
    expect(internal.ticketId).toBe(ticketId);
    expect(internal.authorType).toBe("agent");
    expect(internal.body).toBe("Hi Ada, your ticket is being handled.");

    const [queued] = await db
      .select()
      .from(whatsappMessages)
      .where(eq(whatsappMessages.id, result.whatsappMessageId));
    expect(queued).toMatchObject({
      tenantId: tenantA,
      connectionId: connA,
      ticketId,
      messageId: result.messageId,
      direction: "outbound",
      messageType: "template",
      templateId: template.id,
      templateName: template.name,
      templateLanguage: "en_US",
      toWaId: "2348012345678",
      status: "queued",
    });
    expect(queued.templateParameters).toEqual(["Ada"]);

    // Missing parameters are rejected before anything is queued.
    const before = await db
      .select({ id: whatsappMessages.id })
      .from(whatsappMessages)
      .where(eq(whatsappMessages.ticketId, ticketId));
    await expect(
      sendWhatsAppTemplateForTicket(actor, ticketId, {
        templateId: template.id,
        parameters: [],
      }),
    ).rejects.toMatchObject({ status: 400 });
    const after = await db
      .select({ id: whatsappMessages.id })
      .from(whatsappMessages)
      .where(eq(whatsappMessages.ticketId, ticketId));
    expect(after).toHaveLength(before.length);

    // Another tenant cannot send this tenant's ticket/template.
    const actorB = buildActor({
      userId: userA,
      tenantId: tenantB,
      name: "Phase4 Other",
      email: "p4-other@example.test",
      legacyRole: "agent",
      rbacV2: false,
    });
    await expect(
      sendWhatsAppTemplateForTicket(actorB, ticketId, {
        templateId: template.id,
        parameters: ["Ada"],
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("enqueues media jobs idempotently, downloads/stores privately and links the attachment/message", async () => {
    const ticketId = await insertTicket(tenantA, connA);
    const internalMessageId = await insertInternalMessage(tenantA, ticketId);
    const externalId = `wamid.p4.media.${suffix}`;
    const mediaId = `media-p4-${suffix}`;
    const [inboundRow] = await db
      .insert(whatsappMessages)
      .values({
        tenantId: tenantA,
        connectionId: connA,
        ticketId,
        messageId: internalMessageId,
        direction: "inbound",
        messageType: "image",
        externalId,
        status: "processed",
        body: "[Image: image/png] Receipt",
        fromWaId: "2348012345678",
      })
      .returning({ id: whatsappMessages.id });

    const message: WhatsAppInboundMessage = {
      id: externalId,
      from: "2348012345678",
      bsuid: null,
      type: "image",
      body: "[Image: image/png] Receipt",
      media: {
        id: mediaId,
        mimeType: "image/png",
        fileName: null,
        caption: "Receipt",
        sha256: null,
        voice: false,
      },
      customerName: "Ada",
      replyToExternalId: null,
      timestamp: new Date(),
      raw: {},
    };
    const enqueue = dbWhatsAppIngestDeps.enqueueInboundMedia!;
    for (let i = 0; i < 2; i++) {
      await enqueue({
        tenantId: tenantA,
        connectionId: connA,
        eventId: null,
        ticketId,
        messageId: internalMessageId,
        whatsappMessageRowId: inboundRow.id,
        message,
      });
    }
    const jobs = await db
      .select()
      .from(whatsappMediaJobs)
      .where(eq(whatsappMediaJobs.externalMessageId, externalId));
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      tenantId: tenantA,
      connectionId: connA,
      ticketId,
      messageId: internalMessageId,
      whatsappMessageId: inboundRow.id,
      mediaId,
      mediaType: "image",
      status: "pending",
    });
    const [pendingRow] = await db
      .select()
      .from(whatsappMessages)
      .where(eq(whatsappMessages.id, inboundRow.id));
    expect(pendingRow.mediaStatus).toBe("pending");

    const imageBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01,
    ]);
    const sha = createHash("sha256").update(imageBytes).digest("hex");
    const fetchImpl = vi.fn(async (url: string | URL) => {
      const value = String(url);
      if (value.endsWith(`/v27.0/${mediaId}`)) {
        return new Response(
          JSON.stringify({
            id: mediaId,
            url: "http://127.0.0.1:4010/mock-media/image.png",
            mime_type: "image/png",
            sha256: sha,
            file_size: imageBytes.length,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (value === "http://127.0.0.1:4010/mock-media/image.png") {
        return new Response(imageBytes, {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;
    const env = {
      ...process.env,
      GRAPH_API_BASE: "http://127.0.0.1:4010",
      WHATSAPP_GRAPH_API_VERSION: "v27.0",
    };

    const processed = await processWhatsAppMediaJob(jobs[0].id, {
      fetchImpl,
      env,
    });
    expect(processed).toMatchObject({
      ok: true,
      status: "processed",
      attachmentId: expect.any(String),
    });
    const attachmentId = processed.attachmentId!;

    const [attachment] = await db
      .select()
      .from(attachments)
      .where(eq(attachments.id, attachmentId));
    expect(attachment).toMatchObject({
      tenantId: tenantA,
      ticketId,
      messageId: internalMessageId,
      uploaderId: null,
      mimeType: "image/png",
      scanStatus: "clean",
      sizeBytes: imageBytes.length,
      isDeleted: false,
    });
    expect(attachment.fileName).toMatch(/\.png$/);
    expect(attachment.sha256).toBe(sha);

    const [storedRow] = await db
      .select()
      .from(whatsappMessages)
      .where(eq(whatsappMessages.id, inboundRow.id));
    expect(storedRow).toMatchObject({
      mediaStatus: "stored",
      mediaAttachmentId: attachmentId,
      messageId: internalMessageId,
    });

    const [finishedJob] = await db
      .select()
      .from(whatsappMediaJobs)
      .where(eq(whatsappMediaJobs.id, jobs[0].id));
    expect(finishedJob).toMatchObject({
      status: "processed",
      attachmentId,
      attempts: 1,
      mimeType: "image/png",
    });
    expect(finishedJob.processedAt).not.toBeNull();

    // Repeated processing is absorbed as a duplicate and does not upload again.
    const duplicate = await processWhatsAppMediaJob(jobs[0].id, {
      fetchImpl,
      env,
    });
    expect(duplicate).toMatchObject({
      ok: true,
      status: "duplicate",
      attachmentId,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("marks permanently unsupported inbound media failed without creating attachments", async () => {
    const ticketId = await insertTicket(tenantA, connA);
    const internalMessageId = await insertInternalMessage(tenantA, ticketId);
    const externalId = `wamid.p4.badext.${suffix}`;
    const mediaId = `media-p4-bad-${suffix}`;
    const [inboundRow] = await db
      .insert(whatsappMessages)
      .values({
        tenantId: tenantA,
        connectionId: connA,
        ticketId,
        messageId: internalMessageId,
        direction: "inbound",
        messageType: "document",
        externalId,
        status: "processed",
        body: "[Document: application/x-msdownload - virus.exe]",
        fromWaId: "2348012345678",
      })
      .returning({ id: whatsappMessages.id });
    const message: WhatsAppInboundMessage = {
      id: externalId,
      from: "2348012345678",
      bsuid: null,
      type: "document",
      body: "[Document: application/x-msdownload - virus.exe]",
      media: {
        id: mediaId,
        mimeType: "application/x-msdownload",
        fileName: "virus.exe",
        caption: null,
        sha256: null,
        voice: false,
      },
      customerName: null,
      replyToExternalId: null,
      timestamp: new Date(),
      raw: {},
    };
    await dbWhatsAppIngestDeps.enqueueInboundMedia!({
      tenantId: tenantA,
      connectionId: connA,
      eventId: null,
      ticketId,
      messageId: internalMessageId,
      whatsappMessageRowId: inboundRow.id,
      message,
    });
    const [job] = await db
      .select()
      .from(whatsappMediaJobs)
      .where(eq(whatsappMediaJobs.externalMessageId, externalId));

    const fetchImpl = vi.fn(async (url: string | URL) => {
      if (String(url).endsWith(`/v27.0/${mediaId}`)) {
        return new Response(
          JSON.stringify({
            id: mediaId,
            url: "http://127.0.0.1:4010/mock-media/virus.exe",
            mime_type: "application/x-msdownload",
            file_size: 10,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("should-not-download", { status: 200 });
    }) as unknown as typeof fetch;
    const result = await processWhatsAppMediaJob(job.id, {
      fetchImpl,
      env: {
        ...process.env,
        GRAPH_API_BASE: "http://127.0.0.1:4010",
        WHATSAPP_GRAPH_API_VERSION: "v27.0",
      },
    });
    expect(result.status).toBe("failed");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [failedJob] = await db
      .select()
      .from(whatsappMediaJobs)
      .where(eq(whatsappMediaJobs.id, job.id));
    expect(failedJob.status).toBe("failed");
    expect(failedJob.error).toMatch(/Unsupported media type/);
    const [failedRow] = await db
      .select()
      .from(whatsappMessages)
      .where(eq(whatsappMessages.id, inboundRow.id));
    expect(failedRow.mediaStatus).toBe("failed");
    expect(failedRow.mediaAttachmentId).toBeNull();
    expect(
      await db
        .select()
        .from(attachments)
        .where(eq(attachments.ticketId, ticketId)),
    ).toHaveLength(0);
  });
});
