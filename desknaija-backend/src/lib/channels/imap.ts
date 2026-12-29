/**
 * Dependency-free IMAP4rev1 client (read-only inbox polling).
 *
 * Used by the "IMAP / app password" support mailbox channel: inbound mail is
 * fetched with UID SEARCH + UID FETCH BODY.PEEK[] over TLS, parsed with the
 * shared MIME helpers, and fed into the same ticket ingestion pipeline as
 * Microsoft Graph. Outbound replies for the same channel use SMTP.
 *
 * Security defaults: implicit TLS on port 993 (or STARTTLS on 143), certificate
 * verification on, and plaintext only when IMAP_ALLOW_INSECURE=true (tests).
 */
import net from "node:net";
import tls from "node:tls";
import { parseRawMail } from "./email-mime";
import type { GraphMessage } from "./graph";

export type ImapConfig = {
  host: string;
  port: number;
  /** Implicit TLS from the first byte (typically port 993). */
  secure: boolean;
  user: string;
  pass: string;
  /** Require STARTTLS when not using implicit TLS. */
  requireTls: boolean;
  timeoutMs: number;
};

export type ImapConfigResult = {
  configured: boolean;
  config: ImapConfig | null;
  error: string | null;
};

const TRUE_VALUES = new Set(["1", "true", "yes", "on", "ssl", "tls"]);

export type MailHostDefaults = {
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
};

/**
 * Well-known IMAP/SMTP host presets by mailbox domain, with a sensible
 * `imap.<domain>` / `smtp.<domain>` guess for custom domains. The admin can
 * always override every field in the connect form.
 */
export function resolveMailHostDefaults(address: string): MailHostDefaults {
  const domain = address.trim().toLowerCase().split("@")[1] ?? "";
  const gmail = domain === "gmail.com" || domain === "googlemail.com";
  if (gmail) {
    return {
      imapHost: "imap.gmail.com",
      imapPort: 993,
      imapSecure: true,
      smtpHost: "smtp.gmail.com",
      smtpPort: 465,
      smtpSecure: true,
    };
  }
  if (["outlook.com", "hotmail.com", "live.com", "msn.com"].includes(domain)) {
    return {
      imapHost: "outlook.office365.com",
      imapPort: 993,
      imapSecure: true,
      smtpHost: "smtp.office365.com",
      smtpPort: 587,
      smtpSecure: false,
    };
  }
  if (domain === "zoho.com" || domain === "zohomail.com" || /^zoho\.[a-z.]+$/.test(domain)) {
    return {
      imapHost: `imap.${domain}`,
      imapPort: 993,
      imapSecure: true,
      smtpHost: `smtp.${domain}`,
      smtpPort: 465,
      smtpSecure: true,
    };
  }
  if (domain === "yahoo.com" || /^yahoo\.[a-z.]+$/.test(domain)) {
    return {
      imapHost: "imap.mail.yahoo.com",
      imapPort: 993,
      imapSecure: true,
      smtpHost: "smtp.mail.yahoo.com",
      smtpPort: 465,
      smtpSecure: true,
    };
  }
  if (domain === "icloud.com" || domain === "me.com" || domain === "mac.com") {
    return {
      imapHost: "imap.mail.me.com",
      imapPort: 993,
      imapSecure: true,
      smtpHost: "smtp.mail.me.com",
      smtpPort: 587,
      smtpSecure: false,
    };
  }
  const hostBase = domain || "localhost";
  return {
    imapHost: `imap.${hostBase}`,
    imapPort: 993,
    imapSecure: true,
    smtpHost: `smtp.${hostBase}`,
    smtpPort: 465,
    smtpSecure: true,
  };
}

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

export function resolveImapConnectionConfig(
  config: Record<string, unknown> | null | undefined,
  password: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): ImapConfigResult {
  const raw = (config ?? {}) as Record<string, unknown>;
  const host =
    typeof raw.imapHost === "string"
      ? raw.imapHost.trim().toLowerCase()
      : typeof raw.host === "string"
        ? raw.host.trim().toLowerCase()
        : "";
  if (!host) {
    return { configured: false, config: null, error: "IMAP host is required" };
  }
  if (/\s/.test(host) || host.includes("://")) {
    return {
      configured: false,
      config: null,
      error: "Enter a valid IMAP host (no scheme or spaces)",
    };
  }
  let port = 993;
  const rawPort = raw.imapPort;
  if (rawPort !== undefined && rawPort !== null && rawPort !== "") {
    const n = typeof rawPort === "number" ? rawPort : Number(rawPort);
    if (!Number.isInteger(n) || n < 1 || n > 65535) {
      return {
        configured: false,
        config: null,
        error: "IMAP port must be a whole number between 1 and 65535",
      };
    }
    port = n;
  }
  const secure =
    typeof raw.imapSecure === "boolean" ? raw.imapSecure : port === 993;
  const user = typeof raw.username === "string" ? raw.username.trim() : "";
  const pass = typeof password === "string" ? password : "";
  if (!user) {
    return {
      configured: false,
      config: null,
      error: "IMAP username is required",
    };
  }
  if (!pass) {
    return {
      configured: false,
      config: null,
      error: "IMAP password or app password is required",
    };
  }
  const timeoutRaw = envValue(env, "IMAP_TIMEOUT_MS");
  const timeoutMs = positiveInt(timeoutRaw, 20000);
  if (timeoutMs === null) {
    return {
      configured: false,
      config: null,
      error: "IMAP_TIMEOUT_MS must be a positive whole number",
    };
  }
  const allowInsecure = TRUE_VALUES.has(
    envValue(env, "IMAP_ALLOW_INSECURE").toLowerCase(),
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

// ---------------------------------------------------------------------------
// Wire protocol client
// ---------------------------------------------------------------------------

type SocketLike = net.Socket | tls.TLSSocket;

type LogicalLine = { text: string; literals: Buffer[] };

function quoteImap(value: string): string {
  if (/[\r\n]/.test(value)) throw new Error("Invalid IMAP value");
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

class ImapSession {
  private socket: SocketLike;
  private buffer: Buffer = Buffer.alloc(0);
  private waiters: Array<() => void> = [];
  private closedError: Error | null = null;
  private tagCounter = 0;
  private onDataHandler: (chunk: Buffer) => void;
  private onErrorHandler: (err: Error) => void;
  private onCloseHandler: () => void;

  constructor(socket: SocketLike) {
    this.socket = socket;
    this.onDataHandler = (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.wake();
    };
    this.onErrorHandler = (err: Error) => {
      this.closedError = err;
      this.wake();
    };
    this.onCloseHandler = () => {
      this.closedError ??= new Error("IMAP connection closed unexpectedly");
      this.wake();
    };
    socket.on("data", this.onDataHandler);
    socket.on("error", this.onErrorHandler);
    socket.on("close", this.onCloseHandler);
  }

  detach(): void {
    this.socket.off("data", this.onDataHandler);
    this.socket.off("error", this.onErrorHandler);
    this.socket.off("close", this.onCloseHandler);
  }

  private wake(): void {
    const pending = this.waiters;
    this.waiters = [];
    for (const resolve of pending) resolve();
  }

  private async waitForData(): Promise<void> {
    if (this.closedError) throw this.closedError;
    await new Promise<void>((resolve) => this.waiters.push(resolve));
    if (this.closedError) throw this.closedError;
  }

  private async ensureBytes(count: number): Promise<void> {
    while (this.buffer.length < count) {
      if (this.closedError) throw this.closedError;
      await this.waitForData();
    }
  }

  private async readSegment(): Promise<Buffer> {
    for (;;) {
      const idx = this.buffer.indexOf("\r\n");
      if (idx !== -1) {
        const segment = this.buffer.subarray(0, idx);
        this.buffer = this.buffer.subarray(idx + 2);
        return segment;
      }
      if (this.closedError) throw this.closedError;
      await this.waitForData();
    }
  }

  async readLogicalLine(): Promise<LogicalLine> {
    let text = "";
    const literals: Buffer[] = [];
    for (;;) {
      const segmentBuffer = await this.readSegment();
      const segment = segmentBuffer.toString("latin1");
      const marker = segment.match(/\{(\d+)\+?\}$/);
      if (marker) {
        const size = Number(marker[1]);
        await this.ensureBytes(size);
        const literal = Buffer.from(this.buffer.subarray(0, size));
        this.buffer = this.buffer.subarray(size);
        text +=
          segment.slice(0, segment.length - marker[0].length) +
          `\u0000LIT${literals.length}\u0000`;
        literals.push(literal);
        continue;
      }
      text += segment;
      break;
    }
    return { text, literals };
  }

  async command(
    command: string,
  ): Promise<{ lines: LogicalLine[]; status: string }> {
    this.tagCounter += 1;
    const tag = `A${String(this.tagCounter).padStart(4, "0")}`;
    this.socket.write(`${tag} ${command}\r\n`);
    const lines: LogicalLine[] = [];
    for (;;) {
      const line = await this.readLogicalLine();
      if (line.text.startsWith(`${tag} `)) {
        return { lines, status: line.text.slice(tag.length + 1).trim() };
      }
      lines.push(line);
    }
  }
}

function isOk(status: string): boolean {
  return /^OK\b/i.test(status.trim());
}

function statusDetail(status: string): string {
  return status.replace(/\s+/g, " ").trim().slice(0, 250);
}

function connectSocket(config: ImapConfig): Promise<SocketLike> {
  return new Promise((resolve, reject) => {
    const socket = config.secure
      ? tls.connect({
          host: config.host,
          port: config.port,
          servername: net.isIP(config.host) ? undefined : config.host,
        })
      : net.connect({ host: config.host, port: config.port });
    const timer = setTimeout(() => {
      socket.destroy(new Error("IMAP timed out"));
    }, config.timeoutMs);
    const finish = () => clearTimeout(timer);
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
    socket.setTimeout(config.timeoutMs, () => {
      socket.destroy(new Error("IMAP timed out"));
    });
  });
}

function upgradeToTls(plain: net.Socket, host: string): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const tlsSocket = tls.connect({
      socket: plain,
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

async function withImapSession<T>(
  config: ImapConfig,
  run: (session: ImapSession) => Promise<T>,
): Promise<T> {
  let socket: SocketLike | null = await connectSocket(config);
  let session = new ImapSession(socket);
  try {
    const greeting = await session.readLogicalLine();
    if (!/^\*\s+(OK|PREAUTH)\b/i.test(greeting.text)) {
      throw new Error(`IMAP greeting failed: ${greeting.text.slice(0, 200)}`);
    }
    if (!config.secure) {
      const caps = await session.command("CAPABILITY");
      const capText = [
        caps.status,
        ...caps.lines.map((l) => l.text),
      ]
        .join(" ")
        .toUpperCase();
      if (capText.includes("STARTTLS")) {
        const startTls = await session.command("STARTTLS");
        if (!isOk(startTls.status)) {
          throw new Error(`IMAP STARTTLS failed: ${statusDetail(startTls.status)}`);
        }
        session.detach();
        const tlsSocket = await upgradeToTls(socket as net.Socket, config.host);
        socket = tlsSocket;
        session = new ImapSession(tlsSocket);
      } else if (config.requireTls) {
        throw new Error(
          "IMAP server does not offer STARTTLS (use implicit TLS on port 993, or IMAP_ALLOW_INSECURE=true for local servers only)",
        );
      }
    }
    const login = await session.command(
      `LOGIN ${quoteImap(config.user)} ${quoteImap(config.pass)}`,
    );
    if (!isOk(login.status)) {
      throw new Error(`IMAP login failed: ${statusDetail(login.status)}`);
    }
    const result = await run(session);
    try {
      await session.command("LOGOUT");
    } catch {
      // Delivery already succeeded; servers often close on LOGOUT.
    }
    return result;
  } finally {
    session.detach();
    socket?.destroy();
  }
}

function imapDate(date: Date): string {
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  return `${String(date.getUTCDate()).padStart(2, "0")}-${months[date.getUTCMonth()]}-${date.getUTCFullYear()}`;
}

function rawToGraphMessage(uid: string, raw: Buffer): GraphMessage {
  const parsed = parseRawMail(raw);
  return {
    id: uid,
    internetMessageId: parsed.messageId,
    conversationId: null,
    subject: parsed.subject,
    from: parsed.from
      ? {
          emailAddress: {
            address: parsed.from.address,
            name: parsed.from.name,
          },
        }
      : null,
    receivedDateTime: parsed.date ? parsed.date.toISOString() : null,
    body: {
      contentType: "text",
      content: parsed.text || "(empty message)",
    },
    bodyPreview: parsed.text.slice(0, 300),
    internetMessageHeaders: parsed.headers.map((h) => ({
      name: h.name,
      value: h.value,
    })),
    isDraft: false,
  };
}

/**
 * Fetch recent inbox messages. `cursor` is the ISO timestamp of the previous
 * sync; the first sync looks back 48 hours. Unknown messages are deduplicated
 * downstream by UID, so a small overlap is harmless.
 */
export async function fetchImapMessages(
  config: ImapConfig,
  cursor: string | null,
): Promise<{ messages: GraphMessage[]; cursor: string }> {
  return withImapSession(config, async (session) => {
    const select = await session.command('SELECT "INBOX"');
    if (!isOk(select.status)) {
      throw new Error(`IMAP SELECT INBOX failed: ${statusDetail(select.status)}`);
    }
    const parsedCursor = cursor ? new Date(cursor) : null;
    const since =
      parsedCursor && !Number.isNaN(parsedCursor.getTime())
        ? new Date(parsedCursor.getTime() - 24 * 60 * 60_000)
        : new Date(Date.now() - 48 * 60 * 60_000);
    const search = await session.command(`UID SEARCH SINCE ${imapDate(since)}`);
    if (!isOk(search.status)) {
      throw new Error(`IMAP SEARCH failed: ${statusDetail(search.status)}`);
    }
    const uids: string[] = [];
    for (const line of search.lines) {
      const match = line.text.match(/^\*\s+SEARCH(?:\s+(.*))?$/i);
      if (!match) continue;
      for (const token of (match[1] ?? "").split(/\s+/)) {
        if (/^\d+$/.test(token)) uids.push(token);
      }
    }
    const selected = [...new Set(uids)]
      .sort((a, b) => Number(a) - Number(b))
      .slice(-40);

    const messages: GraphMessage[] = [];
    for (const uid of selected) {
      const fetched = await session.command(
        `UID FETCH ${uid} (UID BODY.PEEK[])`,
      );
      if (!isOk(fetched.status)) {
        throw new Error(`IMAP FETCH failed: ${statusDetail(fetched.status)}`);
      }
      const literalLine = fetched.lines.find((line) => line.literals.length > 0);
      if (!literalLine) continue;
      const raw = literalLine.literals[0];
      const uidMatch = literalLine.text.match(/\bUID\s+(\d+)/i);
      messages.push(rawToGraphMessage(uidMatch?.[1] ?? uid, raw));
    }
    return { messages, cursor: new Date().toISOString() };
  });
}

/** Verify IMAP credentials by logging in and selecting INBOX. */
export async function verifyImapConnection(config: ImapConfig): Promise<void> {
  await withImapSession(config, async (session) => {
    const select = await session.command('SELECT "INBOX"');
    if (!isOk(select.status)) {
      throw new Error(`IMAP SELECT INBOX failed: ${statusDetail(select.status)}`);
    }
  });
}
