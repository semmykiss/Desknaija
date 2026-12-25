/**
 * Social media channel client (Facebook Pages, Instagram Business, X).
 *
 * Inbound webhooks arrive at POST /api/inbound/social/<connectionId>.
 * Every provider payload is normalised into the GraphMessage shape consumed
 * by the shared ingest pipeline, so idempotency, threading, ticket creation
 * and customer lookup behave exactly as they do for email and WhatsApp.
 *
 * No network calls happen here; the module is pure so provider payloads and
 * webhook signatures can be unit-tested without live accounts.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { GraphMessage, SkipReason } from "./graph";

export const SOCIAL_CHANNEL_TYPES = ["facebook", "instagram", "x"] as const;
export type SocialPlatform = (typeof SOCIAL_CHANNEL_TYPES)[number];

export const SOCIAL_PLATFORM_LABELS: Record<SocialPlatform, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  x: "X",
};

export function isSocialChannelType(
  value: string | null | undefined,
): value is SocialPlatform {
  return value === "facebook" || value === "instagram" || value === "x";
}

export type SocialRawMessage = {
  id: string;
  platform: SocialPlatform;
  senderId: string;
  senderName?: string | null;
  recipientId?: string | null;
  text?: string | null;
  createdAt?: string | null;
  conversationId?: string | null;
  replyToId?: string | null;
  isFromAccount?: boolean | null;
};

export type SocialConversion = {
  messages: GraphMessage[];
  skipped: Partial<Record<SkipReason, number>>;
  skippedCount: number;
};

type Rec = Record<string, unknown>;

function asRecord(value: unknown): Rec | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Rec)
    : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

/** Parse second/millisecond epoch values and ISO strings to UTC ISO. */
export function parseSocialTimestamp(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  let date: Date | null = null;
  if (value instanceof Date) {
    date = Number.isNaN(value.getTime()) ? null : value;
  } else if (typeof value === "number" && Number.isFinite(value)) {
    date = new Date(value < 1e12 ? value * 1000 : value);
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric))
        date = new Date(numeric < 1e12 ? numeric * 1000 : numeric);
    } else {
      const parsed = new Date(trimmed);
      if (!Number.isNaN(parsed.getTime())) date = parsed;
    }
  }
  if (!date || Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function attachmentFallback(
  attachments: unknown,
  platformLabel: string,
): string {
  const items = asArray(attachments);
  if (!items.length) return "";
  const kinds = items
    .map((item) => {
      const rec = asRecord(item);
      return str(rec?.type) ?? str(rec?.title);
    })
    .filter((v): v is string => Boolean(v));
  const unique = [...new Set(kinds)];
  return unique.length
    ? `[${platformLabel} attachment: ${unique.join(", ")}]`
    : `[${platformLabel} attachment]`;
}

function subjectFromText(
  text: string | null | undefined,
  platform: SocialPlatform,
  senderName?: string | null,
): string {
  const clean = (text ?? "").replace(/\s+/g, " ").trim();
  if (clean) return clean.length > 120 ? `${clean.slice(0, 117)}...` : clean;
  const who = senderName?.trim() || "customer";
  return `${SOCIAL_PLATFORM_LABELS[platform]} message from ${who}`.slice(
    0,
    300,
  );
}

/** Convert one extracted provider message to GraphMessage or mark it skipped. */
export function normalizeSocialMessage(
  raw: SocialRawMessage,
  ownAccountIds: string[] = [],
): GraphMessage | { skip: SkipReason } {
  if (!raw?.id || !raw?.senderId) return { skip: "no_sender" };
  if (raw.isFromAccount) return { skip: "own_message" };
  const own = new Set(ownAccountIds.map((v) => v.trim()).filter(Boolean));
  if (own.has(raw.senderId.trim())) return { skip: "own_message" };

  const body = (raw.text ?? "").trim() || "(empty message)";
  const senderName = raw.senderName?.trim() || null;
  return {
    id: raw.id,
    internetMessageId: null,
    conversationId: raw.conversationId ?? null,
    subject: subjectFromText(raw.text, raw.platform, senderName),
    from: {
      emailAddress: {
        address: `${raw.platform}:${raw.senderId}`.toLowerCase(),
        name: senderName,
      },
    },
    receivedDateTime: raw.createdAt ?? null,
    body: { contentType: "text", content: body },
    isDraft: false,
  };
}

// ---------------------------------------------------------------------------
// Provider payload extraction
// ---------------------------------------------------------------------------

function extractMetaMessaging(
  platform: "facebook" | "instagram",
  entryId: string | null,
  entryTime: unknown,
  messagingInput: unknown,
): SocialRawMessage[] {
  const out: SocialRawMessage[] = [];
  for (const itemUnknown of asArray(messagingInput)) {
    const item = asRecord(itemUnknown);
    if (!item) continue;
    const sender = asRecord(item.sender);
    const recipient = asRecord(item.recipient);
    const message = asRecord(item.message);
    if (!sender || !message) continue;
    const senderId = str(sender.id);
    const id = str(message.mid) ?? str(item.message_id);
    if (!senderId || !id) continue;
    const recipientId = str(recipient?.id) ?? entryId;
    const text =
      str(message.text) ??
      attachmentFallback(message.attachments, SOCIAL_PLATFORM_LABELS[platform]);
    out.push({
      id,
      platform,
      senderId,
      senderName: str(sender.name),
      recipientId,
      text,
      createdAt:
        parseSocialTimestamp(item.timestamp) ?? parseSocialTimestamp(entryTime),
      conversationId:
        platform === "instagram"
          ? `instagram:dm:${[senderId, recipientId ?? "account"].sort().join(":")}`
          : `facebook:dm:${[senderId, recipientId ?? "account"].sort().join(":")}`,
      replyToId: str(asRecord(message.reply_to)?.mid),
      isFromAccount:
        message.is_echo === true || Boolean(entryId && senderId === entryId),
    });
  }
  return out;
}

/** Extract raw Facebook Page messages, comments and feed posts from a webhook. */
export function extractFacebookMessages(payload: unknown): SocialRawMessage[] {
  const root = asRecord(payload);
  if (!root) return [];
  const out: SocialRawMessage[] = [];
  for (const entryUnknown of asArray(root.entry)) {
    const entry = asRecord(entryUnknown);
    if (!entry) continue;
    const entryId = str(entry.id);
    const entryTime = entry.time;
    out.push(
      ...extractMetaMessaging("facebook", entryId, entryTime, entry.messaging),
    );

    for (const changeUnknown of asArray(entry.changes)) {
      const change = asRecord(changeUnknown);
      if (!change) continue;
      const field = str(change.field)?.toLowerCase();
      if (field && field !== "feed" && field !== "comments") continue;
      const value = asRecord(change.value);
      if (!value) continue;
      const verb = str(value.verb)?.toLowerCase();
      if (verb && verb !== "add") continue;
      const item = (
        str(value.item) ?? (field === "comments" ? "comment" : "post")
      ).toLowerCase();
      if (
        ![
          "comment",
          "post",
          "status",
          "share",
          "photo",
          "video",
          "mention",
        ].includes(item)
      )
        continue;
      const from = asRecord(value.from);
      const senderId = str(from?.id) ?? str(value.sender_id);
      if (!senderId) continue;
      const isComment = item === "comment" || field === "comments";
      const postId = str(value.post_id);
      const id = isComment
        ? (str(value.comment_id) ?? str(value.id))
        : (str(value.post_id) ?? str(value.id));
      if (!id) continue;
      const text =
        str(value.message) ??
        str(value.text) ??
        attachmentFallback(value.attachments, "Facebook");
      out.push({
        id,
        platform: "facebook",
        senderId,
        senderName: str(from?.name),
        recipientId: entryId,
        text,
        createdAt:
          parseSocialTimestamp(value.created_time) ??
          parseSocialTimestamp(entryTime),
        conversationId: postId
          ? `facebook:post:${postId}:${senderId}`
          : `facebook:item:${id}:${senderId}`,
        replyToId: str(value.parent_id),
        isFromAccount: Boolean(entryId && senderId === entryId),
      });
    }
  }
  return out;
}

/** Extract raw Instagram Business messages, comments and mentions from a webhook. */
export function extractInstagramMessages(payload: unknown): SocialRawMessage[] {
  const root = asRecord(payload);
  if (!root) return [];
  const out: SocialRawMessage[] = [];
  for (const entryUnknown of asArray(root.entry)) {
    const entry = asRecord(entryUnknown);
    if (!entry) continue;
    const entryId = str(entry.id);
    const entryTime = entry.time;
    out.push(
      ...extractMetaMessaging("instagram", entryId, entryTime, entry.messaging),
    );

    for (const changeUnknown of asArray(entry.changes)) {
      const change = asRecord(changeUnknown);
      if (!change) continue;
      const field = str(change.field)?.toLowerCase();
      if (field !== "comments" && field !== "mentions" && field !== "messages")
        continue;
      const value = asRecord(change.value);
      if (!value) continue;

      if (field === "messages") {
        // Some Instagram webhook deliveries wrap messages inside a change.
        out.push(
          ...extractMetaMessaging("instagram", entryId, entryTime, [value]),
        );
        continue;
      }

      const from = asRecord(value.from) ?? asRecord(value.sender);
      const senderId = str(from?.id) ?? str(value.sender_id);
      if (!senderId) continue;
      const isComment = field === "comments";
      const mediaId = str(asRecord(value.media)?.id) ?? str(value.media_id);
      const id = isComment
        ? (str(value.id) ?? str(value.comment_id))
        : (str(value.id) ?? str(value.media_id));
      if (!id) continue;
      const senderName = str(from?.username) ?? str(from?.name);
      const text =
        str(value.text) ??
        str(value.message) ??
        (field === "mentions" ? "[Instagram mention]" : "");
      out.push({
        id,
        platform: "instagram",
        senderId,
        senderName,
        recipientId: entryId,
        text,
        createdAt:
          parseSocialTimestamp(value.created_time) ??
          parseSocialTimestamp(value.timestamp) ??
          parseSocialTimestamp(entryTime),
        conversationId:
          mediaId || str(value.post_id)
            ? `instagram:post:${mediaId ?? str(value.post_id)}:${senderId}`
            : `instagram:item:${id}:${senderId}`,
        replyToId: str(value.parent_id),
        isFromAccount: Boolean(entryId && senderId === entryId),
      });
    }
  }
  return out;
}

/** Extract X direct messages and tweet mentions/replies from an Account Activity payload. */
export function extractXMessages(payload: unknown): SocialRawMessage[] {
  const root = asRecord(payload);
  if (!root) return [];
  const out: SocialRawMessage[] = [];
  const forUserId = str(root.for_user_id);

  for (const eventUnknown of asArray(root.direct_message_events)) {
    const event = asRecord(eventUnknown);
    if (!event) continue;
    const create = asRecord(event.message_create);
    if (!create) continue;
    const senderId = str(create.sender_id);
    const target = asRecord(create.target);
    const recipientId = str(target?.recipient_id);
    const data = asRecord(create.message_data);
    const id = str(event.id) ?? str(create.id);
    if (!id || !senderId) continue;
    const text = str(data?.text) ?? attachmentFallback(data?.attachment, "X");
    out.push({
      id,
      platform: "x",
      senderId,
      senderName:
        str(create.sender_name) ??
        str(asRecord(data?.sender)?.name) ??
        str(event.sender_name),
      recipientId: recipientId ?? forUserId,
      text,
      createdAt: parseSocialTimestamp(event.created_timestamp),
      conversationId:
        senderId && recipientId
          ? `x:dm:${[senderId, recipientId].sort().join(":")}`
          : `x:dm:${senderId}:${forUserId ?? "account"}`,
      replyToId: null,
      isFromAccount: senderId === forUserId,
    });
  }

  for (const tweetUnknown of asArray(root.tweet_create_events)) {
    const tweet = asRecord(tweetUnknown);
    if (!tweet) continue;
    const user = asRecord(tweet.user);
    const senderId = str(user?.id_str) ?? str(user?.id);
    const id = str(tweet.id_str) ?? str(tweet.id);
    if (!id || !senderId) continue;
    const extended = asRecord(tweet.extended_tweet);
    const text =
      str(extended?.full_text) ??
      str(tweet.full_text) ??
      str(tweet.text) ??
      attachmentFallback(tweet.entities, "X");
    const inReplyTo =
      str(tweet.in_reply_to_status_id_str) ?? str(tweet.in_reply_to_status_id);
    const conversationId =
      str(tweet.conversation_id) ??
      (inReplyTo ? `x:thread:${inReplyTo}` : `x:tweet:${id}`);
    out.push({
      id,
      platform: "x",
      senderId,
      senderName: str(user?.name) ?? str(user?.screen_name),
      recipientId: forUserId,
      text,
      createdAt: parseSocialTimestamp(tweet.created_at),
      conversationId: conversationId.startsWith("x:")
        ? conversationId
        : `x:thread:${conversationId}`,
      replyToId: inReplyTo,
      isFromAccount: Boolean(forUserId && senderId === forUserId),
    });
  }

  return out;
}

export function extractSocialMessages(
  platform: SocialPlatform,
  payload: unknown,
): SocialRawMessage[] {
  if (platform === "facebook") return extractFacebookMessages(payload);
  if (platform === "instagram") return extractInstagramMessages(payload);
  return extractXMessages(payload);
}

/** Extract, filter and convert every social message in a webhook payload. */
export function socialPayloadToGraphMessages(
  platform: SocialPlatform,
  payload: unknown,
  ownAccountIds: string[] = [],
): SocialConversion {
  const raw = extractSocialMessages(platform, payload);
  const messages: GraphMessage[] = [];
  const skipped: Partial<Record<SkipReason, number>> = {};
  let skippedCount = 0;
  for (const item of raw) {
    const normalized = normalizeSocialMessage(item, ownAccountIds);
    if ("skip" in normalized) {
      skipped[normalized.skip] = (skipped[normalized.skip] ?? 0) + 1;
      skippedCount += 1;
      continue;
    }
    messages.push(normalized);
  }
  return { messages, skipped, skippedCount };
}

// ---------------------------------------------------------------------------
// Webhook authentication helpers
// ---------------------------------------------------------------------------

function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function signMetaPayload(rawBody: string, appSecret: string): string {
  return `sha256=${createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex")}`;
}

/** Validate Meta's X-Hub-Signature-256 header against the raw request body. */
export function verifyMetaSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  appSecret: string | null | undefined,
): boolean {
  const header = signatureHeader?.trim().toLowerCase();
  const secret = appSecret?.trim();
  if (!header || !secret || !header.startsWith("sha256=")) return false;
  const expected = signMetaPayload(rawBody, secret);
  return constantTimeEqual(header, expected);
}

export type MetaChallengeResult =
  | { ok: true; challenge: string }
  | { ok: false; reason: "missing_params" | "invalid_token" };

/** Validate Meta's webhook verification handshake query parameters. */
export function verifyMetaChallenge(
  params: URLSearchParams,
  verifyToken: string | null | undefined,
): MetaChallengeResult {
  const mode = params.get("hub.mode");
  const token = params.get("hub.verify_token");
  const challenge = params.get("hub.challenge");
  if (mode !== "subscribe" || !token || !challenge)
    return { ok: false, reason: "missing_params" };
  if (!verifyToken || !constantTimeEqual(token, verifyToken))
    return { ok: false, reason: "invalid_token" };
  return { ok: true, challenge };
}

/** Validate X's x-twitter-webhooks-signature against the raw request body. */
export function verifyXSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  consumerSecret: string | null | undefined,
): boolean {
  const header = signatureHeader?.trim();
  const secret = consumerSecret?.trim();
  if (!header || !secret || !header.startsWith("sha256=")) return false;
  const expected = `sha256=${createHmac("sha256", secret).update(rawBody, "utf8").digest("base64")}`;
  return constantTimeEqual(header, expected);
}

/** X Account Activity CRC response token. */
export function xWebhookCrcResponse(
  crcToken: string,
  consumerSecret: string,
): string {
  const digest = createHmac("sha256", consumerSecret)
    .update(crcToken, "utf8")
    .digest("base64");
  return `sha256=${digest}`;
}

/** Build a provider-shaped sample payload that exercises the real normaliser. */
export function buildTestSocialPayload(
  platform: SocialPlatform,
  nonce: string,
  now: Date = new Date(),
): unknown {
  const text = "This is a test message sent from Settings > Channels.";
  if (platform === "facebook") {
    return {
      object: "page",
      entry: [
        {
          id: `test-page-${nonce}`,
          time: Math.floor(now.getTime() / 1000),
          messaging: [
            {
              sender: {
                id: `test-fb-user-${nonce}`,
                name: "DeskNaija Test Customer",
              },
              recipient: { id: `test-page-${nonce}` },
              timestamp: now.getTime(),
              message: { mid: `m_test_${nonce}`, text },
            },
          ],
        },
      ],
    };
  }
  if (platform === "instagram") {
    return {
      object: "instagram",
      entry: [
        {
          id: `test-ig-account-${nonce}`,
          time: Math.floor(now.getTime() / 1000),
          messaging: [
            {
              sender: {
                id: `test-ig-user-${nonce}`,
                name: "DeskNaija Test Customer",
              },
              recipient: { id: `test-ig-account-${nonce}` },
              timestamp: now.getTime(),
              message: { mid: `ig_test_${nonce}`, text },
            },
          ],
        },
      ],
    };
  }
  return {
    for_user_id: `test-x-account-${nonce}`,
    direct_message_events: [
      {
        type: "message_create",
        id: `x_test_${nonce}`,
        created_timestamp: String(Math.floor(now.getTime() / 1000)),
        message_create: {
          sender_id: `test-x-user-${nonce}`,
          sender_name: "DeskNaija Test Customer",
          target: { recipient_id: `test-x-account-${nonce}` },
          message_data: { text },
        },
      },
    ],
  };
}
