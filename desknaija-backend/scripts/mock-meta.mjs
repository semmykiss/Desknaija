#!/usr/bin/env node
/**
 * Minimal local mock of the official Meta WhatsApp Cloud API (Graph API).
 *
 * Used for local development and manual smoke tests until real Meta test
 * credentials / business verification are available. It emulates:
 *
 *   POST /v27.0/:phoneNumberId/messages          (text, media id, template)
 *   GET  /v27.0/:phoneNumberId/messages          (empty page)
 *   GET  /v27.0/:mediaId                         (media metadata + URL)
 *   GET  /mock-media/:mediaId                    (media bytes download)
 *   GET  /v27.0/:wabaId/message_templates        (sample cached templates)
 *   GET  /mock/messages                          (in-memory sent log)
 *   GET  /health
 *
 * Point the backend at it with:
 *   GRAPH_API_BASE="http://127.0.0.1:4010"
 *
 * Send `"to"` starting with `000` or text containing `[mock-fail]` to get a
 * 500 response, which exercises the worker retry / dead-letter path.
 * Media ids containing hints pick a type: `audio`/`ogg` (audio/ogg),
 * `video`/`mp4` (video/mp4), `pdf` (application/pdf), `txt` (text/plain),
 * `big` (declared > 20MB), `evil` (URL on a non-Meta host), otherwise a
 * tiny JPEG.
 */
import { createHash } from "node:crypto";
import { createServer } from "node:http";

const port = Number(process.env.MOCK_META_PORT || 4010);
const version = process.env.WHATSAPP_GRAPH_API_VERSION || "v27.0";
const host = process.env.MOCK_META_HOST || "127.0.0.1";
const publicBase = (
  process.env.MOCK_META_PUBLIC_URL || `http://${host}:${port}`
).replace(/\/+$/, "");

let counter = 0;
/** @type {Array<Record<string, unknown>>} */
const sent = [];

const SAMPLE_TEMPLATES = [
  {
    id: "mock-tpl-order-update",
    name: "order_update",
    language: "en_US",
    category: "UTILITY",
    status: "APPROVED",
    parameter_format: "POSITIONAL",
    components: [
      {
        type: "BODY",
        text: "Hi {{1}}, your order {{2}} is ready for pickup.",
        example: { body_text: [["Ada", "DN-1001"]] },
      },
    ],
    quality_score: { score: "GREEN" },
  },
  {
    id: "mock-tpl-hello-world",
    name: "hello_world",
    language: "en_US",
    category: "UTILITY",
    status: "APPROVED",
    parameter_format: "POSITIONAL",
    components: [{ type: "BODY", text: "Hello and welcome to DeskNaija!" }],
  },
  {
    id: "mock-tpl-promo-rejected",
    name: "promo_rejected",
    language: "en_US",
    category: "MARKETING",
    status: "REJECTED",
    rejected_reason: "INVALID_FORMAT",
    parameter_format: "POSITIONAL",
    components: [{ type: "BODY", text: "Flash sale today only!" }],
  },
];

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
  });
  res.end(payload);
}

function sendBytes(res, status, bytes, contentType) {
  res.writeHead(status, {
    "content-type": contentType,
    "content-length": bytes.length,
    "cache-control": "no-store",
  });
  res.end(bytes);
}

function readJson(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

/** Deterministic media descriptors based on id hints. */
function mediaFor(mediaId) {
  const id = mediaId.toLowerCase();
  if (id.includes("big")) {
    return {
      mime: "image/jpeg",
      bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      declaredSize: 25 * 1024 * 1024,
    };
  }
  if (id.includes("evil")) {
    return {
      mime: "image/jpeg",
      bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      badHost: true,
    };
  }
  if (id.includes("missing")) {
    return { mime: "image/jpeg", status: 404 };
  }
  if (id.includes("audio") || id.includes("ogg") || id.includes("voice")) {
    return {
      mime: "audio/ogg",
      bytes: Buffer.from("OggS mock whatsapp voice note"),
    };
  }
  if (id.includes("video") || id.includes("mp4")) {
    return { mime: "video/mp4", bytes: Buffer.from("mock mp4 video bytes") };
  }
  if (id.includes("pdf")) {
    return {
      mime: "application/pdf",
      bytes: Buffer.from("%PDF-1.4\n% mock pdf\n%%EOF\n"),
    };
  }
  if (id.includes("txt") || id.includes("document")) {
    return { mime: "text/plain", bytes: Buffer.from("mock document text") };
  }
  return {
    mime: "image/jpeg",
    bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9]),
  };
}

function requireBearer(req, res, url) {
  if (url.searchParams.has("access_token")) {
    sendJson(res, 400, {
      error: { message: "access_token query parameter is not accepted" },
    });
    return false;
  }
  const auth = req.headers.authorization;
  if (typeof auth !== "string" || !/^Bearer\s+\S+/i.test(auth)) {
    sendJson(res, 401, {
      error: { message: "Missing or invalid OAuth bearer token" },
    });
    return false;
  }
  return true;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? host}`);
  const path = url.pathname;
  const method = req.method ?? "GET";

  try {
    if (method === "GET" && path === "/health") {
      sendJson(res, 200, { ok: true, service: "mock-meta-whatsapp", version });
      return;
    }

    if (method === "GET" && path === "/mock/messages") {
      sendJson(res, 200, { ok: true, data: sent });
      return;
    }

    // Public media download endpoint (time-limited URL stand-in).
    const mediaMatch = /^\/mock-media\/([^/]+)$/.exec(path);
    if (method === "GET" && mediaMatch) {
      const mediaId = decodeURIComponent(mediaMatch[1]);
      const media = mediaFor(mediaId);
      if (media.status) {
        sendJson(res, media.status, { error: { message: "Media not found" } });
        return;
      }
      if (!requireBearer(req, res, url)) return;
      sendBytes(res, 200, media.bytes, media.mime);
      return;
    }

    const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    // Message templates list: GET /:version/:wabaId/message_templates
    const templatesMatch = new RegExp(
      `^/${escaped}/([^/]+)/message_templates$`,
    ).exec(path);
    if (method === "GET" && templatesMatch) {
      if (!requireBearer(req, res, url)) return;
      sendJson(res, 200, { data: SAMPLE_TEMPLATES, paging: {} });
      return;
    }

    // Media metadata: GET /:version/:mediaId
    const objectMatch = new RegExp(`^/${escaped}/([^/]+)$`).exec(path);
    if (method === "GET" && objectMatch) {
      if (!requireBearer(req, res, url)) return;
      const objectId = decodeURIComponent(objectMatch[1]);
      if (objectId.startsWith("waba")) {
        // Unknown single-object lookup on a WABA id.
        sendJson(res, 200, { id: objectId });
        return;
      }
      const media = mediaFor(objectId);
      if (media.status) {
        sendJson(res, media.status, { error: { message: "Media not found" } });
        return;
      }
      const downloadUrl = media.badHost
        ? "https://evil.example.invalid/media"
        : `${publicBase}/mock-media/${encodeURIComponent(objectId)}`;
      sendJson(res, 200, {
        id: objectId,
        url: downloadUrl,
        mime_type: media.mime,
        sha256: createHash("sha256").update(media.bytes).digest("hex"),
        file_size: media.declaredSize ?? media.bytes.length,
      });
      return;
    }

    const match = new RegExp(
      `^/${escaped}/([^/]+)/messages$`,
    ).exec(path);
    if (!match) {
      sendJson(res, 404, { error: { message: "Unknown mock Meta route" } });
      return;
    }
    const phoneNumberId = decodeURIComponent(match[1]);

    // Never accept a token in the query string (mirrors our backend client).
    if (url.searchParams.has("access_token")) {
      sendJson(res, 400, {
        error: { message: "access_token query parameter is not accepted" },
      });
      return;
    }
    if (!requireBearer(req, res, url)) return;

    if (method === "GET") {
      sendJson(res, 200, { data: [], paging: {} });
      return;
    }

    if (method !== "POST") {
      res.setHeader("allow", "GET, POST");
      sendJson(res, 405, { error: { message: "Method not allowed" } });
      return;
    }

    const body = await readJson(req);
    if (body.messaging_product !== "whatsapp") {
      sendJson(res, 400, {
        error: { message: "messaging_product must be whatsapp" },
      });
      return;
    }
    const to = typeof body.to === "string" ? body.to : "";
    if (!/^[0-9]{6,20}$/.test(to)) {
      sendJson(res, 400, {
        error: {
          message:
            "to must be an international phone number in digits without '+'",
        },
      });
      return;
    }
    let templateRecord = null;
    if (body.type === "text") {
      if (!body.text || typeof body.text.body !== "string" || !body.text.body.trim()) {
        sendJson(res, 400, {
          error: { message: "text.body is required for text messages" },
        });
        return;
      }
    } else if (body.type === "template") {
      const name = body.template?.name;
      const language = body.template?.language?.code;
      const template = SAMPLE_TEMPLATES.find(
        (t) => t.name === name && t.language === language,
      );
      if (!template) {
        sendJson(res, 400, {
          error: { message: "Template does not exist in this WABA" },
        });
        return;
      }
      if (template.status !== "APPROVED") {
        sendJson(res, 400, {
          error: { message: "Template is not approved" },
        });
        return;
      }
      const expectedVars = Math.max(
        0,
        ...Array.from(
          (template.components.find((c) => c.type === "BODY")?.text ?? "").matchAll(
            /\{\{\s*(\d+)\s*\}\}/g,
          ),
          (m) => Number(m[1]),
        ),
      );
      const sentParams =
        body.template?.components?.find((c) => c.type === "body")?.parameters ??
        [];
      if (sentParams.length !== expectedVars) {
        sendJson(res, 400, {
          error: {
            message: `Template expects ${expectedVars} body parameter(s)`,
          },
        });
        return;
      }
      templateRecord = { name, language, parameters: sentParams };
    } else if (["image", "document", "audio", "video"].includes(body.type)) {
      if (!body[body.type] || !body[body.type].id) {
        sendJson(res, 400, {
          error: { message: `media id is required for ${body.type}` },
        });
        return;
      }
    } else {
      sendJson(res, 400, { error: { message: "Unsupported message type" } });
      return;
    }

    if (to.startsWith("000") || String(body.text?.body ?? "").includes("[mock-fail]")) {
      sendJson(res, 500, {
        error: { message: "Mock Meta API forced failure for retry testing" },
      });
      return;
    }

    counter += 1;
    const wamid = `wamid.mock.${Date.now()}.${counter}`;
    sent.push({
      wamid,
      phoneNumberId,
      to,
      type: body.type,
      text: body.text?.body ?? null,
      template: templateRecord,
      mediaId: body[body.type]?.id ?? null,
      receivedAt: new Date().toISOString(),
    });
    if (sent.length > 200) sent.shift();

    sendJson(res, 200, {
      messaging_product: "whatsapp",
      contacts: [{ input: to, wa_id: to }],
      messages: [{ id: wamid, message_status: "accepted" }],
    });
  } catch (error) {
    sendJson(res, 400, {
      error: {
        message: error instanceof Error ? error.message : "Bad request",
      },
    });
  }
});

server.listen(port, host, () => {
  console.log(
    JSON.stringify({
      level: "info",
      msg: "mock Meta WhatsApp Cloud API listening",
      url: `http://${host}:${port}`,
      version,
    }),
  );
});
