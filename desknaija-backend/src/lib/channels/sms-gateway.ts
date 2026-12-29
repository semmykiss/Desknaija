/**
 * Generic HTTP SMS gateway adapter.
 *
 * Works with most transactional SMS providers (Termii, Africa's Talking,
 * Twilio-style HTTP endpoints, local aggregators, self-hosted gateways):
 * the tenant configures the endpoint URL, optional auth header/scheme and
 * the JSON field names for sender, recipient and message. Credentials are
 * stored encrypted in the connection `secret`; env fallbacks
 * (`SMS_GATEWAY_*`) keep single-tenant deployments configurable without a
 * stored connection.
 */
export type SmsGatewayConfig = {
  endpoint: string;
  apiKey: string | null;
  authHeader: string;
  /** e.g. "Bearer"; blank means the raw key is sent as the header value. */
  authScheme: string;
  sender: string;
  senderField: string;
  toField: string;
  messageField: string;
};

export const SMS_GATEWAY_DEFAULTS = {
  authHeader: "Authorization",
  authScheme: "Bearer",
  senderField: "sender",
  toField: "to",
  messageField: "message",
} as const;

const HEADER_NAME_RE = /^[A-Za-z0-9-]+$/;
const FIELD_NAME_RE = /^[A-Za-z0-9_.-]+$/;

function cleanString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function isValidSmsEndpoint(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const url = new URL(trimmed);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function pickHeaderName(value: unknown): string {
  const raw = cleanString(value);
  return raw && HEADER_NAME_RE.test(raw) ? raw : SMS_GATEWAY_DEFAULTS.authHeader;
}

function pickFieldName(value: unknown, fallback: string): string {
  const raw = cleanString(value);
  return raw && FIELD_NAME_RE.test(raw) ? raw : fallback;
}

export function smsGatewayConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): SmsGatewayConfig | null {
  const endpoint = cleanString(env.SMS_GATEWAY_URL);
  if (!endpoint || !isValidSmsEndpoint(endpoint)) return null;
  const apiKey = cleanString(env.SMS_GATEWAY_API_KEY);
  const authScheme =
    env.SMS_GATEWAY_AUTH_SCHEME !== undefined
      ? env.SMS_GATEWAY_AUTH_SCHEME.trim()
      : SMS_GATEWAY_DEFAULTS.authScheme;
  return {
    endpoint,
    apiKey,
    authHeader: pickHeaderName(env.SMS_GATEWAY_AUTH_HEADER),
    authScheme,
    sender: cleanString(env.SMS_GATEWAY_SENDER) ?? "",
    senderField: pickFieldName(
      env.SMS_GATEWAY_SENDER_FIELD,
      SMS_GATEWAY_DEFAULTS.senderField,
    ),
    toField: pickFieldName(env.SMS_GATEWAY_TO_FIELD, SMS_GATEWAY_DEFAULTS.toField),
    messageField: pickFieldName(
      env.SMS_GATEWAY_MESSAGE_FIELD,
      SMS_GATEWAY_DEFAULTS.messageField,
    ),
  };
}

/** Resolve a generic SMS gateway config from a stored connection. */
export function resolveSmsGatewayConfig(
  connection: {
    address: string;
    config: Record<string, unknown>;
    secret?: string | null;
  },
  env: Record<string, string | undefined> = process.env,
): SmsGatewayConfig | null {
  const envConfig = smsGatewayConfigFromEnv(env);
  const config = connection.config ?? {};
  const endpoint =
    cleanString(config.endpoint) ?? envConfig?.endpoint ?? null;
  if (!endpoint || !isValidSmsEndpoint(endpoint)) return null;

  const apiKey = connection.secret?.trim() || envConfig?.apiKey || null;
  const authHeader =
    config.authHeader !== undefined
      ? pickHeaderName(config.authHeader)
      : (envConfig?.authHeader ?? SMS_GATEWAY_DEFAULTS.authHeader);
  const authScheme =
    config.authScheme !== undefined
      ? String(config.authScheme ?? "").trim()
      : (envConfig?.authScheme ?? SMS_GATEWAY_DEFAULTS.authScheme);

  return {
    endpoint,
    apiKey,
    authHeader,
    authScheme,
    sender:
      connection.address?.trim() ||
      cleanString(config.sender) ||
      envConfig?.sender ||
      "",
    senderField:
      config.senderField !== undefined
        ? pickFieldName(config.senderField, SMS_GATEWAY_DEFAULTS.senderField)
        : (envConfig?.senderField ?? SMS_GATEWAY_DEFAULTS.senderField),
    toField:
      config.toField !== undefined
        ? pickFieldName(config.toField, SMS_GATEWAY_DEFAULTS.toField)
        : (envConfig?.toField ?? SMS_GATEWAY_DEFAULTS.toField),
    messageField:
      config.messageField !== undefined
        ? pickFieldName(
            config.messageField,
            SMS_GATEWAY_DEFAULTS.messageField,
          )
        : (envConfig?.messageField ?? SMS_GATEWAY_DEFAULTS.messageField),
  };
}

// ---------------------------------------------------------------------------
// API call
// ---------------------------------------------------------------------------

export class SmsGatewayError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type SendSmsGatewayResult = {
  providerMessageId: string | null;
  raw: unknown;
};

function extractProviderId(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const rec = body as Record<string, unknown>;
  const data =
    rec.data && typeof rec.data === "object" && !Array.isArray(rec.data)
      ? (rec.data as Record<string, unknown>)
      : null;
  for (const value of [
    data?.id,
    data?._id,
    data?.messageId,
    data?.message_id,
    data?.message,
    rec.id,
    rec._id,
    rec.messageId,
    rec.message_id,
    rec.smsId,
  ]) {
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value))
      return String(value);
  }
  return null;
}

/** Send one SMS through the configured generic HTTP gateway. */
export async function sendSmsGatewayMessage(
  config: SmsGatewayConfig,
  input: { to: string; message: string },
  fetchImpl: FetchLike = fetch,
): Promise<SendSmsGatewayResult> {
  const to = input.to.trim();
  if (!to) throw new Error("Recipient is required");
  if (!input.message.trim()) throw new Error("Message text is required");

  const payload: Record<string, unknown> = {
    [config.toField]: to,
    [config.messageField]: input.message,
  };
  if (config.sender && config.senderField)
    payload[config.senderField] = config.sender;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (config.apiKey) {
    headers[config.authHeader] = config.authScheme
      ? `${config.authScheme} ${config.apiKey}`
      : config.apiKey;
  }

  const res = await fetchImpl(config.endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new SmsGatewayError(
      `SMS gateway ${res.status}: ${text.slice(0, 200)}`,
      res.status,
    );
  }
  let body: unknown = null;
  if (text.trim()) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return { providerMessageId: extractProviderId(body), raw: body };
}
