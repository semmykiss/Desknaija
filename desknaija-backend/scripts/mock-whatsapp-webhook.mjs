#!/usr/bin/env node
/**
 * Local helper: POST a signed Meta-style WhatsApp Cloud webhook to the app
 * so Phase 2 inbound ingestion can be smoked without Meta credentials.
 *
 * Env (reads .env.local via the npm script):
 *   WHATSAPP_APP_SECRET   Meta app secret used to sign the raw body
 *   APP_URL               defaults to http://127.0.0.1:4100
 *
 * Usage:
 *   npm run mock:whatsapp-webhook -- --text "Hello" --from 2348012345678
 *     [--name "Ada"] [--phone-number-id 1234567890] [--type text|image|...]
 *     [--media-id ID] [--caption "x"] [--media-mime image/jpeg] [--file-name a.pdf]
 *   npm run mock:whatsapp-webhook -- --type status --status-id wamid.out
 *     [--status delivered|read|failed] [--recipient-id 2348012345678]
 */
import { createHmac } from "node:crypto";

function arg(name, fallback = null) {
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1];
  return fallback;
}

const appSecret =
  process.env.WHATSAPP_APP_SECRET?.trim() ||
  process.env.META_APP_SECRET?.trim();
const phoneNumberId =
  arg("phone-number-id") || process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
const from = (arg("from") || "2348012345678").replace(/[^0-9]/g, "");
const name = arg("name") || "Ada Mock";
const type = (arg("type") || "text").toLowerCase();
const text = arg("text", "Hello from the mock webhook") ?? "";
const mediaId = arg("media-id", "mock-media-id");
const mediaMime = arg("media-mime", "image/jpeg");
const fileName = arg("file-name");
const isStatus = type === "status";
const statusId = arg("status-id", "wamid.mock.out");
const statusValue = (arg("status", "delivered") ?? "delivered").toLowerCase();
const recipientId = arg("recipient-id", from);

if (!appSecret) {
  console.error(
    "WHATSAPP_APP_SECRET (or META_APP_SECRET) is required to sign the mock webhook.",
  );
  process.exit(1);
}
if (!phoneNumberId) {
  console.error(
    "Pass --phone-number-id or set WHATSAPP_PHONE_NUMBER_ID for the mock webhook.",
  );
  process.exit(1);
}
if (!from) {
  console.error("--from must contain digits.");
  process.exit(1);
}

const message = {
  from,
  id: `wamid.mock.inbound.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`,
  timestamp: String(Math.floor(Date.now() / 1000)),
  type,
};
if (type === "text") {
  message.text = { body: text };
} else if (type === "interactive") {
  message.interactive = {
    type: "button_reply",
    button_reply: { id: "1", title: text || "1 Sales" },
  };
} else if (type === "location") {
  message.location = { latitude: 6.5244, longitude: 3.3792 };
} else {
  message[type] = {
    id: mediaId,
    mime_type: mediaMime,
    caption: text || null,
    ...(fileName ? { filename: fileName } : {}),
  };
}

const timestamp = String(Math.floor(Date.now() / 1000));
const value = isStatus
  ? {
      messaging_product: "whatsapp",
      metadata: {
        display_phone_number: "2348000000000",
        phone_number_id: phoneNumberId,
      },
      statuses: [
        {
          id: statusId,
          status: statusValue,
          timestamp,
          recipient_id: recipientId,
          ...(statusValue === "failed"
            ? {
                errors: [
                  {
                    code: 131026,
                    title: "Message undeliverable",
                    message: "Mock delivery failure",
                  },
                ],
              }
            : {}),
        },
      ],
    }
  : {
      messaging_product: "whatsapp",
      metadata: {
        display_phone_number: "2348000000000",
        phone_number_id: phoneNumberId,
      },
      contacts: [{ profile: { name }, wa_id: from }],
      messages: [message],
    };

const payload = {
  object: "whatsapp_business_account",
  entry: [
    {
      id: "mock-waba",
      changes: [
        {
          field: "messages",
          value,
        },
      ],
    },
  ],
};

const rawBody = JSON.stringify(payload);
const signature =
  "sha256=" + createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
const endpoint = `${(process.env.APP_URL || "http://127.0.0.1:4100").replace(/\/+$/, "")}/api/inbound/whatsapp`;

const res = await fetch(endpoint, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-hub-signature-256": signature,
  },
  body: rawBody,
});
const responseText = await res.text();
console.log(
  JSON.stringify(
    {
      endpoint,
      status: res.status,
      response: (() => {
        try {
          return JSON.parse(responseText);
        } catch {
          return responseText.slice(0, 500);
        }
      })(),
    },
    null,
    2,
  ),
);
if (!res.ok) process.exit(1);
