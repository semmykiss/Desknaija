/**
 * Phase 5 unit tests (no database, no network).
 *
 * Covers bot/retention settings normalisation, consent opt-out detection,
 * bot menu building, reply triage (handover / choice / unrecognised limit),
 * bot state parsing, retention cutoffs and the ingest orchestration hooks
 * for consent + bot triage with injected fake dependencies.
 */
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WHATSAPP_BOT,
  DEFAULT_WHATSAPP_RETENTION_MONTHS,
  MAX_WHATSAPP_RETENTION_MONTHS,
  mergeWhatsAppSettings,
  normalizeWhatsAppSettings,
} from "@/lib/channels/whatsapp-settings";
import {
  isWhatsAppOptOutMessage,
  WHATSAPP_OPT_OUT_PHRASES,
} from "@/lib/services/whatsapp-consent";
import {
  buildWhatsAppBotMenuMessage,
  decideWhatsAppBotReply,
  parseWhatsAppBotReply,
  whatsappBotStateFromMetadata,
  type WhatsAppBotState,
} from "@/lib/services/whatsapp-bot";
import { whatsappRetentionCutoff } from "@/lib/services/whatsapp-retention";
import {
  ingestWhatsAppWebhookPayload,
  type WhatsAppIngestDeps,
} from "@/lib/channels/whatsapp-inbound";
import { parseWhatsAppWebhook } from "@/lib/channels/whatsapp-webhook";

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

describe("whatsapp settings (Phase 5)", () => {
  it("defaults the bot to enabled with the standard menu and retention 24 months", () => {
    const settings = normalizeWhatsAppSettings({});
    expect(settings.bot).toEqual(DEFAULT_WHATSAPP_BOT);
    expect(settings.bot.enabled).toBe(true);
    expect(settings.bot.menu).toEqual([
      { key: "1", label: "Sales" },
      { key: "2", label: "Support" },
      { key: "3", label: "Accounts" },
      { key: "4", label: "Talk to an agent" },
    ]);
    expect(settings.bot.handoverKeywords).toEqual(["4", "agent", "human"]);
    expect(settings.bot.unrecognizedLimit).toBe(2);
    expect(settings.retention.months).toBe(DEFAULT_WHATSAPP_RETENTION_MONTHS);
  });

  it("normalises tenant overrides and rejects junk", () => {
    const settings = normalizeWhatsAppSettings({
      bot: {
        enabled: false,
        menu: [
          { key: "1", label: "Billing" },
          { key: "1", label: "duplicate" },
          { key: "", label: "no key" },
          null,
          { key: "9", label: "x".repeat(120) },
        ],
        handoverKeywords: [" help ", "HELP", 42, ""],
        unrecognizedLimit: 99,
      },
      retention: { months: 999 },
    });
    expect(settings.bot.enabled).toBe(false);
    expect(settings.bot.menu).toEqual([{ key: "1", label: "Billing" }]);
    expect(settings.bot.handoverKeywords).toEqual(["help"]);
    // Out-of-range limit falls back to the default.
    expect(settings.bot.unrecognizedLimit).toBe(2);
    // Out-of-range retention falls back to the default.
    expect(settings.retention.months).toBe(DEFAULT_WHATSAPP_RETENTION_MONTHS);
    expect(MAX_WHATSAPP_RETENTION_MONTHS).toBe(120);
  });

  it("merges partial bot/retention patches without losing siblings", () => {
    const current = normalizeWhatsAppSettings({});
    const merged = mergeWhatsAppSettings(current, {
      bot: { menu: [{ key: "1", label: "Sales only" }] },
      retention: { months: 6 },
    });
    expect(merged.bot.enabled).toBe(true);
    expect(merged.bot.menu).toEqual([{ key: "1", label: "Sales only" }]);
    expect(merged.bot.handoverKeywords).toEqual(["4", "agent", "human"]);
    expect(merged.bot.unrecognizedLimit).toBe(2);
    expect(merged.retention.months).toBe(6);
    // Phase 2/3 settings survive.
    expect(merged.assignment).toBe("round_robin");
    expect(merged.businessHours.timezone).toBe("Africa/Lagos");
  });
});

// ---------------------------------------------------------------------------
// Consent
// ---------------------------------------------------------------------------

describe("consent opt-out detection", () => {
  it("matches the documented phrases case-insensitively as whole messages", () => {
    for (const phrase of ["STOP", "stop", "Stop", " UNSUBSCRIBE ", "Opt Out", "opt-out", "OPTOUT"]) {
      expect(isWhatsAppOptOutMessage(phrase)).toBe(true);
    }
    expect(WHATSAPP_OPT_OUT_PHRASES).toContain("stop");
  });

  it("does not match partial or embedded phrases", () => {
    expect(isWhatsAppOptOutMessage("please stop messaging me")).toBe(false);
    expect(isWhatsAppOptOutMessage("STOP NOW")).toBe(false);
    expect(isWhatsAppOptOutMessage("unsubscribe from emails too")).toBe(false);
    expect(isWhatsAppOptOutMessage("")).toBe(false);
    expect(isWhatsAppOptOutMessage("   ")).toBe(false);
    expect(isWhatsAppOptOutMessage("stop\n")).toBe(true); // trimmed
  });
});

// ---------------------------------------------------------------------------
// Bot triage
// ---------------------------------------------------------------------------

const BOT = normalizeWhatsAppSettings({}).bot;

describe("bot menu + reply triage", () => {
  it("builds a menu message listing every option and the handover hint", () => {
    const message = buildWhatsAppBotMenuMessage(BOT);
    expect(message).toContain("1. Sales");
    expect(message).toContain("2. Support");
    expect(message).toContain("3. Accounts");
    expect(message).toContain("4. Talk to an agent");
    // "agent"/"human" are not menu keys, so the hint mentions them.
    expect(message).toContain("agent");
  });

  it("classifies handover keywords, menu keys, labels and unrecognised replies", () => {
    expect(parseWhatsAppBotReply("4", BOT)).toEqual({
      kind: "handover",
      keyword: "4",
    });
    expect(parseWhatsAppBotReply(" AGENT ", BOT)).toEqual({
      kind: "handover",
      keyword: "agent",
    });
    expect(parseWhatsAppBotReply("Human", BOT)).toMatchObject({
      kind: "handover",
    });
    expect(parseWhatsAppBotReply("2", BOT)).toEqual({
      kind: "choice",
      key: "2",
      label: "Support",
    });
    // Typing the full label also counts as the choice.
    expect(parseWhatsAppBotReply("accounts", BOT)).toMatchObject({
      kind: "choice",
      key: "3",
    });
    expect(parseWhatsAppBotReply("I need help with an invoice", BOT)).toEqual({
      kind: "unrecognized",
    });
    expect(parseWhatsAppBotReply("", BOT)).toEqual({
      kind: "unrecognized",
    });
  });

  it("reads bot state from ticket metadata defensively", () => {
    expect(whatsappBotStateFromMetadata(null)).toBeNull();
    expect(whatsappBotStateFromMetadata({})).toBeNull();
    expect(
      whatsappBotStateFromMetadata({ whatsappBot: { stage: "bogus" } }),
    ).toBeNull();
    const state = whatsappBotStateFromMetadata({
      whatsappBot: {
        stage: "menu",
        unrecognized: 1,
        choice: { key: "2", label: "Support" },
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    });
    expect(state).toMatchObject({ stage: "menu", unrecognized: 1 });
    expect(state?.choice).toEqual({ key: "2", label: "Support" });
  });

  const menuState: WhatsAppBotState = {
    stage: "menu",
    unrecognized: 0,
    choice: null,
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  it("hands over immediately on a handover keyword", () => {
    const decision = decideWhatsAppBotReply({
      body: "4",
      bot: BOT,
      state: menuState,
    });
    expect(decision.action.kind).toBe("handover");
    expect(decision.handoverReason).toBe("keyword");
    expect(decision.nextState.stage).toBe("handed_off");
    expect(decision.message).toBeTruthy();
  });

  it("records a menu choice and confirms", () => {
    const decision = decideWhatsAppBotReply({
      body: "1",
      bot: BOT,
      state: menuState,
    });
    expect(decision.action).toMatchObject({ kind: "choice", key: "1" });
    expect(decision.nextState.stage).toBe("collected");
    expect(decision.nextState.choice).toEqual({ key: "1", label: "Sales" });
    expect(decision.message).toContain("Sales");
  });

  it("resends the menu below the limit and hands over at the limit", () => {
    const first = decideWhatsAppBotReply({
      body: "blah",
      bot: BOT,
      state: menuState,
    });
    expect(first.action.kind).toBe("unrecognized");
    expect(first.nextState).toMatchObject({
      stage: "menu",
      unrecognized: 1,
    });
    expect(first.handoverReason).toBeNull();
    expect(first.message).toContain("1. Sales");

    const second = decideWhatsAppBotReply({
      body: "blah again",
      bot: BOT,
      state: { ...menuState, unrecognized: 1 },
    });
    expect(second.handoverReason).toBe("unrecognized_limit");
    expect(second.nextState.stage).toBe("handed_off");
    expect(second.nextState.unrecognized).toBe(2);
  });

  it("honours a custom unrecognised limit", () => {
    const bot = { ...BOT, unrecognizedLimit: 1 };
    const decision = decideWhatsAppBotReply({
      body: "huh",
      bot,
      state: menuState,
    });
    expect(decision.handoverReason).toBe("unrecognized_limit");
  });
});

// ---------------------------------------------------------------------------
// Retention cutoff
// ---------------------------------------------------------------------------

describe("retention cutoff", () => {
  it("subtracts the configured number of months", () => {
    const now = new Date("2026-12-26T12:00:00.000Z");
    const cutoff = whatsappRetentionCutoff(24, now);
    expect(cutoff.toISOString()).toBe("2024-12-26T12:00:00.000Z");
    expect(whatsappRetentionCutoff(1, now).toISOString()).toBe(
      "2026-11-26T12:00:00.000Z",
    );
    expect(whatsappRetentionCutoff(120, now).toISOString()).toBe(
      "2016-12-26T12:00:00.000Z",
    );
  });
});

// ---------------------------------------------------------------------------
// Ingest orchestration hooks
// ---------------------------------------------------------------------------

function webhookJson(messages: Array<Record<string, unknown>>): string {
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba-1",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: {
                display_phone_number: "2348000000000",
                phone_number_id: "phone-1",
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

function textMessage(id: string, body: string) {
  return {
    from: "2348012345678",
    id,
    timestamp: "1767225600",
    type: "text",
    text: { body },
  };
}

function ingestDeps(overrides: Partial<WhatsAppIngestDeps> = {}) {
  const calls = {
    consent: [] as any[],
    bot: [] as any[],
    replies: [] as any[],
  };
  const deps: WhatsAppIngestDeps = {
    resolveConnection: vi.fn(async () => ({
      id: "conn-1",
      tenantId: "tenant-1",
      phoneNumberId: "phone-1",
      whatsappEnabled: true,
    })),
    claimInboundMessage: vi.fn(async () => true),
    completeInboundMessage: vi.fn(async () => {}),
    findActiveTicketForContact: vi.fn(async () => null),
    findOrCreateCustomer: vi.fn(async () => ({ id: "cust-1", name: "Ada" })),
    createTicket: vi.fn(async () => ({
      id: "ticket-1",
      number: 100,
      created: true,
      messageId: "msg-internal-1",
    })),
    addCustomerReply: vi.fn(async (args) => {
      calls.replies.push(args);
      return { id: "msg-reply-1" };
    }),
    recordConsentOptOut: vi.fn(async (args) => {
      calls.consent.push(args);
      return isWhatsAppOptOutMessage(args.body);
    }),
    botInbound: vi.fn(async (args) => {
      calls.bot.push(args);
    }),
    ...overrides,
  };
  return { deps, calls };
}

describe("ingest consent + bot hooks", () => {
  it("records consent opt-outs without creating tickets or running the bot", async () => {
    const { deps, calls } = ingestDeps();
    const parsed = parseWhatsAppWebhook(
      webhookJson([textMessage("wamid.stop", "STOP")]),
    );
    const summary = await ingestWhatsAppWebhookPayload(parsed, deps, {
      eventId: "evt-stop",
    });
    expect(summary.consentOptOuts).toBe(1);
    expect(summary.processed).toBe(1);
    expect(summary.created).toBe(0);
    expect(summary.replies).toBe(0);
    expect(calls.consent).toHaveLength(1);
    expect(calls.consent[0]).toMatchObject({
      tenantId: "tenant-1",
      connectionId: "conn-1",
      waId: "2348012345678",
      body: "STOP",
    });
    expect(calls.bot).toHaveLength(0);
    expect(calls.replies).toHaveLength(0);
  });

  it("attaches an opt-out to an existing active ticket but never creates one", async () => {
    const { deps, calls } = ingestDeps({
      findActiveTicketForContact: vi.fn(async () => ({ id: "ticket-active" })),
    });
    const parsed = parseWhatsAppWebhook(
      webhookJson([textMessage("wamid.stop2", "unsubscribe")]),
    );
    const summary = await ingestWhatsAppWebhookPayload(parsed, deps);
    expect(summary.consentOptOuts).toBe(1);
    expect(summary.replies).toBe(0);
    expect(calls.replies).toHaveLength(1);
    expect(calls.replies[0]).toMatchObject({ ticketId: "ticket-active" });
    expect(calls.bot).toHaveLength(0);
  });

  it("runs the bot after creating a ticket and after replies", async () => {
    const { deps, calls } = ingestDeps();
    const created = await ingestWhatsAppWebhookPayload(
      parseWhatsAppWebhook(webhookJson([textMessage("wamid.a", "hello")])),
      deps,
    );
    expect(created.created).toBe(1);
    expect(calls.bot).toHaveLength(1);
    expect(calls.bot[0]).toMatchObject({
      tenantId: "tenant-1",
      connectionId: "conn-1",
      ticketId: "ticket-1",
      waId: "2348012345678",
      body: "hello",
      isNewTicket: true,
    });

    const replied = await ingestWhatsAppWebhookPayload(
      parseWhatsAppWebhook(
        webhookJson([textMessage("wamid.b", "thanks")]),
      ),
      ingestDeps({
        findActiveTicketForContact: vi.fn(async () => ({
          id: "ticket-active",
        })),
      }).deps,
    );
    expect(replied.replies).toBe(1);
  });

  it("never loses a message when the bot or consent hook throws", async () => {
    const { deps } = ingestDeps({
      botInbound: vi.fn(async () => {
        throw new Error("bot exploded");
      }),
      recordConsentOptOut: vi.fn(async () => {
        throw new Error("consent exploded");
      }),
    });
    const summary = await ingestWhatsAppWebhookPayload(
      parseWhatsAppWebhook(webhookJson([textMessage("wamid.c", "hi")])),
      deps,
    );
    expect(summary).toMatchObject({ processed: 1, created: 1, failed: 0 });
  });

  it("does not call the bot when the dependency is absent (Phase 2-4 fakes)", async () => {
    const { deps } = ingestDeps({
      recordConsentOptOut: undefined,
      botInbound: undefined,
    });
    const summary = await ingestWhatsAppWebhookPayload(
      parseWhatsAppWebhook(webhookJson([textMessage("wamid.d", "hi")])),
      deps,
    );
    expect(summary).toMatchObject({ processed: 1, created: 1 });
    expect(summary.consentOptOuts).toBe(0);
  });
});
