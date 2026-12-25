/**
 * Server-side recording media fetch/proxy helpers.
 *
 * Recording media is never exposed via provider URLs or credentials in the
 * browser. Routes call these helpers with the tenant's configured Twilio
 * credentials or SIP bridge token and stream the response back.
 */
import type { TwilioConfig } from "./twilio";
import { twilioApiBase } from "./twilio";

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type RecordingMedia = {
  body: ReadableStream<Uint8Array> | null;
  contentType: string;
  contentLength: string | null;
  provider: "twilio" | "sip_bridge";
};

export class RecordingMediaError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "RecordingMediaError";
    this.status = status;
  }
}

async function toMedia(
  res: Response,
  provider: RecordingMedia["provider"],
): Promise<RecordingMedia> {
  const contentType = res.headers.get("content-type") ?? "audio/mpeg";
  const contentLength = res.headers.get("content-length");
  return {
    body: res.body,
    contentType: contentType.startsWith("audio/")
      ? contentType
      : "audio/mpeg",
    contentLength,
    provider,
  };
}

/** Stream a Twilio recording (mp3 by default) using server-side Basic auth. */
export async function fetchTwilioRecordingMedia(
  config: TwilioConfig,
  recordingSid: string,
  options: { format?: "mp3" | "wav"; fetchImpl?: FetchLike } = {},
): Promise<RecordingMedia> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const format = options.format ?? "mp3";
  const auth = Buffer.from(`${config.accountSid}:${config.authToken}`).toString(
    "base64",
  );
  const url = `${twilioApiBase()}/2010-04-01/Accounts/${encodeURIComponent(config.accountSid)}/Recordings/${encodeURIComponent(recordingSid)}.${format}`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: "GET",
      headers: { authorization: `Basic ${auth}` },
      redirect: "follow",
    });
  } catch (e) {
    throw new RecordingMediaError(
      `Twilio recording fetch failed: ${e instanceof Error ? e.message : "network error"}`,
      502,
    );
  }
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 200);
    throw new RecordingMediaError(
      `Twilio recording returned ${res.status}${detail ? `: ${detail}` : ""}`,
      res.status === 404 ? 404 : 502,
    );
  }
  return toMedia(res, "twilio");
}

/**
 * Stream a recording stored behind the SIP bridge.
 * Contract: GET {gatewayUrl}/recordings/{recordingSid}?callId=...
 * Authorization: Bearer <gatewaySecret> (same token as other bridge calls).
 */
export async function fetchBridgeRecordingMedia(
  input: {
    gatewayUrl: string;
    gatewaySecret: string;
    recordingSid: string;
    callId?: string | null;
  },
  fetchImpl: FetchLike = fetch,
): Promise<RecordingMedia> {
  const query = input.callId
    ? `?callId=${encodeURIComponent(input.callId)}`
    : "";
  const url = `${input.gatewayUrl.replace(/\/+$/, "")}/recordings/${encodeURIComponent(input.recordingSid)}${query}`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: "GET",
      headers: { authorization: `Bearer ${input.gatewaySecret}` },
    });
  } catch (e) {
    throw new RecordingMediaError(
      `SIP bridge recording fetch failed: ${e instanceof Error ? e.message : "network error"}`,
      502,
    );
  }
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 200);
    throw new RecordingMediaError(
      `SIP bridge recording returned ${res.status}${detail ? `: ${detail}` : ""}`,
      res.status === 404 ? 404 : 502,
    );
  }
  return toMedia(res, "sip_bridge");
}

/** Headers for proxied audio responses (never cache shared/provider media). */
export function recordingResponseHeaders(
  media: RecordingMedia,
  filename: string,
): Record<string, string> {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "_");
  return {
    "content-type": media.contentType,
    ...(media.contentLength ? { "content-length": media.contentLength } : {}),
    "content-disposition": `inline; filename="${safeName}"`,
    "cache-control": "private, no-store",
    "accept-ranges": "none",
  };
}

/** Read a recording fully into memory (size-capped) for transcription. */
export async function readMediaBytes(
  media: RecordingMedia,
  maxBytes = 25 * 1024 * 1024,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  if (!media.body) throw new RecordingMediaError("Recording media is empty", 502);
  const reader = media.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new RecordingMediaError("Recording is too large to process", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock?.();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes, contentType: media.contentType };
}
