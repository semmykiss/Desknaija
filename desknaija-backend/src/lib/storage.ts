/**
 * Private object storage abstraction for ticket attachments and WhatsApp media.
 *
 * Local development defaults to the existing disk layout under ATTACHMENT_DIR.
 * Production can select any S3-compatible provider (AWS S3, MinIO, Cloudflare
 * R2, Backblaze B2, ...) by setting:
 *
 *   ATTACHMENT_STORAGE_DRIVER=s3
 *   STORAGE_S3_BUCKET=...
 *   STORAGE_S3_REGION=...            (default us-east-1)
 *   STORAGE_S3_ENDPOINT=...          (e.g. http://127.0.0.1:9000 for MinIO)
 *   STORAGE_S3_ACCESS_KEY_ID=...
 *   STORAGE_S3_SECRET_ACCESS_KEY=...
 *   STORAGE_S3_FORCE_PATH_STYLE=true (default true)
 *
 * Only AWS Signature Version 4 is implemented (plain fetch + node:crypto), so
 * no provider SDK is required and credentials never appear in URLs or logs.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

type Env = Record<string, string | undefined>;

export type StorageDriver = "local" | "s3";

export function storageDriverFromEnv(env: Env = process.env): StorageDriver {
  const raw = (env.ATTACHMENT_STORAGE_DRIVER ?? "").trim().toLowerCase();
  if (raw === "s3") return "s3";
  if (raw === "local" || raw === "") return "local";
  throw new Error("ATTACHMENT_STORAGE_DRIVER must be 'local' or 's3'");
}

export type S3Config = {
  bucket: string;
  region: string;
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string | null;
  forcePathStyle: boolean;
};

export function s3ConfigFromEnv(env: Env = process.env): S3Config | null {
  const bucket = env.STORAGE_S3_BUCKET?.trim();
  const accessKeyId = env.STORAGE_S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.STORAGE_S3_SECRET_ACCESS_KEY?.trim();
  if (!bucket || !accessKeyId || !secretAccessKey) return null;
  const region = env.STORAGE_S3_REGION?.trim() || "us-east-1";
  const rawEndpoint = env.STORAGE_S3_ENDPOINT?.trim();
  const endpoint = (rawEndpoint || `https://s3.${region}.amazonaws.com`).replace(
    /\/+$/,
    "",
  );
  const forcePathRaw = env.STORAGE_S3_FORCE_PATH_STYLE?.trim().toLowerCase();
  const forcePathStyle = forcePathRaw !== "false";
  return {
    bucket,
    region,
    endpoint,
    accessKeyId,
    secretAccessKey,
    sessionToken: env.STORAGE_S3_SESSION_TOKEN?.trim() || null,
    forcePathStyle,
  };
}

function sha256Hex(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function hmac(key: string | Buffer, value: string): Buffer {
  return createHmac("sha256", key).update(value, "utf8").digest();
}

/** RFC 3986 URI-encode one path segment (slashes are encoded). */
export function encodeS3PathSegment(segment: string): string {
  return encodeURIComponent(segment).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** Encode an object key for a URL path, preserving `/` separators. */
export function encodeS3Key(key: string): string {
  return key
    .split("/")
    .map(encodeS3PathSegment)
    .join("/");
}

/** Build the S3 object URL (path-style by default, virtual-hosted optional). */
export function s3ObjectUrl(config: S3Config, key: string): URL {
  const base = new URL(config.endpoint);
  const encodedKey = encodeS3Key(key);
  if (config.forcePathStyle) {
    const prefix = base.pathname.replace(/\/+$/, "");
    return new URL(
      `${base.protocol}//${base.host}${prefix}/${encodeS3PathSegment(config.bucket)}/${encodedKey}`,
    );
  }
  return new URL(
    `${base.protocol}//${encodeS3PathSegment(config.bucket)}.${base.host}/${encodedKey}`,
  );
}

/** AWS Signature Version 4 headers for an S3 request. Pure/testable. */
export function signS3Request(params: {
  method: "GET" | "PUT" | "DELETE" | "HEAD";
  url: URL;
  config: S3Config;
  payload: Buffer | string;
  now?: Date;
  contentType?: string | null;
}): Record<string, string> {
  const { method, url, config, payload } = params;
  const now = params.now ?? new Date();
  const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(payload);
  const headers: Record<string, string> = {
    host: url.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  if (config.sessionToken) {
    headers["x-amz-security-token"] = config.sessionToken;
  }
  if (params.contentType) headers["content-type"] = params.contentType;

  const sortedKeys = Object.keys(headers).sort();
  const canonicalHeaders = sortedKeys
    .map((name) => `${name}:${headers[name].trim()}\n`)
    .join("");
  const signedHeaders = sortedKeys.join(";");
  const canonicalRequest = [
    method,
    url.pathname || "/",
    url.searchParams.toString(),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");
  const scope = `${dateStamp}/${config.region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    sha256Hex(canonicalRequest),
  ].join("\n");
  const signingKey = hmac(
    hmac(hmac(hmac(`AWS4${config.secretAccessKey}`, dateStamp), config.region), "s3"),
    "aws4_request",
  );
  const signature = createHmac("sha256", signingKey)
    .update(stringToSign, "utf8")
    .digest("hex");
  const result: Record<string, string> = {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (params.contentType) result["content-type"] = params.contentType;
  return result;
}

export type StorageFetch = typeof fetch;
type EnvOpts = { env?: Env; fetchImpl?: StorageFetch };

function requireS3Config(env: Env): S3Config {
  const config = s3ConfigFromEnv(env);
  if (!config) {
    throw new Error(
      "S3-compatible storage is selected but STORAGE_S3_BUCKET, STORAGE_S3_ACCESS_KEY_ID and STORAGE_S3_SECRET_ACCESS_KEY are not configured",
    );
  }
  return config;
}

export async function s3PutObject(
  config: S3Config,
  key: string,
  data: Buffer,
  opts: { fetchImpl?: StorageFetch; contentType?: string | null } = {},
): Promise<void> {
  const url = s3ObjectUrl(config, key);
  const headers = signS3Request({
    method: "PUT",
    url,
    config,
    payload: data,
    contentType: opts.contentType ?? "application/octet-stream",
  });
  const res = await (opts.fetchImpl ?? fetch)(url.toString(), {
    method: "PUT",
    headers,
    body: new Uint8Array(data),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`S3 PUT failed with ${res.status}: ${text.slice(0, 200)}`);
  }
}

export async function s3GetObject(
  config: S3Config,
  key: string,
  opts: { fetchImpl?: StorageFetch } = {},
): Promise<Buffer | null> {
  const url = s3ObjectUrl(config, key);
  const headers = signS3Request({
    method: "GET",
    url,
    config,
    payload: "",
  });
  const res = await (opts.fetchImpl ?? fetch)(url.toString(), {
    method: "GET",
    headers,
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`S3 GET failed with ${res.status}: ${text.slice(0, 200)}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

export async function s3DeleteObject(
  config: S3Config,
  key: string,
  opts: { fetchImpl?: StorageFetch } = {},
): Promise<void> {
  const url = s3ObjectUrl(config, key);
  const headers = signS3Request({
    method: "DELETE",
    url,
    config,
    payload: "",
  });
  const res = await (opts.fetchImpl ?? fetch)(url.toString(), {
    method: "DELETE",
    headers,
  });
  // S3 DELETE is idempotent; 404 is treated as already gone.
  if (!res.ok && res.status !== 404) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `S3 DELETE failed with ${res.status}: ${text.slice(0, 200)}`,
    );
  }
}

/** Driver-level put used by the attachment pipeline. */
export async function putStorageObject(
  key: string,
  data: Buffer,
  opts: EnvOpts & { contentType?: string | null } = {},
): Promise<void> {
  const env = opts.env ?? process.env;
  if (storageDriverFromEnv(env) === "local") {
    // Local disk is handled by attachments.ts to preserve ATTACHMENT_DIR.
    throw new Error("Local storage writes are handled by attachments.ts");
  }
  await s3PutObject(requireS3Config(env), key, data, {
    fetchImpl: opts.fetchImpl,
    contentType: opts.contentType,
  });
}

export async function getStorageObject(
  key: string,
  opts: EnvOpts = {},
): Promise<Buffer | null> {
  const env = opts.env ?? process.env;
  if (storageDriverFromEnv(env) === "local") return null;
  return s3GetObject(requireS3Config(env), key, {
    fetchImpl: opts.fetchImpl,
  });
}

export async function deleteStorageObject(
  key: string,
  opts: EnvOpts = {},
): Promise<void> {
  const env = opts.env ?? process.env;
  if (storageDriverFromEnv(env) === "local") return;
  await s3DeleteObject(requireS3Config(env), key, {
    fetchImpl: opts.fetchImpl,
  });
}

/** Constant-time comparison helper re-exported for storage tests. */
export function safeBufferEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}
