/**
 * Generic SMTP delivery unit tests (no database, local in-process SMTP mock).
 * Covers env config validation, MIME building/dot-stuffing and the real wire
 * protocol: EHLO, AUTH PLAIN/LOGIN, MAIL/RCPT/DATA and TLS enforcement.
 */
import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildSmtpMessage,
  dotStuff,
  isSmtpConfigured,
  resolveSmtpConfig,
  resolveSmtpConnectionConfig,
  sendSmtpMail,
  type SmtpConfig,
} from "@/lib/email-smtp";

const ENV = {
  SMTP_HOST: "smtp.zeptomail.com",
  SMTP_PORT: "587",
  SMTP_USER: "emailapikey",
  SMTP_PASS: "send-mail-token",
};

function configFrom(env: Record<string, string | undefined>): SmtpConfig {
  const resolved = resolveSmtpConfig(env);
  if (!resolved.config) throw new Error(resolved.error ?? "SMTP config missing");
  return resolved.config;
}

describe("resolveSmtpConfig", () => {
  it("is unconfigured when no SMTP variables are present", () => {
    expect(resolveSmtpConfig({})).toEqual({ configured: false, config: null, error: null });
    expect(isSmtpConfigured({})).toBe(false);
  });

  it("resolves a ZeptoMail-style STARTTLS setup with secure defaults", () => {
    const resolved = resolveSmtpConfig(ENV);
    expect(resolved.error).toBeNull();
    expect(resolved.configured).toBe(true);
    expect(resolved.config).toEqual({
      host: "smtp.zeptomail.com",
      port: 587,
      secure: false,
      user: "emailapikey",
      pass: "send-mail-token",
      requireTls: true,
      timeoutMs: 15000,
    });
    expect(isSmtpConfigured(ENV)).toBe(true);
  });

  it("supports an unauthenticated local relay and port 465 implicit TLS", () => {
    expect(configFrom({ SMTP_HOST: "127.0.0.1", SMTP_PORT: "2525" })).toMatchObject({
      host: "127.0.0.1",
      port: 2525,
      secure: false,
      user: "",
      pass: "",
      requireTls: true,
    });
    expect(configFrom({ SMTP_HOST: "smtp.example.test", SMTP_PORT: "465" }).secure).toBe(true);
    expect(configFrom({ SMTP_HOST: "smtp.example.test" }).port).toBe(587);
  });

  it("honours explicit TLS, insecure-relay and timeout overrides", () => {
    expect(
      configFrom({
        ...ENV,
        SMTP_SECURE: "true",
        SMTP_ALLOW_INSECURE: "true",
        SMTP_TIMEOUT_MS: "5000",
      })
    ).toMatchObject({ secure: true, requireTls: false, timeoutMs: 5000 });
    expect(configFrom({ SMTP_HOST: "smtp.example.test", SMTP_PORT: "465", SMTP_SECURE: "false" }).secure).toBe(false);
  });

  it("reports clear errors for partial or invalid configuration", () => {
    expect(resolveSmtpConfig({ SMTP_USER: "emailapikey" }).error).toMatch(/SMTP_HOST/);
    expect(resolveSmtpConfig({ SMTP_HOST: "smtp.example.test", SMTP_USER: "only-user" }).error).toMatch(
      /SMTP_USER and SMTP_PASS/
    );
    expect(resolveSmtpConfig({ SMTP_HOST: "smtp.example.test", SMTP_PASS: "only-pass" }).error).toMatch(
      /SMTP_USER and SMTP_PASS/
    );
    expect(resolveSmtpConfig({ SMTP_HOST: "smtp.example.test", SMTP_PORT: "0" }).error).toMatch(/SMTP_PORT/);
    expect(resolveSmtpConfig({ SMTP_HOST: "smtp.example.test", SMTP_PORT: "abc" }).error).toMatch(/SMTP_PORT/);
    expect(resolveSmtpConfig({ SMTP_HOST: "smtp.example.test", SMTP_PORT: "70000" }).error).toMatch(/SMTP_PORT/);
    expect(resolveSmtpConfig({ SMTP_HOST: "smtp.example.test", SMTP_TIMEOUT_MS: "-5" }).error).toMatch(
      /SMTP_TIMEOUT_MS/
    );
    expect(isSmtpConfigured({ SMTP_HOST: "smtp.example.test", SMTP_USER: "only-user" })).toBe(false);
  });
});

describe("resolveSmtpConnectionConfig (workspace channel)", () => {
  const baseConfig = {
    host: "SMTP.ZeptoMail.com",
    port: 587,
    secure: false,
    username: "emailapikey",
  };

  it("resolves an authenticated ZeptoMail-style workspace connection", () => {
    const resolved = resolveSmtpConnectionConfig(baseConfig, "send-mail-token", {});
    expect(resolved.error).toBeNull();
    expect(resolved.configured).toBe(true);
    expect(resolved.config).toEqual({
      host: "smtp.zeptomail.com",
      port: 587,
      secure: false,
      user: "emailapikey",
      pass: "send-mail-token",
      requireTls: true,
      timeoutMs: 15000,
    });
  });

  it("defaults port/secure and allows an unauthenticated relay", () => {
    expect(resolveSmtpConnectionConfig({ host: "relay.local" }, null, {}).config).toMatchObject({
      port: 587,
      secure: false,
      user: "",
      pass: "",
    });
    expect(resolveSmtpConnectionConfig({ host: "relay.local", port: 465 }, "", {}).config).toMatchObject({
      port: 465,
      secure: true,
    });
    expect(resolveSmtpConnectionConfig({ host: "relay.local", port: 465, secure: false }, null, {}).config?.secure).toBe(
      false
    );
  });

  it("only relaxes STARTTLS or timeout through deployment env", () => {
    const insecure = resolveSmtpConnectionConfig(baseConfig, "send-mail-token", {
      SMTP_ALLOW_INSECURE: "true",
      SMTP_TIMEOUT_MS: "2500",
    });
    expect(insecure.config).toMatchObject({ requireTls: false, timeoutMs: 2500 });
  });

  it("rejects missing host, bad ports, scheme hosts and mismatched credentials", () => {
    expect(resolveSmtpConnectionConfig({}, null, {}).error).toMatch(/host is required/);
    expect(resolveSmtpConnectionConfig({ host: "https://smtp.example.test" }, null, {}).error).toMatch(/valid SMTP host/);
    expect(resolveSmtpConnectionConfig({ host: "smtp.example.test", port: 0 }, null, {}).error).toMatch(/SMTP_PORT/);
    expect(resolveSmtpConnectionConfig({ host: "smtp.example.test", port: 70000 }, null, {}).error).toMatch(/SMTP_PORT/);
    expect(resolveSmtpConnectionConfig({ host: "smtp.example.test", username: "user" }, null, {}).error).toMatch(
      /both the SMTP username and password/
    );
    expect(resolveSmtpConnectionConfig({ host: "smtp.example.test" }, "pass", {}).error).toMatch(
      /both the SMTP username and password/
    );
    expect(resolveSmtpConnectionConfig(baseConfig, "token", { SMTP_TIMEOUT_MS: "nope" }).error).toMatch(
      /SMTP_TIMEOUT_MS/
    );
  });
});

describe("buildSmtpMessage and dotStuff", () => {
  const base = {
    from: "Acme Support <support@acme.ng>",
    to: "Ada Lovelace <ada@example.test>",
    subject: "Your ticket was updated",
    text: "Hello Ada,\nThis is plain text.",
    html: "<p>Hello Ada,</p><p>This is <b>HTML</b>.</p>",
    replyTo: "help@acme.ng",
  };

  it("builds a multipart/alternative message with safe CRLF headers and envelope addresses", () => {
    const built = buildSmtpMessage({ ...base, date: new Date("2026-01-02T03:04:05Z") });
    expect(built.envelopeFrom).toBe("support@acme.ng");
    expect(built.envelopeTo).toBe("ada@example.test");
    expect(built.messageId).toMatch(/^<[0-9a-f-]+@acme\.ng>$/);
    expect(built.raw).toContain("From: Acme Support <support@acme.ng>\r\n");
    expect(built.raw).toContain("To: Ada Lovelace <ada@example.test>\r\n");
    expect(built.raw).toContain("Reply-To: help@acme.ng\r\n");
    expect(built.raw).toContain("Subject: Your ticket was updated\r\n");
    expect(built.raw).toContain("Message-ID: " + built.messageId + "\r\n");
    expect(built.raw).toContain("MIME-Version: 1.0\r\n");
    expect(built.raw).toContain('Content-Type: multipart/alternative; boundary="');
    // No bare LF or CR anywhere, only CRLF pairs.
    expect(built.raw.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    expect(built.raw.endsWith("\r\n")).toBe(true);
  });

  it("base64-encodes both plain and HTML alternatives so they decode back exactly", () => {
    const built = buildSmtpMessage(base);
    const plain = built.raw.match(/Content-Type: text\/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n([\s\S]*?)\r\n--/);
    const html = built.raw.match(/Content-Type: text\/html; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n([\s\S]*?)\r\n--/);
    expect(plain).toBeTruthy();
    expect(html).toBeTruthy();
    const decode = (s: string) => Buffer.from(s.replace(/\r\n/g, ""), "base64").toString("utf8");
    expect(decode(plain![1])).toBe(base.text);
    expect(decode(html![1])).toBe(base.html);
  });

  it("encodes non-ASCII subjects and strips header injection attempts", () => {
    const built = buildSmtpMessage({
      ...base,
      subject: "Réponse à votre demande\r\nBcc: evil@example.test",
    });
    const subjectLine = built.raw.split("\r\n").find((line) => line.startsWith("Subject:"))!;
    expect(subjectLine).toMatch(/^Subject: =\?UTF-8\?B\?/);
    const token = subjectLine.replace(/^Subject: =\?UTF-8\?B\?/, "").replace(/\?=$/, "");
    expect(Buffer.from(token, "base64").toString("utf8")).toBe("Réponse à votre demande Bcc: evil@example.test");
    expect(built.raw).not.toContain("\r\nBcc:");
  });

  it("includes threading headers and honours a supplied Message-ID", () => {
    const built = buildSmtpMessage({
      ...base,
      messageId: "<custom@acme.ng>",
      inReplyTo: "<parent@acme.ng>",
      references: ["<parent@acme.ng>", "<root@acme.ng>"],
    });
    expect(built.messageId).toBe("<custom@acme.ng>");
    expect(built.raw).toContain("Message-ID: <custom@acme.ng>\r\n");
    expect(built.raw).toContain("In-Reply-To: <parent@acme.ng>\r\n");
    expect(built.raw).toContain("References: <parent@acme.ng> <root@acme.ng>\r\n");
  });

  it("rejects malformed envelope addresses", () => {
    expect(() => buildSmtpMessage({ ...base, from: "not-an-email" })).toThrow(/Invalid email address/);
    expect(() => buildSmtpMessage({ ...base, to: "Ada <nope>" })).toThrow(/Invalid email address/);
  });

  it("adds a Cc header and every recipient to the envelope for Reply All", () => {
    const built = buildSmtpMessage({
      ...base,
      cc: ["boss@acme.ng", "ops@acme.ng", "ada@example.test"],
    });
    expect(built.raw).toContain("Cc: boss@acme.ng, ops@acme.ng\r\n");
    expect(built.envelopeTo).toBe("ada@example.test");
    // The requester address repeated in Cc is dropped, not duplicated.
    expect(built.envelopeRecipients).toEqual(["ada@example.test", "boss@acme.ng", "ops@acme.ng"]);
  });

  it("omits the Cc header when there are no cc addresses", () => {
    const built = buildSmtpMessage(base);
    expect(built.raw).not.toContain("\r\nCc:");
    expect(built.envelopeRecipients).toEqual(["ada@example.test"]);
  });

  it("dot-stuffs lines beginning with a dot and appends the DATA terminator", () => {
    expect(dotStuff("one\n.two\n..three")).toBe("one\r\n..two\r\n...three\r\n.\r\n");
    expect(dotStuff("already\r\n.\r\n")).toBe("already\r\n..\r\n.\r\n");
  });
});

// ---------------------------------------------------------------------------
// Local mock SMTP server
// ---------------------------------------------------------------------------

type MockSmtpState = {
  commands: string[];
  auth: string[];
  mailFrom: string | null;
  rcptTo: string[];
  data: string;
  authenticated: boolean;
};

type MockSmtpOptions = {
  auth?: Array<"PLAIN" | "LOGIN"> | "none";
  rejectRcpt?: boolean;
};

async function startMockSmtp(options: MockSmtpOptions = {}) {
  const state: MockSmtpState = {
    commands: [],
    auth: [],
    mailFrom: null,
    rcptTo: [],
    data: "",
    authenticated: false,
  };
  const mechanisms = options.auth === "none" ? [] : options.auth ?? ["PLAIN", "LOGIN"];

  const server = net.createServer((socket) => {
    let buffer = "";
    let mode: "command" | "data" | "auth-user" | "auth-pass" = "command";
    let inData: string[] = [];
    let loginStep: "user" | "pass" = "user";
    socket.write("220 mock.smtp ESMTP ready\r\n");

    const respond = (line: string) => socket.write(`${line}\r\n`);

    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      let index = buffer.indexOf("\n");
      while (index !== -1) {
        const line = buffer.slice(0, index).replace(/\r$/, "");
        buffer = buffer.slice(index + 1);
        index = buffer.indexOf("\n");

        if (mode === "data") {
          if (line === ".") {
            state.data = inData.join("\r\n");
            inData = [];
            mode = "command";
            respond("250 2.0.0 queued as mock");
          } else {
            inData.push(line);
          }
          continue;
        }

        if (mode === "auth-user" || mode === "auth-pass") {
          state.auth.push(line);
          if (line === Buffer.from("emailapikey").toString("base64")) {
            loginStep = "pass";
            respond("334 UGFzc3dvcmQ6");
          } else if (line === Buffer.from("send-mail-token").toString("base64")) {
            state.authenticated = true;
            mode = "command";
            respond("235 2.7.0 authenticated");
          } else {
            respond("535 5.7.8 authentication failed");
            mode = "command";
          }
          continue;
        }

        state.commands.push(line);
        const upper = line.toUpperCase();
        if (upper.startsWith("EHLO ") || upper.startsWith("HELO ")) {
          const caps = ["250-mock.smtp"];
          if (mechanisms.length) caps.push(`250-AUTH ${mechanisms.join(" ")}`);
          caps.push("250 OK");
          for (const cap of caps) respond(cap);
        } else if (upper.startsWith("AUTH PLAIN ")) {
          state.auth.push(line.slice("AUTH PLAIN ".length));
          const decoded = Buffer.from(line.slice("AUTH PLAIN ".length), "base64").toString("utf8");
          if (decoded === "\0emailapikey\0send-mail-token") {
            state.authenticated = true;
            respond("235 2.7.0 authenticated");
          } else {
            respond("535 5.7.8 authentication failed");
          }
        } else if (upper === "AUTH LOGIN") {
          mode = "auth-user";
          respond("334 VXNlcm5hbWU6");
        } else if (upper.startsWith("MAIL FROM:")) {
          state.mailFrom = line.slice("MAIL FROM:".length).trim();
          respond("250 2.1.0 sender ok");
        } else if (upper.startsWith("RCPT TO:")) {
          if (options.rejectRcpt) {
            respond("550 5.1.1 mailbox unavailable");
          } else {
            state.rcptTo.push(line.slice("RCPT TO:".length).trim());
            respond("250 2.1.5 recipient ok");
          }
        } else if (upper === "DATA") {
          mode = "data";
          respond("354 End data with <CR><LF>.<CR><LF>");
        } else if (upper === "QUIT") {
          respond("221 bye");
          socket.end();
        } else {
          respond("502 command not implemented");
        }
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Mock SMTP did not bind");
  return {
    port: address.port,
    state,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const running: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (running.length) await running.pop()!();
});

function insecureConfig(port: number, extra: Partial<SmtpConfig> = {}): SmtpConfig {
  return {
    host: "127.0.0.1",
    port,
    secure: false,
    user: "emailapikey",
    pass: "send-mail-token",
    requireTls: false,
    timeoutMs: 4000,
    ...extra,
  };
}

const MESSAGE = {
  from: "Acme Support <support@acme.ng>",
  to: "ada@example.test",
  subject: "SMTP test",
  text: "Hello\n.leading dot line\nGoodbye",
  html: "<p>Hello</p>",
  replyTo: "help@acme.ng",
};

describe("sendSmtpMail against a local SMTP server", () => {
  it("authenticates with AUTH PLAIN and delivers a dot-stuffed message", async () => {
    const mock = await startMockSmtp({ auth: ["PLAIN"] });
    running.push(mock.close);
    const built = await sendSmtpMail(insecureConfig(mock.port), MESSAGE);

    expect(mock.state.authenticated).toBe(true);
    expect(mock.state.mailFrom).toBe("<support@acme.ng>");
    expect(mock.state.rcptTo).toEqual(["<ada@example.test>"]);
    expect(mock.state.commands.some((c) => c === "DATA")).toBe(true);
    expect(mock.state.commands.some((c) => /^QUIT/i.test(c))).toBe(true);
    // The server strips the terminator; the received MIME matches the built message.
    expect(mock.state.data).toBe(built.raw.replace(/\r\n$/, ""));
    expect(Buffer.from(mock.state.data.match(/Content-Transfer-Encoding: base64\r\n\r\n([\s\S]*?)\r\n--/)![1].replace(/\r\n/g, ""), "base64").toString("utf8")).toContain(".leading dot line");
    expect(mock.state.data).toContain("Message-ID: " + built.messageId);
    expect(mock.state.data).toContain("Reply-To: help@acme.ng");
  });

  it("falls back to AUTH LOGIN when PLAIN is not advertised", async () => {
    const mock = await startMockSmtp({ auth: ["LOGIN"] });
    running.push(mock.close);
    await sendSmtpMail(insecureConfig(mock.port), MESSAGE);
    expect(mock.state.authenticated).toBe(true);
    expect(mock.state.commands).toContain("AUTH LOGIN");
    expect(mock.state.auth).toEqual([
      Buffer.from("emailapikey").toString("base64"),
      Buffer.from("send-mail-token").toString("base64"),
    ]);
  });

  it("sends through an unauthenticated relay when no credentials are configured", async () => {
    const mock = await startMockSmtp({ auth: "none" });
    running.push(mock.close);
    await sendSmtpMail(insecureConfig(mock.port, { user: "", pass: "" }), MESSAGE);
    expect(mock.state.commands.some((c) => /^AUTH/i.test(c))).toBe(false);
    expect(mock.state.mailFrom).toBe("<support@acme.ng>");
    expect(mock.state.data).toContain("Subject: SMTP test");
  });

  it("refuses to send credentials or mail over plaintext unless TLS is explicitly relaxed", async () => {
    const mock = await startMockSmtp();
    running.push(mock.close);
    await expect(sendSmtpMail(insecureConfig(mock.port, { requireTls: true }), MESSAGE)).rejects.toThrow(
      /STARTTLS/
    );
    expect(mock.state.auth).toEqual([]);
    expect(mock.state.mailFrom).toBeNull();
  });

  it("reports RCPT rejection without exposing smtp credentials", async () => {
    const mock = await startMockSmtp({ rejectRcpt: true });
    running.push(mock.close);
    await expect(sendSmtpMail(insecureConfig(mock.port), MESSAGE)).rejects.toThrow(/RCPT TO failed \(550\)/);
    try {
      await sendSmtpMail(insecureConfig(mock.port), MESSAGE);
    } catch (error) {
      expect(String(error)).not.toContain("send-mail-token");
    }
  });

  it("rejects AUTH failures cleanly", async () => {
    const mock = await startMockSmtp();
    running.push(mock.close);
    await expect(sendSmtpMail(insecureConfig(mock.port, { pass: "wrong-token" }), MESSAGE)).rejects.toThrow(
      /AUTH PLAIN failed \(535\)/
    );
    expect(mock.state.mailFrom).toBeNull();
  });
});
