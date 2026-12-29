/**
 * Provider-agnostic inbound email channel.
 *
 * A tenant connects an inbound mailbox address (for example support@acme.ng)
 * in Settings -> Channels. Mail is forwarded to that address's webhook:
 *
 *   POST /api/inbound/email/<connectionId>
 *   x-inbound-secret: <per-connection secret>   (or ?secret=)
 *
 * The payload may be our generic JSON shape or the inbound webhook shapes
 * used by Postmark, Mailgun and Resend-style `email.received` events. It is
 * normalised into the same GraphMessage shape as Microsoft Graph mail, then
 * handed to the shared `ingestMessages` pipeline, so idempotency, skip rules,
 * threading and ticket creation/replies are identical across channels.
 */
import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  channelConnections,
  channelMessages,
  tenants,
  tickets,
} from "@/lib/db/schema";
import { decryptSecret, safeEqual } from "@/lib/crypto/secrets";
import { isFeatureEnabled } from "@/lib/features";
import { writeAudit } from "@/lib/audit";
import { ServiceError } from "@/lib/services/errors";
import {
  headerValue,
  normalizeGraphMessage,
  normalizeMessageId,
  parseAddressList,
  type GraphMessage,
} from "./graph";
import {
  dbIngestDeps,
  ingestMessages,
  type IngestConnection,
  type IngestDeps,
  type IngestSummary,
} from "./email-ingest";

export const EMAIL_INBOUND_TYPE = "email_inbound" as const;
export const INBOUND_SECRET_HEADER = "x-inbound-secret";

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type HeaderPair = { name: string; value: string };

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/** Parse "Ada Obi <ada@customer.ng>", "ada@customer.ng" or an address object. */
export function parseEmailAddress(
  input: unknown,
): { email: string; name: string | null } | null {
  if (input && typeof input === "object") {
    const rec = input as Record<string, unknown>;
    const nested =
      rec.emailAddress && typeof rec.emailAddress === "object"
        ? (rec.emailAddress as Record<string, unknown>)
        : rec;
    const rawEmail = nested.address ?? nested.email;
    const rawName = nested.name ?? nested.displayName;
    if (typeof rawEmail !== "string") return null;
    const email = rawEmail.trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return null;
    const name =
      typeof rawName === "string" && rawName.trim() ? rawName.trim() : null;
    return { email, name };
  }
  if (typeof input !== "string") return null;
  let text = input.trim();
  if (!text) return null;
  let name: string | null = null;
  const angle = text.match(/^(.*?)<([^<>]+)>\s*$/);
  if (angle) {
    name =
      angle[1]
        .trim()
        .replace(/^["']|["']$/g, "")
        .trim() || null;
    text = angle[2].trim();
  }
  const email = text.toLowerCase();
  if (!EMAIL_RE.test(email)) return null;
  return { email, name };
}

function looksLikeMailgun(p: Record<string, unknown>): boolean {
  return (
    "body-plain" in p ||
    "body-html" in p ||
    "stripped-text" in p ||
    "message-headers" in p
  );
}

function looksLikePostmark(p: Record<string, unknown>): boolean {
  const fromPresent = "From" in p || "FromFull" in p;
  return (
    fromPresent &&
    ("TextBody" in p ||
      "HtmlBody" in p ||
      "FromFull" in p ||
      "MailboxHash" in p)
  );
}

/** Normalise the many header encodings (object, [name, value][] or {name,value}[]). */
export function normalizeHeaders(input: unknown): HeaderPair[] {
  if (!input) return [];
  if (Array.isArray(input)) {
    const out: HeaderPair[] = [];
    for (const entry of input) {
      if (Array.isArray(entry) && entry.length >= 2) {
        out.push({ name: String(entry[0]), value: String(entry[1]) });
      } else if (entry && typeof entry === "object") {
        const rec = entry as Record<string, unknown>;
        const name = rec.name ?? rec.Name ?? rec.key;
        const value = rec.value ?? rec.Value;
        if (typeof name === "string" && value !== undefined && value !== null) {
          out.push({
            name,
            value: Array.isArray(value) ? value.join(" ") : String(value),
          });
        }
      }
    }
    return out;
  }
  if (typeof input === "object") {
    return Object.entries(input as Record<string, unknown>)
      .filter(([, value]) => value !== undefined && value !== null)
      .map(([name, value]) => ({
        name,
        value: Array.isArray(value)
          ? value.map(String).join(" ")
          : String(value),
      }));
  }
  return [];
}

function splitReferences(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((v) => normalizeMessageId(String(v)))
      .filter((v): v is string => Boolean(v));
  }
  if (typeof value !== "string") return [];
  return value
    .split(/[\s,]+/)
    .map((v) => normalizeMessageId(v))
    .filter((v): v is string => Boolean(v));
}

function parseDate(value: unknown): Date | null {
  if (value instanceof Date)
    return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value < 1e12 ? value * 1000 : value);
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

export type InboundNormalizeResult =
  | { ok: true; message: GraphMessage }
  | { ok: false; reason: "invalid_payload" | "no_sender" };

/**
 * Turn an inbound webhook payload into the GraphMessage shape consumed by
 * `ingestMessages`. Pure: no network, no DB, no clock dependence.
 *
 * Idempotency key: provider message id when present, else the RFC Message-ID,
 * else a SHA-256 of (sender, subject, body, date) so webhook retries dedupe.
 */
export function normalizeInboundEmailPayload(
  payload: unknown,
  opts: { connectionId: string } = { connectionId: "" },
): InboundNormalizeResult {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, reason: "invalid_payload" };
  }
  const p = payload as Record<string, unknown>;

  let from: unknown;
  let subject: unknown;
  let text: unknown;
  let html: unknown;
  let headersInput: unknown;
  let messageId: unknown;
  let inReplyTo: unknown;
  let referencesInput: unknown;
  let dateInput: unknown;
  let externalIdInput: unknown;

  const eventData =
    p.type === "email.received" &&
    p.data &&
    typeof p.data === "object" &&
    !Array.isArray(p.data)
      ? (p.data as Record<string, unknown>)
      : null;

  if (eventData) {
    // Resend-style email.received event (and similar { type, data } envelopes).
    from = eventData.from;
    subject = eventData.subject;
    text = eventData.text;
    html = eventData.html ?? eventData.body;
    headersInput = eventData.headers;
    messageId = eventData.message_id ?? eventData.messageId;
    inReplyTo = eventData.in_reply_to ?? eventData.inReplyTo;
    referencesInput = eventData.references;
    dateInput = eventData.created_at ?? eventData.date;
    externalIdInput = eventData.email_id ?? eventData.id;
  } else if (looksLikeMailgun(p)) {
    from = p.from ?? p.sender;
    subject = p.subject ?? p.Subject;
    text = p["body-plain"] ?? p["stripped-text"] ?? p.text;
    html = p["body-html"] ?? p.html;
    headersInput = p["message-headers"] ?? p.headers;
    messageId = p["Message-Id"] ?? p["message-id"] ?? p.messageId;
    inReplyTo = p["In-Reply-To"] ?? p.inReplyTo;
    dateInput = p.Date ?? p.date;
    externalIdInput = messageId;
  } else if (looksLikePostmark(p)) {
    const fromFull =
      p.FromFull && typeof p.FromFull === "object" && !Array.isArray(p.FromFull)
        ? (p.FromFull as Record<string, unknown>)
        : null;
    from = fromFull ? { address: fromFull.Email, name: fromFull.Name } : p.From;
    subject = p.Subject ?? p.subject;
    text = p.TextBody ?? p.StrippedTextReply ?? p.text;
    html = p.HtmlBody ?? p.html;
    headersInput = p.Headers ?? p.headers;
    messageId = p.MessageID ?? p.messageId;
    dateInput = p.Date ?? p.date;
    externalIdInput = p.MessageID;
  } else {
    from = p.from ?? p.From ?? p.sender;
    subject = p.subject ?? p.Subject;
    text = p.text ?? p.plain ?? p.body;
    html = p.html;
    headersInput = p.headers;
    messageId = p.messageId ?? p.message_id ?? p["message-id"];
    inReplyTo = p.inReplyTo ?? p.in_reply_to;
    referencesInput = p.references;
    dateInput = p.date ?? p.receivedAt ?? p.received_at;
    externalIdInput = p.emailId ?? p.email_id ?? p.externalId;
  }

  const headers = normalizeHeaders(headersInput);
  const parsedFrom = parseEmailAddress(from);
  if (!parsedFrom) return { ok: false, reason: "no_sender" };

  const headerMessageId = headerValue(headers, "message-id");
  const providedMessageId = typeof messageId === "string" ? messageId : null;
  const internetMessageId = normalizeMessageId(
    headerMessageId ??
      providedMessageId ??
      (typeof externalIdInput === "string" ? externalIdInput : null),
  );

  const normalizedInReplyTo = normalizeMessageId(
    headerValue(headers, "in-reply-to") ??
      (typeof inReplyTo === "string" ? inReplyTo : null),
  );
  const explicitReferences = splitReferences(referencesInput);
  const references = explicitReferences.length
    ? explicitReferences
    : splitReferences(headerValue(headers, "references"));

  const textBody = typeof text === "string" ? text : "";
  const htmlBody = typeof html === "string" ? html : "";
  const cleanSubject =
    typeof subject === "string" && subject.trim()
      ? subject.trim()
      : "(no subject)";
  const receivedAt = parseDate(dateInput);

  const providedExternalId =
    typeof externalIdInput === "string" && externalIdInput.trim()
      ? externalIdInput.trim()
      : typeof messageId === "string" && messageId.trim() && !internetMessageId
        ? messageId.trim()
        : null;

  const externalId = providedExternalId
    ? providedExternalId.slice(0, 512)
    : internetMessageId
      ? `msgid:${internetMessageId}`.slice(0, 512)
      : `sha256:${createHash("sha256")
          .update(
            [
              opts.connectionId,
              parsedFrom.email,
              cleanSubject,
              textBody || htmlBody,
              receivedAt ? receivedAt.toISOString() : "",
            ].join("\n"),
          )
          .digest("hex")}`;

  // Preserve provider headers (auto-reply markers etc.) and make sure the
  // threading headers are present for normalizeGraphMessage to parse.
  const graphHeaders: HeaderPair[] = [...headers];

  // Some webhooks send recipients as plain fields instead of headers; surface
  // them as To/Cc headers so normalization (and the ticket CC list) sees them.
  const explicitTo = parseAddressList(
    [
      typeof p.to === "string" ? p.to : null,
      typeof p.To === "string" ? p.To : null,
      Array.isArray(p.to) ? (p.to as unknown[]).map(String).join(", ") : null,
    ]
      .filter(Boolean)
      .join(", "),
  );
  if (explicitTo.length && !headerValue(headers, "to")) {
    graphHeaders.push({ name: "To", value: explicitTo.join(", ") });
  }
  const explicitCc = parseAddressList(
    [
      typeof p.cc === "string" ? p.cc : null,
      typeof p.Cc === "string" ? p.Cc : null,
      Array.isArray(p.cc) ? (p.cc as unknown[]).map(String).join(", ") : null,
    ]
      .filter(Boolean)
      .join(", "),
  );
  if (explicitCc.length && !headerValue(headers, "cc")) {
    graphHeaders.push({ name: "Cc", value: explicitCc.join(", ") });
  }
  if (internetMessageId && !headerMessageId) {
    graphHeaders.push({ name: "Message-ID", value: internetMessageId });
  }
  if (normalizedInReplyTo && !headerValue(headers, "in-reply-to")) {
    graphHeaders.push({ name: "In-Reply-To", value: normalizedInReplyTo });
  }
  if (references.length && !headerValue(headers, "references")) {
    graphHeaders.push({
      name: "References",
      value: references.map((r) => `<${r}>`).join(" "),
    });
  }

  const message: GraphMessage = {
    id: externalId,
    internetMessageId,
    conversationId: null,
    subject: cleanSubject,
    from: {
      emailAddress: { address: parsedFrom.email, name: parsedFrom.name },
    },
    receivedDateTime: receivedAt ? receivedAt.toISOString() : null,
    body: textBody.trim()
      ? { contentType: "text", content: textBody }
      : { contentType: "html", content: htmlBody },
    internetMessageHeaders: graphHeaders,
  };

  return { ok: true, message };
}

/** Read the shared secret from the header (preferred) or ?secret= query. */
export function extractInboundSecret(req: Request): string | null {
  const header =
    req.headers.get(INBOUND_SECRET_HEADER) ?? req.headers.get("x-inbound-key");
  if (header?.trim()) return header.trim();
  try {
    const query = new URL(req.url).searchParams.get("secret");
    return query?.trim() || null;
  } catch {
    return null;
  }
}

export function inboundSecretMatches(
  provided: string | null | undefined,
  expected: string | null | undefined,
): boolean {
  return safeEqual(provided?.trim(), expected);
}

/** Extract the provider payload from a JSON body; returns null for non-objects. */
export function parseInboundBody(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Database ingestion
// ---------------------------------------------------------------------------

export type InboundOutcome =
  "created" | "reply" | "skipped" | "duplicate" | "failed";

export type InboundTicketRef = { id: string; number: number; subject: string };

export type InboundIngestResult = {
  outcome: InboundOutcome;
  reason: string | null;
  summary: IngestSummary;
  externalId: string | null;
  internetMessageId: string | null;
  ticket: InboundTicketRef | null;
};

function skippedSummary(reason: string): IngestSummary {
  return {
    fetched: 0,
    processed: 0,
    created: 0,
    replies: 0,
    skipped: 1,
    failed: 0,
    reasons: { [reason]: 1 },
  };
}

function classifyOutcome(
  summary: IngestSummary,
  ledgerError?: string | null,
): {
  outcome: InboundOutcome;
  reason: string | null;
} {
  if (summary.failed > 0)
    return {
      outcome: "failed",
      reason: ledgerError ?? "Inbound email could not be processed",
    };
  if (summary.created > 0) return { outcome: "created", reason: null };
  if (summary.replies > 0) return { outcome: "reply", reason: null };
  if ((summary.reasons.duplicate ?? 0) > 0)
    return { outcome: "duplicate", reason: "duplicate" };
  const reason =
    Object.entries(summary.reasons ?? {}).find(([, n]) => (n ?? 0) > 0)?.[0] ??
    null;
  return { outcome: "skipped", reason };
}

/**
 * Normalise and ingest one inbound email payload for a stored connection.
 * Used by the public webhook and by the in-app "Send test email" action.
 */
export async function ingestInboundEmail(
  connectionId: string,
  payload: unknown,
  deps: IngestDeps = dbIngestDeps,
): Promise<InboundIngestResult> {
  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.id, connectionId))
    .limit(1);
  if (!connection || connection.type !== EMAIL_INBOUND_TYPE) {
    throw new ServiceError(404, "Inbound email channel not found");
  }
  if (connection.status === "disabled") {
    throw new ServiceError(410, "Channel connection is disabled");
  }

  const normalized = normalizeInboundEmailPayload(payload, {
    connectionId: connection.id,
  });
  if (!normalized.ok) {
    throw new ServiceError(
      400,
      normalized.reason === "no_sender"
        ? "Email payload must include a valid sender address"
        : "Email payload must be a JSON object",
    );
  }
  const message = normalized.message;
  const externalId = message.id ?? null;

  const ingestConnection: IngestConnection = {
    id: connection.id,
    tenantId: connection.tenantId,
    address: connection.address,
    config: (connection.config ?? {}) as Record<string, unknown>,
    secret: connection.secret,
  };

  const summary = await ingestMessages(ingestConnection, [message], deps, [
    connection.address,
  ]);

  let ledger:
    | { ticketId: string | null; status: string; error: string | null }
    | undefined;
  if (externalId) {
    const [row] = await db
      .select({
        ticketId: channelMessages.ticketId,
        status: channelMessages.status,
        error: channelMessages.error,
      })
      .from(channelMessages)
      .where(
        and(
          eq(channelMessages.tenantId, connection.tenantId),
          eq(channelMessages.connectionId, connection.id),
          eq(channelMessages.externalId, externalId),
        ),
      )
      .orderBy(desc(channelMessages.createdAt))
      .limit(1);
    ledger = row;
  }

  const { outcome, reason } = classifyOutcome(summary, ledger?.error ?? null);

  let ticket: InboundTicketRef | null = null;
  if (ledger?.ticketId) {
    const [row] = await db
      .select({
        id: tickets.id,
        number: tickets.number,
        subject: tickets.subject,
      })
      .from(tickets)
      .where(
        and(
          eq(tickets.id, ledger.ticketId),
          eq(tickets.tenantId, connection.tenantId),
        ),
      )
      .limit(1);
    ticket = row ?? null;
  }

  // Persist activity for the channel card while leaving hard failure visible.
  const now = new Date();
  const failure =
    outcome === "failed"
      ? (ledger?.error ?? "Inbound email could not be processed")
      : null;
  await db
    .update(channelConnections)
    .set({
      lastSyncAt: now,
      lastError: failure,
      status: outcome === "failed" ? "error" : "active",
      updatedAt: now,
    })
    .where(eq(channelConnections.id, connection.id));

  if (ticket && (outcome === "created" || outcome === "reply")) {
    await writeAudit({
      tenantId: connection.tenantId,
      actorName: "inbound-email",
      action: "channel.inbound_email.processed",
      entityType: "ticket",
      entityId: ticket.id,
      details: {
        connectionId: connection.id,
        address: connection.address,
        outcome,
        externalId,
        internetMessageId: message.internetMessageId ?? null,
        subject: ticket.subject,
      },
    });
  }

  return {
    outcome,
    reason,
    summary,
    externalId,
    internetMessageId: message.internetMessageId ?? null,
    ticket,
  };
}

/**
 * Public webhook entry point: authenticate the per-connection secret, check
 * the kill switch and channel status, then ingest. All failures throw a
 * ServiceError with an HTTP status the route maps directly.
 */
export async function receiveInboundEmail(
  connectionId: string,
  providedSecret: string | null,
  payload: unknown,
): Promise<InboundIngestResult> {
  if (!UUID_RE.test(connectionId)) {
    throw new ServiceError(404, "Inbound email channel not found");
  }
  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.id, connectionId))
    .limit(1);
  if (!connection || connection.type !== EMAIL_INBOUND_TYPE) {
    throw new ServiceError(404, "Inbound email channel not found");
  }

  let expected: string;
  try {
    if (!connection.secret) throw new Error("missing secret");
    expected = decryptSecret(connection.secret);
  } catch {
    throw new ServiceError(500, "Inbound email channel is not configured");
  }
  if (!inboundSecretMatches(providedSecret, expected)) {
    throw new ServiceError(401, "Invalid inbound secret");
  }
  if (connection.status === "disabled") {
    throw new ServiceError(410, "Channel connection is disabled");
  }

  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, connection.tenantId))
    .limit(1);
  if (!tenant || !isFeatureEnabled("emailInbound", tenant.settings)) {
    throw new ServiceError(403, "emailInbound flag is off");
  }

  return ingestInboundEmail(connection.id, payload);
}
