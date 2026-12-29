/**
 * Generic outbound SMTP delivery (dependency-free).
 *
 * Works with any SMTP provider - Zoho ZeptoMail (`smtp.zeptomail.com`, user
 * `emailapikey`), Brevo, Mailgun, Postmark, Amazon SES SMTP, or a local relay.
 * Configuration comes from server environment variables so credentials never
 * touch tenant settings or audit logs.
 *
 * Security defaults: STARTTLS is required for plaintext connections and
 * certificate verification is always on. `SMTP_ALLOW_INSECURE=true` is only
 * for local test relays; `SMTP_SECURE=true` selects implicit TLS (port 465).
 */
import net from "node:net";
import tls from "node:tls";
import { randomUUID } from "node:crypto";

export type SmtpConfig = {
  host: string;
  port: number;
  /** Implicit TLS from the first byte (usually port 465). */
  secure: boolean;
  user: string;
  pass: string;
  /** Require STARTTLS for non-secure connections (default true). */
  requireTls: boolean;
  timeoutMs: number;
};

export type SmtpConfigResult = {
  configured: boolean;
  config: SmtpConfig | null;
  error: string | null;
};

const TRUE_VALUES = new Set(["1", "true", "yes", "on", "ssl", "tls"]);

function envValue(
  env: Record<string, string | undefined>,
  key: string,
): string {
  const raw = env[key];
  return typeof raw === "string" ? raw.trim() : "";
}

function positiveInt(raw: string, fallback: number): number | null {
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) return null;
  return n;
}

/** Resolve SMTP config from server env without ever exposing secrets to clients. */
export function resolveSmtpConfig(
  env: Record<string, string | undefined> = process.env,
): SmtpConfigResult {
  const host = envValue(env, "SMTP_HOST");
  const user = envValue(env, "SMTP_USER");
  const pass = envValue(env, "SMTP_PASS");
  if (!host && !user && !pass)
    return { configured: false, config: null, error: null };
  if (!host) {
    return {
      configured: false,
      config: null,
      error: "SMTP_HOST is required when SMTP credentials are set",
    };
  }
  if (Boolean(user) !== Boolean(pass)) {
    return {
      configured: false,
      config: null,
      error:
        "Set both SMTP_USER and SMTP_PASS (or neither for an unauthenticated relay)",
    };
  }

  const portRaw = envValue(env, "SMTP_PORT");
  const port = positiveInt(portRaw, 587);
  if (port === null || port > 65535) {
    return {
      configured: false,
      config: null,
      error: "SMTP_PORT must be a whole number between 1 and 65535",
    };
  }
  const timeoutRaw = envValue(env, "SMTP_TIMEOUT_MS");
  const timeoutMs = positiveInt(timeoutRaw, 15000);
  if (timeoutMs === null) {
    return {
      configured: false,
      config: null,
      error: "SMTP_TIMEOUT_MS must be a positive whole number",
    };
  }

  const secureRaw = envValue(env, "SMTP_SECURE").toLowerCase();
  const secure = secureRaw ? TRUE_VALUES.has(secureRaw) : port === 465;
  const allowInsecure = TRUE_VALUES.has(
    envValue(env, "SMTP_ALLOW_INSECURE").toLowerCase(),
  );

  return {
    configured: true,
    config: {
      host,
      port,
      secure,
      user,
      pass,
      requireTls: !allowInsecure,
      timeoutMs,
    },
    error: null,
  };
}

export function isSmtpConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return resolveSmtpConfig(env).config !== null;
}

/**
 * Resolve an SMTP config stored on a workspace channel connection
 * (`channel_connections.type = "smtp"`). The password lives in the encrypted
 * `secret` column and is passed separately; host/port/secure/username are in
 * `config`. `SMTP_ALLOW_INSECURE` and `SMTP_TIMEOUT_MS` still come from server
 * env so local test relays can be enabled only by the deployment.
 */
export function resolveSmtpConnectionConfig(
  config: Record<string, unknown> | null | undefined,
  password: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): SmtpConfigResult {
  const raw = (config ?? {}) as Record<string, unknown>;
  const host =
    typeof raw.host === "string" ? raw.host.trim().toLowerCase() : "";
  if (!host)
    return { configured: false, config: null, error: "SMTP host is required" };
  if (/\s/.test(host) || host.includes("://")) {
    return {
      configured: false,
      config: null,
      error: "Enter a valid SMTP host (no scheme or spaces)",
    };
  }

  let port = 587;
  const rawPort = raw.port;
  if (rawPort !== undefined && rawPort !== null && rawPort !== "") {
    const n = typeof rawPort === "number" ? rawPort : Number(rawPort);
    if (!Number.isInteger(n) || n < 1 || n > 65535) {
      return {
        configured: false,
        config: null,
        error: "SMTP_PORT must be a whole number between 1 and 65535",
      };
    }
    port = n;
  }
  const secure = typeof raw.secure === "boolean" ? raw.secure : port === 465;

  const username = typeof raw.username === "string" ? raw.username.trim() : "";
  const pass =
    typeof password === "string" && password.trim() !== "" ? password : "";
  if (Boolean(username) !== Boolean(pass)) {
    return {
      configured: false,
      config: null,
      error:
        "Set both the SMTP username and password (or neither for an unauthenticated relay)",
    };
  }

  const timeoutRaw = envValue(env, "SMTP_TIMEOUT_MS");
  const timeoutMs = positiveInt(timeoutRaw, 15000);
  if (timeoutMs === null) {
    return {
      configured: false,
      config: null,
      error: "SMTP_TIMEOUT_MS must be a positive whole number",
    };
  }
  const allowInsecure = TRUE_VALUES.has(
    envValue(env, "SMTP_ALLOW_INSECURE").toLowerCase(),
  );
  return {
    configured: true,
    config: {
      host,
      port,
      secure,
      user: username,
      pass,
      requireTls: !allowInsecure,
      timeoutMs,
    },
    error: null,
  };
}

// ---------------------------------------------------------------------------
// MIME message building (pure)
// ---------------------------------------------------------------------------

export type SmtpMessageInput = {
  /** From header, e.g. `Support <support@acme.ng>`. */
  from: string;
  to: string;
  /** Carbon-copy addresses (Reply All). */
  cc?: string[];
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  messageId?: string;
  date?: Date;
  inReplyTo?: string;
  references?: string[];
};

export type BuiltSmtpMessage = {
  raw: string;
  messageId: string;
  envelopeFrom: string;
  /** First envelope recipient (kept for single-recipient callers/tests). */
  envelopeTo: string;
  /** Every envelope recipient: To first, then Cc. */
  envelopeRecipients: string[];
};

function singleLine(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function extractAddress(value: string): string {
  const clean = singleLine(value);
  const angle = clean.match(/<([^<>]+)>\s*$/);
  const email = (angle ? angle[1] : clean).trim();
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) {
    throw new Error("Invalid email address");
  }
  return email;
}

function encodeHeaderText(value: string): string {
  const clean = singleLine(value);
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`;
}

function sanitizeMessageId(value: string): string {
  return singleLine(value).replace(/[<>]/g, "");
}

function base64Lines(text: string): string {
  const encoded = Buffer.from(text, "utf8").toString("base64");
  const chunks: string[] = [];
  for (let i = 0; i < encoded.length; i += 76)
    chunks.push(encoded.slice(i, i + 76));
  return chunks.length ? chunks.join("\r\n") : "";
}

/** Build a multipart/alternative MIME message with safe headers and CRLF. */
export function buildSmtpMessage(input: SmtpMessageInput): BuiltSmtpMessage {
  const envelopeFrom = extractAddress(input.from);
  const envelopeTo = extractAddress(input.to);
  const ccAddresses = (input.cc ?? [])
    .map((entry) => extractAddress(entry))
    .filter((address) => address !== envelopeTo);
  const envelopeRecipients = [envelopeTo, ...ccAddresses];
  const domain = envelopeFrom.split("@")[1] || "desknaija.local";
  const messageId = input.messageId
    ? singleLine(input.messageId)
    : `<${randomUUID()}@${domain}>`;
  const date = input.date ?? new Date();
  const boundary = `----=_DeskNaija_${randomUUID().replace(/-/g, "")}`;
  const references = (input.references ?? [])
    .map(sanitizeMessageId)
    .filter(Boolean);

  const headers = [
    `Date: ${date.toUTCString()}`,
    `From: ${singleLine(input.from)}`,
    `To: ${singleLine(input.to)}`,
    ...(ccAddresses.length ? [`Cc: ${ccAddresses.join(", ")}`] : []),
    ...(input.replyTo ? [`Reply-To: ${singleLine(input.replyTo)}`] : []),
    `Subject: ${encodeHeaderText(input.subject)}`,
    `Message-ID: ${sanitizeMessageId(messageId) ? messageId : `<${randomUUID()}@${domain}>`}`,
    ...(input.inReplyTo
      ? [`In-Reply-To: <${sanitizeMessageId(input.inReplyTo)}>`]
      : []),
    ...(references.length
      ? [`References: ${references.map((id) => `<${id}>`).join(" ")}`]
      : []),
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];

  const body = [
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(input.text),
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(input.html),
    `--${boundary}--`,
    "",
  ];

  return {
    raw: [...headers, "", ...body].join("\r\n"),
    messageId,
    envelopeFrom,
    envelopeTo,
    envelopeRecipients,
  };
}

export function dotStuff(raw: string): string {
  const normalized = raw.replace(/\r?\n/g, "\r\n");
  const stuffed = normalized
    .split("\r\n")
    .map((line) => (line.startsWith(".") ? `.${line}` : line))
    .join("\r\n");
  return stuffed.endsWith("\r\n") ? `${stuffed}.\r\n` : `${stuffed}\r\n.\r\n`;
}

// ---------------------------------------------------------------------------
// SMTP protocol client
// ---------------------------------------------------------------------------

type SmtpResponse = { code: number; lines: string[] };

type SmtpReader = {
  read: () => Promise<SmtpResponse>;
  detach: () => void;
};

type SocketLike = net.Socket | tls.TLSSocket;

function attachReader(socket: SocketLike): SmtpReader {
  let buffer = "";
  let currentLines: string[] = [];
  const responses: SmtpResponse[] = [];
  const waiters: Array<{
    resolve: (r: SmtpResponse) => void;
    reject: (e: Error) => void;
  }> = [];
  let failure: Error | null = null;

  const flush = () => {
    while (responses.length && waiters.length) {
      const response = responses.shift()!;
      waiters.shift()!.resolve(response);
    }
  };

  const fail = (error: Error) => {
    if (failure) return;
    failure = error;
    while (waiters.length) waiters.shift()!.reject(error);
  };

  const onData = (chunk: Buffer | string) => {
    buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      const line = buffer.slice(0, newline).replace(/\r$/, "");
      buffer = buffer.slice(newline + 1);
      currentLines.push(line);
      // A space at index 3 marks the final line of a (possibly multi-line) reply.
      const final = line.length < 4 || line[3] === " ";
      if (final) {
        const code = Number(line.slice(0, 3));
        responses.push({
          code: Number.isFinite(code) ? code : 0,
          lines: currentLines,
        });
        currentLines = [];
      }
      newline = buffer.indexOf("\n");
    }
    flush();
  };

  const onError = (error: Error) => fail(error);
  const onClose = () => fail(new Error("SMTP connection closed unexpectedly"));
  const onEnd = () => fail(new Error("SMTP connection ended unexpectedly"));

  socket.on("data", onData);
  socket.on("error", onError);
  socket.on("close", onClose);
  socket.on("end", onEnd);

  return {
    read: () => {
      if (responses.length) return Promise.resolve(responses.shift()!);
      if (failure) return Promise.reject(failure);
      return new Promise<SmtpResponse>((resolve, reject) => {
        waiters.push({ resolve, reject });
      });
    },
    detach: () => {
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
      socket.off("end", onEnd);
    },
  };
}

function expectCode(
  response: SmtpResponse,
  allowed: number[],
  label: string,
): void {
  if (allowed.includes(response.code)) return;
  const detail = response.lines
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
  throw new Error(
    `SMTP ${label} failed (${response.code})${detail ? `: ${detail}` : ""}`,
  );
}

async function command(
  socket: SocketLike,
  reader: SmtpReader,
  line: string,
  allowed: number[],
  label: string,
): Promise<SmtpResponse> {
  socket.write(`${line}\r\n`);
  const response = await reader.read();
  expectCode(response, allowed, label);
  return response;
}

function parseCapabilities(response: SmtpResponse): Map<string, string> {
  const caps = new Map<string, string>();
  for (const line of response.lines.slice(1)) {
    const text = line.slice(4).trim();
    if (!text) continue;
    const match = text.match(/^([^=\s]+)(?:=| )?(.*)$/);
    if (!match) continue;
    const key = match[1].toUpperCase();
    caps.set(key, (match[2] ?? "").trim().toUpperCase());
    if (key === "AUTH")
      caps.set("AUTH_MECHS", (match[2] ?? "").trim().toUpperCase());
  }
  return caps;
}

function authMechanisms(caps: Map<string, string>): Set<string> {
  // Handles both `250-AUTH PLAIN LOGIN` and legacy `250-AUTH=PLAIN LOGIN`.
  const raw =
    `${caps.get("AUTH") ?? ""} ${caps.get("AUTH_MECHS") ?? ""}`.trim();
  return new Set(
    raw
      .split(/\s+/)
      .map((m) => m.toUpperCase())
      .filter(Boolean),
  );
}

function connectSocket(config: SmtpConfig): Promise<SocketLike> {
  return new Promise((resolve, reject) => {
    const socket = config.secure
      ? tls.connect({
          host: config.host,
          port: config.port,
          servername: net.isIP(config.host) ? undefined : config.host,
        })
      : net.connect({ host: config.host, port: config.port });

    const connectTimer = setTimeout(() => {
      socket.destroy(new Error("SMTP timed out"));
    }, config.timeoutMs);
    const finish = () => clearTimeout(connectTimer);

    const onError = (error: Error) => {
      finish();
      socket.destroy();
      reject(error);
    };
    if (config.secure) {
      socket.once("secureConnect", () => {
        finish();
        socket.off("error", onError);
        resolve(socket);
      });
    } else {
      socket.once("connect", () => {
        finish();
        socket.off("error", onError);
        resolve(socket);
      });
    }
    socket.once("error", onError);
  });
}

function upgradeToTls(
  socket: net.Socket,
  host: string,
): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const tlsSocket = tls.connect({
      socket,
      servername: net.isIP(host) ? undefined : host,
    });
    const onError = (error: Error) => {
      tlsSocket.destroy();
      reject(error);
    };
    tlsSocket.once("secureConnect", () => {
      tlsSocket.off("error", onError);
      resolve(tlsSocket);
    });
    tlsSocket.once("error", onError);
  });
}

/**
 * Send one message through SMTP. Throws on connection, TLS, auth, envelope or
 * DATA rejection; credentials are never included in error messages.
 */
export async function sendSmtpMail(
  config: SmtpConfig,
  message: SmtpMessageInput,
): Promise<BuiltSmtpMessage> {
  const built = buildSmtpMessage(message);
  let socket: SocketLike | null = null;
  let reader: SmtpReader | null = null;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const resetTimer = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timedOut = true;
      socket?.destroy(new Error("SMTP timed out"));
    }, config.timeoutMs);
  };

  try {
    resetTimer();
    socket = await connectSocket(config);
    if (timedOut) throw new Error("SMTP timed out");
    resetTimer();
    reader = attachReader(socket);

    expectCode(await reader.read(), [220], "greeting");
    let heloDomain = built.envelopeFrom.split("@")[1] || "localhost";
    socket.write(`EHLO ${heloDomain}\r\n`);
    let ehlo = await reader.read();
    expectCode(ehlo, [250], "EHLO");
    let caps = parseCapabilities(ehlo);

    if (!config.secure) {
      const startTls = caps.has("STARTTLS");
      if (startTls) {
        await command(socket, reader, "STARTTLS", [220], "STARTTLS");
        reader.detach();
        reader = null;
        const plainSocket = socket as net.Socket;
        socket = await upgradeToTls(plainSocket, config.host);
        resetTimer();
        reader = attachReader(socket);
        socket.write(`EHLO ${heloDomain}\r\n`);
        ehlo = await reader.read();
        expectCode(ehlo, [250], "EHLO after STARTTLS");
        caps = parseCapabilities(ehlo);
      } else if (config.requireTls) {
        throw new Error(
          "SMTP server does not offer STARTTLS (use SMTP_SECURE=true for port 465/SSL, or SMTP_ALLOW_INSECURE=true for local relays only)",
        );
      }
    }

    if (config.user && config.pass) {
      const mechanisms = authMechanisms(caps);
      if (mechanisms.has("PLAIN")) {
        const token = Buffer.from(
          `\0${config.user}\0${config.pass}`,
          "utf8",
        ).toString("base64");
        await command(
          socket,
          reader,
          `AUTH PLAIN ${token}`,
          [235],
          "AUTH PLAIN",
        );
      } else if (mechanisms.has("LOGIN")) {
        await command(socket, reader, "AUTH LOGIN", [334], "AUTH LOGIN");
        await command(
          socket,
          reader,
          Buffer.from(config.user, "utf8").toString("base64"),
          [334],
          "AUTH LOGIN username",
        );
        await command(
          socket,
          reader,
          Buffer.from(config.pass, "utf8").toString("base64"),
          [235],
          "AUTH LOGIN password",
        );
      } else {
        throw new Error(
          "SMTP server does not advertise AUTH PLAIN or AUTH LOGIN",
        );
      }
    }

    await command(
      socket,
      reader,
      `MAIL FROM:<${built.envelopeFrom}>`,
      [250],
      "MAIL FROM",
    );
    for (const recipient of built.envelopeRecipients) {
      await command(
        socket,
        reader,
        `RCPT TO:<${recipient}>`,
        [250, 251],
        "RCPT TO",
      );
    }
    await command(socket, reader, "DATA", [354], "DATA");
    socket.write(dotStuff(built.raw));
    const accepted = await reader.read();
    expectCode(accepted, [250], "message delivery");

    resetTimer();
    socket.write("QUIT\r\n");
    await reader.read().catch(() => {
      /* Some relays close immediately after QUIT; delivery already succeeded. */
    });
    if (timer) clearTimeout(timer);
    return built;
  } catch (error) {
    if (timer) clearTimeout(timer);
    if (error instanceof Error && /timed out/i.test(error.message)) throw error;
    if (timedOut) throw new Error("SMTP timed out");
    throw error;
  } finally {
    reader?.detach();
    socket?.destroy();
  }
}
