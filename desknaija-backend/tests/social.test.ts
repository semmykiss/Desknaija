/**
 * Social media channel unit tests (no DB, no network).
 *
 * Covers Facebook, Instagram and X payload normalisation, signature helpers,
 * credential bundle parsing, and the shared ingest orchestration with injected
 * dependencies so threading and duplicate handling stay verifiable.
 */
import { describe, expect, it } from "vitest";
import {
  SOCIAL_CHANNEL_TYPES,
  buildTestSocialPayload,
  extractFacebookMessages,
  extractInstagramMessages,
  extractXMessages,
  isSocialChannelType,
  normalizeSocialMessage,
  parseSocialTimestamp,
  signMetaPayload,
  socialPayloadToGraphMessages,
  verifyMetaChallenge,
  verifyMetaSignature,
  verifyXSignature,
  xWebhookCrcResponse,
} from "@/lib/channels/social";
import {
  parseSocialTokenGrant,
  serializeSocialTokenGrant,
} from "@/lib/channels/social-oauth";
import { normalizeGraphMessage } from "@/lib/channels/graph";
import { ingestMessages, type IngestDeps } from "@/lib/channels/email-ingest";

describe("social helpers", () => {
  it("recognises the supported channel types", () => {
    expect(SOCIAL_CHANNEL_TYPES).toEqual(["facebook", "instagram", "x"]);
    expect(isSocialChannelType("facebook")).toBe(true);
    expect(isSocialChannelType("instagram")).toBe(true);
    expect(isSocialChannelType("x")).toBe(true);
    expect(isSocialChannelType("email_inbound")).toBe(false);
    expect(isSocialChannelType(null)).toBe(false);
  });

  it("parses epoch seconds, milliseconds and ISO timestamps", () => {
    expect(parseSocialTimestamp(1766000000)).toBe("2025-12-17T19:33:20.000Z");
    expect(parseSocialTimestamp(1766000000000)).toBe("2025-12-17T19:33:20.000Z");
    expect(parseSocialTimestamp("1766000000")).toBe("2025-12-17T19:33:20.000Z");
    expect(parseSocialTimestamp("2026-12-18T09:00:00Z")).toBe("2026-12-18T09:00:00.000Z");
    expect(parseSocialTimestamp("not-a-date")).toBeNull();
    expect(parseSocialTimestamp(null)).toBeNull();
  });

  it("serialises and parses OAuth token grants and rejects malformed/legacy secrets", () => {
    const grant = {
      accessToken: "tok_1",
      refreshToken: "ref_1",
      expiresAt: "2026-12-18T10:00:00.000Z",
      tokenType: "bearer",
      scopes: ["dm.read", "tweet.read"],
      accountId: "acct-1",
      pageId: "page-1",
    };
    expect(parseSocialTokenGrant(serializeSocialTokenGrant(grant))).toEqual(grant);
    expect(parseSocialTokenGrant("legacy-shared-secret")).toBeNull();
    expect(parseSocialTokenGrant(null)).toBeNull();
    expect(parseSocialTokenGrant("{not json")).toBeNull();
    expect(parseSocialTokenGrant(JSON.stringify({ accessToken: "" }))).toBeNull();
  });

  it("validates Meta signatures and verification challenges", () => {
    const body = JSON.stringify({ object: "page", entry: [] });
    const signature = signMetaPayload(body, "app-secret");
    expect(verifyMetaSignature(body, signature, "app-secret")).toBe(true);
    expect(verifyMetaSignature(`${body} `, signature, "app-secret")).toBe(false);
    expect(verifyMetaSignature(body, signature, "wrong-secret")).toBe(false);
    expect(verifyMetaSignature(body, null, "app-secret")).toBe(false);

    const params = new URLSearchParams({
      "hub.mode": "subscribe",
      "hub.verify_token": "verify-me",
      "hub.challenge": "challenge-123",
    });
    expect(verifyMetaChallenge(params, "verify-me")).toEqual({ ok: true, challenge: "challenge-123" });
    expect(verifyMetaChallenge(params, "other")).toEqual({ ok: false, reason: "invalid_token" });
    expect(verifyMetaChallenge(new URLSearchParams(), "verify-me")).toEqual({ ok: false, reason: "missing_params" });
  });

  it("validates X signatures and computes the CRC response token", async () => {
    const { createHmac } = await import("node:crypto");
    const body = JSON.stringify({ for_user_id: "1" });
    const signature = `sha256=${createHmac("sha256", "consumer-secret").update(body).digest("base64")}`;
    expect(verifyXSignature(body, signature, "consumer-secret")).toBe(true);
    expect(verifyXSignature(body, signature, "other")).toBe(false);
    expect(verifyXSignature(body, signature, null)).toBe(false);
    expect(xWebhookCrcResponse("crc-token", "consumer-secret")).toBe(
      `sha256=${createHmac("sha256", "consumer-secret").update("crc-token").digest("base64")}`
    );
  });

});

// ---------------------------------------------------------------------------
// Provider payload extraction
// ---------------------------------------------------------------------------

describe("provider payload extraction", () => {
  it("normalises a Facebook Page Messenger message into a GraphMessage", () => {
    const payload = {
      object: "page",
      entry: [
        {
          id: "page-1",
          time: 1766000000,
          messaging: [
            {
              sender: { id: "user-1" },
              recipient: { id: "page-1" },
              timestamp: 1766000001000,
              message: { mid: "m_abc", text: "My order has not arrived" },
            },
          ],
        },
      ],
    };
    const conversion = socialPayloadToGraphMessages("facebook", payload, ["page-1"]);
    expect(conversion.skippedCount).toBe(0);
    expect(conversion.messages).toHaveLength(1);
    const message = conversion.messages[0];
    expect(message.id).toBe("m_abc");
    expect(message.from?.emailAddress).toEqual({ address: "facebook:user-1", name: null });
    expect(message.subject).toBe("My order has not arrived");
    expect(message.body).toEqual({ contentType: "text", content: "My order has not arrived" });
    expect(message.conversationId).toBe("facebook:dm:page-1:user-1");
    expect(message.receivedDateTime).toBe("2025-12-17T19:33:21.000Z");

    const normalized = normalizeGraphMessage(message, []);
    expect(normalized.ok).toBe(true);
    if (normalized.ok) {
      expect(normalized.message.fromAddress).toBe("facebook:user-1");
      expect(normalized.message.conversationId).toBe("facebook:dm:page-1:user-1");
    }
  });

  it("extracts Facebook comments on posts and ignores removals and echoes", () => {
    const payload = {
      object: "page",
      entry: [
        {
          id: "page-1",
          time: 1766000000,
          changes: [
            {
              field: "feed",
              value: {
                item: "comment",
                verb: "add",
                comment_id: "c_1",
                post_id: "p_1",
                parent_id: "p_1",
                from: { id: "user-2", name: "Ada Obi" },
                message: "Is this still in stock?",
                created_time: 1766000005,
              },
            },
            {
              field: "feed",
              value: { item: "comment", verb: "remove", comment_id: "c_2", from: { id: "user-2" }, message: "spam" },
            },
          ],
          messaging: [
            {
              sender: { id: "page-1" },
              recipient: { id: "user-1" },
              message: { mid: "m_echo", text: "echo", is_echo: true },
            },
          ],
        },
      ],
    };
    const raw = extractFacebookMessages(payload);
    expect(raw).toHaveLength(2);
    const conversion = socialPayloadToGraphMessages("facebook", payload, ["page-1"]);
    expect(conversion.messages).toHaveLength(1);
    expect(conversion.skippedCount).toBe(1);
    expect(conversion.skipped.own_message).toBe(1);
    expect(conversion.messages[0].conversationId).toBe("facebook:post:p_1:user-2");
    expect(conversion.messages[0].from?.emailAddress?.name).toBe("Ada Obi");
    expect(conversion.messages[0].subject).toBe("Is this still in stock?");
  });

  it("extracts Instagram DMs and comments and prefers usernames", () => {
    const payload = {
      object: "instagram",
      entry: [
        {
          id: "ig-account-1",
          time: 1766000000,
          messaging: [
            {
              sender: { id: "ig-user-1" },
              recipient: { id: "ig-account-1" },
              timestamp: 1766000002,
              message: { mid: "ig_m1", text: "Do you ship to Abuja?" },
            },
          ],
          changes: [
            {
              field: "comments",
              value: {
                id: "ig_c1",
                media: { id: "media-9" },
                from: { id: "ig-user-2", username: "ada.o" },
                text: "Price please",
              },
            },
            {
              field: "comments",
              value: { id: "ig_c2", from: { id: "ig-account-1" }, text: "Our reply" },
            },
          ],
        },
      ],
    };
    const conversion = socialPayloadToGraphMessages("instagram", payload, ["ig-account-1"]);
    expect(conversion.messages).toHaveLength(2);
    expect(conversion.skipped.own_message).toBe(1);
    const dm = conversion.messages.find((m) => m.id === "ig_m1");
    expect(dm?.conversationId).toBe("instagram:dm:ig-account-1:ig-user-1");
    const comment = conversion.messages.find((m) => m.id === "ig_c1");
    expect(comment?.from?.emailAddress).toEqual({ address: "instagram:ig-user-2", name: "ada.o" });
    expect(comment?.conversationId).toBe("instagram:post:media-9:ig-user-2");
  });

  it("extracts X direct messages and tweet mentions and skips the account's own posts", () => {
    const payload = {
      for_user_id: "x-account-1",
      direct_message_events: [
        {
          id: "x_dm1",
          created_timestamp: "1766000000",
          message_create: {
            sender_id: "x-user-1",
            sender_name: "Ada",
            target: { recipient_id: "x-account-1" },
            message_data: { text: "Hello from DM" },
          },
        },
        {
          id: "x_dm_echo",
          created_timestamp: "1766000001",
          message_create: {
            sender_id: "x-account-1",
            target: { recipient_id: "x-user-1" },
            message_data: { text: "Outbound" },
          },
        },
      ],
      tweet_create_events: [
        {
          id_str: "x_tweet-1",
          created_at: "Wed Dec 17 21:33:20 +0000 2025",
          full_text: "@brand my invoice is wrong",
          in_reply_to_status_id_str: "x_parent-9",
          user: { id_str: "x-user-2", name: "Tunde" },
        },
      ],
    };
    const raw = extractXMessages(payload);
    expect(raw).toHaveLength(3);
    const conversion = socialPayloadToGraphMessages("x", payload, ["x-account-1"]);
    expect(conversion.messages).toHaveLength(2);
    expect(conversion.skipped.own_message).toBe(1);
    const dm = conversion.messages.find((m) => m.id === "x_dm1");
    expect(dm?.conversationId).toBe("x:dm:x-account-1:x-user-1");
    expect(dm?.receivedDateTime).toBe("2025-12-17T19:33:20.000Z");
    const tweet = conversion.messages.find((m) => m.id === "x_tweet-1");
    expect(tweet?.conversationId).toBe("x:thread:x_parent-9");
    expect(tweet?.subject).toBe("@brand my invoice is wrong");
  });

  it("builds provider-shaped test payloads that normalise cleanly for every platform", () => {
    const now = new Date("2026-12-18T09:00:00.000Z");
    for (const platform of SOCIAL_CHANNEL_TYPES) {
      const payload = buildTestSocialPayload(platform, "nonce-1", now);
      const conversion = socialPayloadToGraphMessages(platform, payload, []);
      expect(conversion.messages).toHaveLength(1);
      expect(conversion.skippedCount).toBe(0);
      expect(conversion.messages[0].from?.emailAddress?.address).toMatch(new RegExp(`^${platform}:test-`));
      expect(conversion.messages[0].body?.content).toContain("Settings > Channels");
    }
  });

  it("rejects messages without a sender or id", () => {
    const skip = (input: Record<string, unknown>) =>
      (normalizeSocialMessage(input as never) as { skip?: string }).skip;
    expect(skip({ id: "", platform: "facebook", senderId: "u" })).toBe("no_sender");
    expect(skip({ id: "m", platform: "facebook", senderId: "" })).toBe("no_sender");
    expect(skip({ id: "m", platform: "facebook", senderId: "u", isFromAccount: true })).toBe("own_message");
  });
});

// ---------------------------------------------------------------------------
// Shared ingest orchestration
// ---------------------------------------------------------------------------

function socialDeps() {
  const claimed = new Set<string>();
  const conversationToTicket = new Map<string, string>();
  const log: string[] = [];
  let created = 0;
  const deps: IngestDeps = {
    async findTicketForMessage({ conversationId }) {
      if (!conversationId) return null;
      return conversationToTicket.get(conversationId) ?? null;
    },
    async claimMessage({ message }) {
      if (claimed.has(message.externalId)) return false;
      claimed.add(message.externalId);
      return true;
    },
    async completeMessage({ externalId, ticketId }) {
      log.push(`complete:${externalId}:${ticketId ?? "none"}`);
    },
    async findOrCreateCustomer({ email, name }) {
      return { id: `cust-${email}`, name: name || email, email };
    },
    async createTicket({ subject }) {
      created += 1;
      const id = `ticket-${created}`;
      log.push(`create:${subject}`);
      return { id, number: created };
    },
    async addCustomerReply({ ticketId, body }) {
      log.push(`reply:${ticketId}:${body}`);
    },
  };
  // Mirror the DB lookup: the first processed message in a conversation binds the ticket.
  return {
    deps,
    log,
    bind(conversationId: string, ticketId: string) {
      conversationToTicket.set(conversationId, ticketId);
    },
  };
}

describe("social ingest pipeline", () => {
  const connection = { id: "conn-soc", tenantId: "tenant-1", address: "page-1", config: {} };

  it("creates a ticket then threads a second message in the same conversation as a reply", async () => {
    const firstPayload = buildTestSocialPayload("facebook", "1");
    const first = socialPayloadToGraphMessages("facebook", firstPayload, []);
    expect(first.messages).toHaveLength(1);
    const conversationId = first.messages[0].conversationId!;

    const fresh = socialDeps();
    const summary1 = await ingestMessages(connection, first.messages, fresh.deps, []);
    expect(summary1).toMatchObject({ created: 1, replies: 0, skipped: 0, failed: 0 });
    expect(fresh.log[0]).toMatch(/^create:/);

    const replyMessage = {
      ...first.messages[0],
      id: "m_reply_1",
      body: { contentType: "text", content: "Any update?" },
    };
    // Simulate a persisted conversation lookup from the first ticket.
    const harness2 = socialDeps();
    harness2.bind(conversationId, "ticket-1");
    const summary2 = await ingestMessages(connection, [replyMessage], harness2.deps, []);
    expect(summary2).toMatchObject({ created: 0, replies: 1, skipped: 0, failed: 0 });
    expect(harness2.log[0]).toBe("reply:ticket-1:Any update?");
  });

  it("treats a replayed social webhook as a duplicate", async () => {
    const harness = socialDeps();
    const payload = buildTestSocialPayload("x", "dup");
    const messages = socialPayloadToGraphMessages("x", payload, []).messages;
    const first = await ingestMessages(connection, messages, harness.deps, []);
    const second = await ingestMessages(connection, messages, harness.deps, []);
    expect(first.created).toBe(1);
    expect(second).toMatchObject({ processed: 0, skipped: 1 });
    expect(second.reasons.duplicate).toBe(1);
  });
});

