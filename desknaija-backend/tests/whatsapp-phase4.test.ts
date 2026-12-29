/**
 * Phase 4 unit tests (no database, no network).
 *
 * Covers the storage abstraction (local/S3 config + SigV4 + S3 transport),
 * media URL allow-list / download caps, inbound media filename/MIME
 * resolution, template parameter validation/rendering, Graph API template
 * list/send calls, media placeholders and webhook orchestration for delivery
 * statuses + inbound media job enqueueing.
 */
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  encodeS3Key,
  encodeS3PathSegment,
  getStorageObject,
  putStorageObject,
  s3ConfigFromEnv,
  s3DeleteObject,
  s3GetObject,
  s3ObjectUrl,
  s3PutObject,
  signS3Request,
  storageDriverFromEnv,
} from "@/lib/storage";
import {
  ALLOWED_MIME_TYPES,
  decideUpload,
} from "@/lib/services/attachments";
import {
  extensionForMime,
  isPermanentMediaError,
  resolveInboundMediaFile,
} from "@/lib/services/whatsapp-media";
import {
  downloadWhatsAppMedia,
  getWhatsAppMediaInfo,
  isAllowedWhatsAppMediaUrl,
  listWhatsAppTemplates,
  normalizeMetaTemplate,
  sendWhatsAppTemplate,
  whatsappMaxMediaBytes,
} from "@/lib/channels/whatsapp";
import {
  isTemplateApproved,
  renderTemplateBody,
  templateBodyComponent,
  templateVariableCount,
  validateTemplateParameters,
} from "@/lib/services/whatsapp-templates";
import {
  parseWhatsAppWebhook,
} from "@/lib/channels/whatsapp-webhook";
import {
  ingestWhatsAppWebhookPayload,
  type WhatsAppIngestDeps,
} from "@/lib/channels/whatsapp-inbound";
import { ServiceError } from "@/lib/services/errors";

const GRAPH_ENV = {
  GRAPH_API_BASE: "http://127.0.0.1:4010",
  WHATSAPP_GRAPH_API_VERSION: "v27.0",
};

function webhookJson(opts: {
  phoneNumberId?: string;
  messages?: unknown[];
  statuses?: unknown[];
}): string {
  const value: Record<string, unknown> = {
    messaging_product: "whatsapp",
    metadata: {
      display_phone_number: "2348000000000",
      phone_number_id: opts.phoneNumberId ?? "phone-1",
    },
    contacts: [],
    messages: opts.messages ?? [],
  };
  if (opts.statuses) value.statuses = opts.statuses;
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "waba-1", changes: [{ field: "messages", value }] }],
  });
}

// ---------------------------------------------------------------------------
// Storage abstraction
// ---------------------------------------------------------------------------

describe("storage driver/config", () => {
  it("defaults to local and accepts local/s3, rejecting anything else", () => {
    expect(storageDriverFromEnv({})).toBe("local");
    expect(storageDriverFromEnv({ ATTACHMENT_STORAGE_DRIVER: "local" })).toBe(
      "local",
    );
    expect(storageDriverFromEnv({ ATTACHMENT_STORAGE_DRIVER: "S3" })).toBe("s3");
    expect(() =>
      storageDriverFromEnv({ ATTACHMENT_STORAGE_DRIVER: "gcs" }),
    ).toThrow(/local.*s3/i);
  });

  it("builds S3 config with AWS defaults and optional path-style override", () => {
    expect(s3ConfigFromEnv({})).toBeNull();
    expect(
      s3ConfigFromEnv({
        STORAGE_S3_BUCKET: "bucket",
        STORAGE_S3_ACCESS_KEY_ID: "key",
      }),
    ).toBeNull();
    const config = s3ConfigFromEnv({
      STORAGE_S3_BUCKET: "desk-bucket",
      STORAGE_S3_ACCESS_KEY_ID: "access",
      STORAGE_S3_SECRET_ACCESS_KEY: "secret",
    })!;
    expect(config).toMatchObject({
      bucket: "desk-bucket",
      region: "us-east-1",
      endpoint: "https://s3.us-east-1.amazonaws.com",
      forcePathStyle: true,
      sessionToken: null,
    });
    const minio = s3ConfigFromEnv({
      STORAGE_S3_BUCKET: "desk",
      STORAGE_S3_ACCESS_KEY_ID: "access",
      STORAGE_S3_SECRET_ACCESS_KEY: "secret",
      STORAGE_S3_REGION: "eu-west-1",
      STORAGE_S3_ENDPOINT: "http://127.0.0.1:9000/",
      STORAGE_S3_FORCE_PATH_STYLE: "false",
      STORAGE_S3_SESSION_TOKEN: "token",
    })!;
    expect(minio).toMatchObject({
      endpoint: "http://127.0.0.1:9000",
      region: "eu-west-1",
      forcePathStyle: false,
      sessionToken: "token",
    });
  });

  it("encodes S3 keys per segment and builds path/virtual-host URLs", () => {
    expect(encodeS3PathSegment("a b!c")).toBe("a%20b%21c");
    expect(encodeS3Key("tenant/a b/file.png")).toBe("tenant/a%20b/file.png");
    const base = {
      bucket: "desk",
      region: "us-east-1",
      endpoint: "https://s3.us-east-1.amazonaws.com",
      accessKeyId: "a",
      secretAccessKey: "b",
      sessionToken: null,
      forcePathStyle: true,
    };
    expect(s3ObjectUrl(base, "t/1/a b.png").toString()).toBe(
      "https://s3.us-east-1.amazonaws.com/desk/t/1/a%20b.png",
    );
    expect(
      s3ObjectUrl(
        { ...base, forcePathStyle: false },
        "t/1/a b.png",
      ).toString(),
    ).toBe("https://desk.s3.us-east-1.amazonaws.com/t/1/a%20b.png");
    expect(
      s3ObjectUrl(
        { ...base, endpoint: "http://127.0.0.1:9000/minio" },
        "k",
      ).toString(),
    ).toBe("http://127.0.0.1:9000/minio/desk/k");
  });

  it("signs S3 requests deterministically with SigV4 headers and no secrets in URLs", () => {
    const config = s3ConfigFromEnv({
      STORAGE_S3_BUCKET: "desk",
      STORAGE_S3_ACCESS_KEY_ID: "AKIAEXAMPLE",
      STORAGE_S3_SECRET_ACCESS_KEY: "super-secret",
      STORAGE_S3_ENDPOINT: "http://127.0.0.1:9000",
      STORAGE_S3_SESSION_TOKEN: "session-token",
    })!;
    const url = s3ObjectUrl(config, "tenant/ticket/file.txt");
    const now = new Date("2026-01-02T03:04:05.000Z");
    const headers = signS3Request({
      method: "PUT",
      url,
      config,
      payload: Buffer.from("hello"),
      now,
      contentType: "text/plain",
    });
    expect(headers["x-amz-date"]).toBe("20260102T030405Z");
    expect(headers["x-amz-security-token"]).toBe("session-token");
    expect(headers.host).toBe("127.0.0.1:9000");
    expect(headers["content-type"]).toBe("text/plain");
    expect(headers["x-amz-content-sha256"]).toBe(
      createHash("sha256").update("hello").digest("hex"),
    );
    expect(headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE\/20260102\/us-east-1\/s3\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$/,
    );
    expect(headers.authorization).toContain("content-type");
    expect(headers.authorization).not.toContain("super-secret");
    expect(url.toString()).not.toContain("super-secret");
    const again = signS3Request({
      method: "PUT",
      url,
      config,
      payload: Buffer.from("hello"),
      now,
      contentType: "text/plain",
    });
    expect(again).toEqual(headers);
    const different = signS3Request({
      method: "GET",
      url,
      config,
      payload: "",
      now,
    });
    expect(different.authorization).not.toBe(headers.authorization);
    expect(different.authorization).not.toContain("content-type");
  });

  it("PUT/GET/DELETE through the S3 driver use signed fetch calls and handle 404", async () => {
    const env = {
      ATTACHMENT_STORAGE_DRIVER: "s3",
      STORAGE_S3_BUCKET: "desk",
      STORAGE_S3_ACCESS_KEY_ID: "access",
      STORAGE_S3_SECRET_ACCESS_KEY: "secret",
      STORAGE_S3_ENDPOINT: "http://127.0.0.1:9000",
    };
    await expect(
      putStorageObject("k", Buffer.from("x"), { env: {} }),
    ).rejects.toThrow(/Local storage/);
    expect(await getStorageObject("k", { env: {} })).toBeNull();

    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fakeFetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      const method = init?.method ?? "GET";
      if (method === "GET") return new Response("stored-bytes", { status: 200 });
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;

    await putStorageObject("tenant/t/file.txt", Buffer.from("hello"), {
      env,
      fetchImpl: fakeFetch,
      contentType: "text/plain",
    });
    expect(calls[0].url).toBe(
      "http://127.0.0.1:9000/desk/tenant/t/file.txt",
    );
    expect(calls[0].init.method).toBe("PUT");
    const putHeaders = calls[0].init.headers as Record<string, string>;
    expect(putHeaders.authorization).toMatch(/^AWS4-HMAC-SHA256 /);
    expect(putHeaders["content-type"]).toBe("text/plain");

    const got = await getStorageObject("tenant/t/file.txt", {
      env,
      fetchImpl: fakeFetch,
    });
    expect(got?.toString("utf8")).toBe("stored-bytes");

    const missingFetch = vi.fn(
      async () => new Response("nope", { status: 404 }),
    ) as unknown as typeof fetch;
    expect(
      await s3GetObject(s3ConfigFromEnv(env)!, "missing", {
        fetchImpl: missingFetch,
      }),
    ).toBeNull();

    await s3DeleteObject(s3ConfigFromEnv(env)!, "tenant/t/file.txt", {
      fetchImpl: fakeFetch,
    });
    await s3PutObject(
      s3ConfigFromEnv(env)!,
      "f",
      Buffer.from("x"),
      { fetchImpl: fakeFetch },
    );
    expect(calls.every((c) => c.url.startsWith("http://127.0.0.1:9000/desk/"))).toBe(
      true,
    );
  });
});

// ---------------------------------------------------------------------------
// Media helpers / Graph media
// ---------------------------------------------------------------------------

describe("inbound media filename + MIME resolution", () => {
  const mediaId = "media-1";

  it("accepts allow-listed MIME types and chooses a matching extension", () => {
    expect(extensionForMime("image/jpeg; charset=binary")).toBe(".jpg");
    expect(extensionForMime("audio/ogg; codecs=opus")).toBe(".ogg");
    expect(extensionForMime("application/x-msdownload")).toBeNull();
    expect(resolveInboundMediaFile({ mediaType: "image", mediaId, mimeType: "image/jpeg" })).toEqual({
      ok: true,
      fileName: "image-media-1.jpg",
      mimeType: "image/jpeg",
      extension: ".jpg",
    });
    expect(
      resolveInboundMediaFile({
        mediaType: "audio",
        mediaId,
        mimeType: "audio/ogg",
        fileName: "voice-note.ogg",
      }),
    ).toMatchObject({ ok: true, fileName: "voice-note.ogg", mimeType: "audio/ogg" });
  });

  it("overrides a mismatched supplied extension using the declared MIME", () => {
    const result = resolveInboundMediaFile({
      mediaType: "audio",
      mediaId,
      mimeType: "audio/ogg",
      fileName: "voice.mp3",
    });
    expect(result).toMatchObject({ ok: true, fileName: "voice.ogg", mimeType: "audio/ogg" });
  });

  it("falls back to the extension when MIME is missing and rejects unsupported/empty names", () => {
    expect(
      resolveInboundMediaFile({
        mediaType: "document",
        mediaId,
        mimeType: null,
        fileName: "../../invoice.pdf",
      }),
    ).toMatchObject({ ok: true, fileName: "invoice.pdf", mimeType: "application/pdf" });
    expect(
      resolveInboundMediaFile({ mediaType: "document", mediaId, mimeType: null, fileName: "x.exe" }),
    ).toEqual({ ok: false, error: "Media type is missing or not supported" });
    expect(
      resolveInboundMediaFile({
        mediaType: "document",
        mediaId,
        mimeType: "application/x-msdownload",
        fileName: "x.exe",
      }),
    ).toEqual({ ok: false, error: "Unsupported media type: application/x-msdownload" });
    expect(ALLOWED_MIME_TYPES[".mp4"]).toContain("video/mp4");
    expect(
      decideUpload({
        fileName: "clip.mp4",
        sizeBytes: 100,
        mimeType: "video/mp4",
        maxBytes: 1000,
      }).ok,
    ).toBe(true);
  });

  it("classifies permanent versus transient errors", () => {
    expect(isPermanentMediaError(new ServiceError(413, "too big"))).toBe(true);
    expect(isPermanentMediaError(new ServiceError(400, "bad"))).toBe(true);
    expect(isPermanentMediaError(new ServiceError(503, "scan down"))).toBe(false);
    expect(isPermanentMediaError(new Error("network"))).toBe(false);
    expect((resolveInboundMediaFile({ mediaType: "image", mediaId, mimeType: "image/png" }) as { ok: true }).ok).toBe(true);
  });
});

describe("WhatsApp media guard rails", () => {
  it("derives the media size cap from WHATSAPP_MEDIA_MAX_MB", () => {
    expect(whatsappMaxMediaBytes({})).toBe(16 * 1024 * 1024);
    expect(whatsappMaxMediaBytes({ WHATSAPP_MEDIA_MAX_MB: "5" })).toBe(
      5 * 1024 * 1024,
    );
    expect(whatsappMaxMediaBytes({ WHATSAPP_MEDIA_MAX_MB: "0" })).toBe(
      16 * 1024 * 1024,
    );
    expect(whatsappMaxMediaBytes({ WHATSAPP_MEDIA_MAX_MB: "abc" })).toBe(
      16 * 1024 * 1024,
    );
  });

  it("allows only Meta hosts, the configured Graph base, or explicit hosts", () => {
    expect(
      isAllowedWhatsAppMediaUrl("https://lookaside.fbsbx.com/x", GRAPH_ENV),
    ).toBe(true);
    expect(
      isAllowedWhatsAppMediaUrl("https://scontent.whatsapp.net/x", GRAPH_ENV),
    ).toBe(true);
    expect(
      isAllowedWhatsAppMediaUrl("https://mmg.whatsapp.net/x", GRAPH_ENV),
    ).toBe(true);
    expect(isAllowedWhatsAppMediaUrl("http://127.0.0.1:4010/x", GRAPH_ENV)).toBe(
      true,
    );
    expect(
      isAllowedWhatsAppMediaUrl("https://evil.example/x", GRAPH_ENV),
    ).toBe(false);
    expect(
      isAllowedWhatsAppMediaUrl("https://user:pass@facebook.com/x", GRAPH_ENV),
    ).toBe(false);
    expect(isAllowedWhatsAppMediaUrl("not a url", GRAPH_ENV)).toBe(false);
    expect(
      isAllowedWhatsAppMediaUrl("https://cdn.partner.test/x", {
        ...GRAPH_ENV,
        WHATSAPP_MEDIA_ALLOWED_HOSTS: "partner.test",
      }),
    ).toBe(true);
    expect(
      isAllowedWhatsAppMediaUrl("https://facebook.com.evil.test/x", GRAPH_ENV),
    ).toBe(false);
  });

  it("downloads media with bearer auth, manual redirects and a hard byte cap", async () => {
    const seen: Array<{ url: string; auth?: string }> = [];
    const fakeFetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seen.push({ url: String(url), auth: headers.Authorization });
      if (String(url).endsWith("/start")) {
        return new Response(null, {
          status: 302,
          headers: { location: "/final" },
        });
      }
      return new Response(Buffer.from("hello-media"), {
        status: 200,
        headers: { "content-type": "image/png", "content-length": "11" },
      });
    }) as unknown as typeof fetch;

    const result = await downloadWhatsAppMedia(
      { accessToken: "token-123", phoneNumberId: "phone-1" },
      "http://127.0.0.1:4010/start",
      { env: GRAPH_ENV, fetchImpl: fakeFetch, maxBytes: 100 },
    );
    expect(result.data.toString("utf8")).toBe("hello-media");
    expect(result.contentType).toBe("image/png");
    expect(result.sha256).toBe(
      createHash("sha256").update("hello-media").digest("hex"),
    );
    expect(seen).toEqual([
      { url: "http://127.0.0.1:4010/start", auth: "Bearer token-123" },
      { url: "http://127.0.0.1:4010/final", auth: "Bearer token-123" },
    ]);

    await expect(
      downloadWhatsAppMedia(
        { accessToken: "t", phoneNumberId: "p" },
        "https://evil.example/file",
        { env: GRAPH_ENV, fetchImpl: fakeFetch },
      ),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      downloadWhatsAppMedia(
        { accessToken: "t", phoneNumberId: "p" },
        "http://127.0.0.1:4010/start",
        { env: GRAPH_ENV, fetchImpl: fakeFetch, maxBytes: 5 },
      ),
    ).rejects.toMatchObject({ status: 413 });
  });

  it("fetches media metadata from the versioned Graph URL with bearer auth", async () => {
    const fakeFetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
      expect(String(url)).toBe("http://127.0.0.1:4010/v27.0/media-9");
      expect((init?.headers as Record<string, string>).Authorization).toBe(
        "Bearer token-9",
      );
      return new Response(
        JSON.stringify({
          id: "media-9",
          url: "https://lookaside.fbsbx.com/file",
          mime_type: "image/jpeg",
          sha256: "abc",
          file_size: "1234",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;
    const info = await getWhatsAppMediaInfo(
      { accessToken: "token-9", phoneNumberId: "phone-1" },
      "media-9",
      { env: GRAPH_ENV, fetchImpl: fakeFetch },
    );
    expect(info).toEqual({
      id: "media-9",
      url: "https://lookaside.fbsbx.com/file",
      mimeType: "image/jpeg",
      sha256: "abc",
      fileSize: 1234,
    });
  });
});

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

const BODY_COMPONENTS = [
  {
    type: "BODY",
    text: "Hi {{1}}, order {{2}} is ready.",
    example: { body_text: [["Ada", "DN-1"]] },
  },
];

describe("template helpers", () => {
  it("extracts body/example and counts highest variable", () => {
    expect(templateBodyComponent(BODY_COMPONENTS)).toEqual({
      text: "Hi {{1}}, order {{2}} is ready.",
      example: "Ada",
    });
    expect(templateBodyComponent([])).toBeNull();
    expect(templateVariableCount(BODY_COMPONENTS)).toBe(2);
    expect(
      templateVariableCount([{ type: "BODY", text: "No variables here" }]),
    ).toBe(0);
  });

  it("validates parameter counts and normalises strings", () => {
    expect(validateTemplateParameters(BODY_COMPONENTS, [" Ada ", "DN-1"])).toEqual([
      "Ada",
      "DN-1",
    ]);
    expect(() => validateTemplateParameters(BODY_COMPONENTS, ["Ada"])).toThrow(
      /needs 2 parameters/,
    );
    expect(() =>
      validateTemplateParameters(
        [{ type: "BODY", text: "Hello" }],
        ["extra"],
      ),
    ).toThrow(/does not take any parameters/);
    expect(() =>
      validateTemplateParameters(BODY_COMPONENTS, ["Ada", "   "]),
    ).toThrow(/Parameter 2 is required/);
    expect(() =>
      validateTemplateParameters(BODY_COMPONENTS, ["Ada", "x".repeat(1025)]),
    ).toThrow(/Parameter 2 is too long/);
    expect(() =>
      validateTemplateParameters(BODY_COMPONENTS, [1, "x"]),
    ).toThrow(/must be text/);
    expect(() => validateTemplateParameters(BODY_COMPONENTS, undefined)).toThrow(
      /needs 2 parameters/,
    );
  });

  it("renders template bodies and checks approval status", () => {
    expect(renderTemplateBody(BODY_COMPONENTS, ["Ada", "DN-1"])).toBe(
      "Hi Ada, order DN-1 is ready.",
    );
    expect(isTemplateApproved({ status: "APPROVED" })).toBe(true);
    expect(isTemplateApproved({ status: "approved" })).toBe(true);
    expect(isTemplateApproved({ status: "REJECTED" })).toBe(false);
    expect(isTemplateApproved({ status: null })).toBe(false);
  });
});

describe("Graph template client", () => {
  it("normalises Meta template records and filters invalid entries", () => {
    expect(
      normalizeMetaTemplate({
        id: "tpl-1",
        name: " order_update ",
        language: "en_US",
        category: "UTILITY",
        status: "APPROVED",
        parameter_format: "POSITIONAL",
        components: [{ type: "BODY", text: "Hi {{1}}" }, null],
        rejected_reason: null,
        quality_score: { score: "GREEN" },
      }),
    ).toEqual({
      id: "tpl-1",
      name: "order_update",
      language: "en_US",
      category: "UTILITY",
      status: "approved",
      parameterFormat: "POSITIONAL",
      components: [{ type: "BODY", text: "Hi {{1}}" }],
      rejectedReason: null,
      qualityScore: { score: "GREEN" },
    });
    expect(normalizeMetaTemplate({ name: "missing-lang" })).toBeNull();
    expect(
      normalizeMetaTemplate({ name: "pending", language: "en" }),
    ).toMatchObject({ status: "pending", components: [] });
  });

  it("lists templates with bearer auth and follows pagination cursors", async () => {
    const urls: string[] = [];
    const fakeFetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
      urls.push(String(url));
      expect((init?.headers as Record<string, string>).Authorization).toBe(
        "Bearer token-1",
      );
      const parsed = new URL(String(url));
      if (parsed.searchParams.get("after") === "cursor-1") {
        return new Response(
          JSON.stringify({
            data: [
              { id: "t2", name: "second", language: "en", status: "APPROVED" },
            ],
            paging: {},
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          data: [
            { id: "t1", name: "first", language: "en_US", status: "APPROVED" },
            { name: "missing-language" },
          ],
          paging: { next: "next-url", cursors: { after: "cursor-1" } },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const templates = await listWhatsAppTemplates(
      { accessToken: "token-1", businessAccountId: "waba-1" },
      { env: GRAPH_ENV, fetchImpl: fakeFetch },
    );
    expect(templates.map((t) => t.name)).toEqual(["first", "second"]);
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain("/v27.0/waba-1/message_templates?");
    expect(urls[0]).toContain("limit=100");
    expect(urls[0]).toContain("fields=");
    expect(urls[0]).not.toContain("access_token=");
    expect(urls[1]).toContain("after=cursor-1");
  });

  it("sends approved templates as body-text parameter components only", async () => {
    const calls: Array<{ url: string; body: any; auth: string }> = [];
    const fakeFetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({
        url: String(url),
        body: JSON.parse(String(init?.body ?? "{}")),
        auth: headers.Authorization,
      });
      return new Response(
        JSON.stringify({
          messaging_product: "whatsapp",
          messages: [{ id: "wamid.tpl.1" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const prevBase = process.env.GRAPH_API_BASE;
    const prevVersion = process.env.WHATSAPP_GRAPH_API_VERSION;
    process.env.GRAPH_API_BASE = "http://127.0.0.1:4010";
    process.env.WHATSAPP_GRAPH_API_VERSION = "v27.0";
    let withParams: Awaited<ReturnType<typeof sendWhatsAppTemplate>>;
    try {
      withParams = await sendWhatsAppTemplate(
        { accessToken: "token-1", phoneNumberId: "phone-1" },
        {
          to: "2348012345678",
          name: "order_update",
          language: "en_US",
          parameters: ["Ada", "DN-1"],
        },
        fakeFetch,
      );
    expect(withParams).toEqual({ messageId: "wamid.tpl.1" });
    expect(calls[0].url).toBe("http://127.0.0.1:4010/v27.0/phone-1/messages");
    expect(calls[0].auth).toBe("Bearer token-1");
    expect(calls[0].body).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "2348012345678",
      type: "template",
      template: {
        name: "order_update",
        language: { code: "en_US" },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", text: "Ada" },
              { type: "text", text: "DN-1" },
            ],
          },
        ],
      },
    });

      await sendWhatsAppTemplate(
        { accessToken: "token-1", phoneNumberId: "phone-1" },
        { to: "2348012345678", name: "hello_world", language: "en_US" },
        fakeFetch,
      );
    } finally {
      if (prevBase === undefined) delete process.env.GRAPH_API_BASE;
      else process.env.GRAPH_API_BASE = prevBase;
      if (prevVersion === undefined)
        delete process.env.WHATSAPP_GRAPH_API_VERSION;
      else process.env.WHATSAPP_GRAPH_API_VERSION = prevVersion;
    }
    expect(calls[1].body.template).toEqual({
      name: "hello_world",
      language: { code: "en_US" },
    });
  });
});

// ---------------------------------------------------------------------------
// Webhook placeholders + ingest orchestration
// ---------------------------------------------------------------------------

describe("media placeholders and metadata", () => {
  it("renders safe placeholders and extracts media metadata", () => {
    const parsed = parseWhatsAppWebhook(
      webhookJson({
        messages: [
          {
            from: "2348011111111",
            id: "m-img",
            timestamp: "1767225600",
            type: "image",
            image: {
              id: "media-img",
              mime_type: "image/jpeg",
              caption: "Receipt",
            },
          },
          {
            from: "2348011111111",
            id: "m-doc",
            timestamp: "1767225601",
            type: "document",
            document: {
              id: "media-doc",
              mime_type: "application/pdf",
              filename: "invoice.pdf",
            },
          },
          {
            from: "2348011111111",
            id: "m-audio",
            timestamp: "1767225602",
            type: "audio",
            audio: { id: "media-audio", mime_type: "audio/ogg" },
          },
          {
            from: "2348011111111",
            id: "m-sticker",
            timestamp: "1767225603",
            type: "sticker",
            sticker: { id: "media-sticker", mime_type: "image/webp" },
          },
          {
            from: "2348011111111",
            id: "m-unknown",
            timestamp: "1767225604",
            type: "some_new_type",
            some_new_type: {},
          },
        ],
      }),
    );
    const msgs = parsed.changes[0].messages;
    expect(msgs.map((m) => m.body)).toEqual([
      "[Image: image/jpeg] Receipt",
      "[Document: application/pdf - invoice.pdf]",
      "[Audio: audio/ogg]",
      "[Sticker]",
      "[Unsupported WhatsApp some_new_type message]",
    ]);
    expect(msgs[0].media).toMatchObject({
      id: "media-img",
      mimeType: "image/jpeg",
      caption: "Receipt",
    });
    expect(msgs[1].media).toMatchObject({
      id: "media-doc",
      mimeType: "application/pdf",
      fileName: "invoice.pdf",
    });
    expect(msgs[2].media).toMatchObject({ id: "media-audio" });
    expect(msgs[4].media).toBeUndefined();
  });
});

function ingestDeps(overrides: Partial<WhatsAppIngestDeps> = {}) {
  const calls = {
    completed: [] as any[],
    media: [] as any[],
    statuses: [] as any[],
  };
  const deps: WhatsAppIngestDeps = {
    resolveConnection: vi.fn(async () => ({
      id: "conn-1",
      tenantId: "tenant-1",
      phoneNumberId: "phone-1",
      whatsappEnabled: true,
    })),
    claimInboundMessage: vi.fn(async () => true),
    completeInboundMessage: vi.fn(async (args) => {
      calls.completed.push(args);
    }),
    recordStatusUpdate: vi.fn(async (args) => {
      calls.statuses.push(args);
      return "applied" as const;
    }),
    enqueueInboundMedia: vi.fn(async (args) => {
      calls.media.push(args);
    }),
    findActiveTicketForContact: vi.fn(async () => null),
    findOrCreateCustomer: vi.fn(async () => ({ id: "cust-1", name: "Ada" })),
    createTicket: vi.fn(async () => ({
      id: "ticket-1",
      number: 100,
      created: true,
      messageId: "msg-internal-1",
    })),
    addCustomerReply: vi.fn(async () => ({ id: "msg-reply-1" })),
    ...overrides,
  };
  return { deps, calls };
}

describe("ingest orchestration for statuses + media", () => {
  it("records delivery statuses and absorbs duplicates", async () => {
    const results: Array<"applied" | "duplicate" | "ignored"> = [
      "applied",
      "duplicate",
    ];
    const { deps, calls } = ingestDeps();
    deps.recordStatusUpdate = vi.fn(async (args) => {
      calls.statuses.push(args);
      return (results.shift() ?? "ignored") as
        | "applied"
        | "duplicate"
        | "ignored";
    }) as unknown as typeof deps.recordStatusUpdate;
    const parsed = parseWhatsAppWebhook(
      webhookJson({
        statuses: [
          {
            id: "wamid.out.1",
            status: "DELIVERED",
            timestamp: "1767225600",
            recipient_id: "2348012345678",
          },
          {
            id: "wamid.out.1",
            status: "DELIVERED",
            timestamp: "1767225601",
          },
        ],
      }),
    );
    const summary = await ingestWhatsAppWebhookPayload(parsed, deps, {
      eventId: "evt-1",
    });
    expect(summary.statusUpdates).toBe(2);
    expect(summary.statusesApplied).toBe(1);
    expect(summary.statusesDuplicate).toBe(1);
    expect(summary.statusesIgnored).toBe(0);
    expect(summary.messages).toBe(0);
    expect(calls.statuses[0]).toMatchObject({
      tenantId: "tenant-1",
      connectionId: "conn-1",
      eventId: "evt-1",
      status: { id: "wamid.out.1", status: "delivered" },
    });
  });

  it("ignores statuses when feature is disabled or dependency missing", async () => {
    const parsed = parseWhatsAppWebhook(
      webhookJson({
        statuses: [{ id: "wamid.out.1", status: "READ" }],
      }),
    );
    const disabled = ingestDeps({
      resolveConnection: async () => ({
        id: "conn-1",
        tenantId: "tenant-1",
        phoneNumberId: "phone-1",
        whatsappEnabled: false,
      }),
    });
    const s1 = await ingestWhatsAppWebhookPayload(parsed, disabled.deps);
    expect(s1.statusesIgnored).toBe(1);
    expect(disabled.calls.statuses).toHaveLength(0);

    const noDep = ingestDeps({ recordStatusUpdate: undefined });
    const s2 = await ingestWhatsAppWebhookPayload(parsed, noDep.deps);
    expect(s2.statusesIgnored).toBe(1);
  });

  it("links inbound media to the created ticket + internal message and enqueues a job", async () => {
    const { deps, calls } = ingestDeps();
    const parsed = parseWhatsAppWebhook(
      webhookJson({
        messages: [
          {
            from: "2348012345678",
            id: "wamid.in.media",
            timestamp: "1767225600",
            type: "image",
            image: {
              id: "media-77",
              mime_type: "image/jpeg",
              caption: "Receipt",
            },
          },
        ],
      }),
    );
    const summary = await ingestWhatsAppWebhookPayload(parsed, deps, {
      eventId: "evt-2",
    });
    expect(summary).toMatchObject({
      messages: 1,
      processed: 1,
      created: 1,
      failed: 0,
    });
    expect(calls.completed[0]).toMatchObject({
      ticketId: "ticket-1",
      status: "processed",
      internalMessageId: "msg-internal-1",
    });
    expect(calls.media).toHaveLength(1);
    expect(calls.media[0]).toMatchObject({
      tenantId: "tenant-1",
      connectionId: "conn-1",
      eventId: "evt-2",
      ticketId: "ticket-1",
      messageId: "msg-internal-1",
    });
    expect(calls.media[0].message).toMatchObject({
      id: "wamid.in.media",
      type: "image",
      media: { id: "media-77", mimeType: "image/jpeg", caption: "Receipt" },
    });
  });

  it("links media on replies to existing tickets and handles duplicate claims", async () => {
    const { deps, calls } = ingestDeps({
      findActiveTicketForContact: vi.fn(async () => ({ id: "ticket-existing" })),
      addCustomerReply: vi.fn(async () => ({ id: "msg-existing-reply" })),
    });
    const parsed = parseWhatsAppWebhook(
      webhookJson({
        messages: [
          {
            from: "2348012345678",
            id: "wamid.in.media2",
            timestamp: "1767225600",
            type: "audio",
            audio: { id: "media-audio", mime_type: "audio/ogg" },
          },
        ],
      }),
    );
    const summary = await ingestWhatsAppWebhookPayload(parsed, deps);
    expect(summary.replies).toBe(1);
    expect(calls.completed[0]).toMatchObject({
      ticketId: "ticket-existing",
      internalMessageId: "msg-existing-reply",
    });
    expect(calls.media[0]).toMatchObject({
      ticketId: "ticket-existing",
      messageId: "msg-existing-reply",
    });

    const duplicate = ingestDeps({
      claimInboundMessage: vi.fn(async () => false),
    });
    const dupSummary = await ingestWhatsAppWebhookPayload(parsed, duplicate.deps);
    expect(dupSummary.duplicates).toBe(1);
    expect(dupSummary.processed).toBe(0);
    expect(duplicate.calls.media).toHaveLength(0);
  });

  it("processes statuses and media messages in the same change", async () => {
    const { deps, calls } = ingestDeps();
    const parsed = parseWhatsAppWebhook(
      webhookJson({
        messages: [
          {
            from: "2348012345678",
            id: "wamid.in.both",
            timestamp: "1767225600",
            type: "text",
            text: { body: "Hello" },
          },
        ],
        statuses: [
          {
            id: "wamid.out.9",
            status: "FAILED",
            timestamp: "1767225601",
            errors: [{ code: 131026, title: "Undeliverable" }],
          },
        ],
      }),
    );
    const summary = await ingestWhatsAppWebhookPayload(parsed, deps);
    expect(summary).toMatchObject({
      messages: 1,
      processed: 1,
      created: 1,
      statusUpdates: 1,
      statusesApplied: 1,
    });
    expect(calls.statuses[0].status).toMatchObject({
      id: "wamid.out.9",
      status: "failed",
    });
    // Text messages do not enqueue media jobs.
    expect(calls.media).toHaveLength(0);
  });
});
