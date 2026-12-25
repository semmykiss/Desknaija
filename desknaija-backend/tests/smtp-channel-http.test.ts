/**
 * Workspace SMTP channel (live server).
 *
 * Opt-in: requires a running dev server and local database. Run with
 * `RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001 npx vitest run tests/smtp-channel-http.test.ts`.
 * The server under test must allow a local plaintext relay for this test:
 * start it with `SMTP_ALLOW_INSECURE=true` (never set in production).
 *
 * A real in-process mock SMTP server receives the test email, so the whole
 * connect -> encrypt -> resolve -> AUTH PLAIN -> DATA -> outbox path is
 * exercised without any external provider.
 */
import net from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;
const BASE = (process.env.RBAC_BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;
const SMTP_USER = "emailapikey";

type MockState = {
  authenticated: boolean;
  authOk: boolean;
  from: string | null;
  to: string[];
  data: string;
  commands: string[];
};

async function startMockSmtp(validPass: () => string) {
  const state: MockState = { authenticated: false, authOk: false, from: null, to: [], data: "", commands: [] };
  const server = net.createServer((socket) => {
    let buffer = "";
    let mode: "command" | "data" = "command";
    let lines: string[] = [];
    socket.write("220 mock.smtp ESMTP ready\r\n");
    const reply = (line: string) => socket.write(`${line}\r\n`);
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      let index = buffer.indexOf("\n");
      while (index !== -1) {
        const line = buffer.slice(0, index).replace(/\r$/, "");
        buffer = buffer.slice(index + 1);
        index = buffer.indexOf("\n");
        if (mode === "data") {
          if (line === ".") {
            state.data = lines.join("\r\n");
            lines = [];
            mode = "command";
            reply("250 2.0.0 queued as mock");
          } else {
            lines.push(line);
          }
          continue;
        }
        state.commands.push(line);
        const upper = line.toUpperCase();
        if (upper.startsWith("EHLO") || upper.startsWith("HELO")) {
          reply("250-mock.smtp");
          reply("250-AUTH PLAIN LOGIN");
          reply("250 OK");
        } else if (upper.startsWith("AUTH PLAIN ")) {
          const decoded = Buffer.from(line.slice("AUTH PLAIN ".length), "base64").toString("utf8");
          state.authOk = decoded === `\0${SMTP_USER}\0${validPass()}`;
          state.authenticated = state.authOk;
          reply(state.authOk ? "235 2.7.0 authenticated" : "535 5.7.8 authentication failed");
        } else if (upper === "AUTH LOGIN") {
          reply("334 VXNlcm5hbWU6");
        } else if (upper.startsWith("MAIL FROM:")) {
          if (!state.authenticated) {
            reply("530 5.7.0 authentication required");
          } else {
            state.from = line.slice("MAIL FROM:".length).trim();
            reply("250 2.1.0 sender ok");
          }
        } else if (upper.startsWith("RCPT TO:")) {
          state.to.push(line.slice("RCPT TO:".length).trim());
          reply("250 2.1.5 recipient ok");
        } else if (upper === "DATA") {
          mode = "data";
          reply("354 End data with <CR><LF>.<CR><LF>");
        } else if (upper === "QUIT") {
          reply("221 bye");
          socket.end();
        } else {
          reply("502 command not implemented");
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

run("workspace SMTP channel (live server)", () => {
  const S: Record<string, any> = {};
  const initialPass = `smtp-secret-${suffix}`;
  let validPass = initialPass;

  async function invite(owner: Client, input: { name: string; email: string; roleKey: string; scopeType: string }) {
    const res = await owner.post("/api/agents/invite", {
      name: input.name,
      email: input.email,
      roleKey: input.roleKey,
      scopeType: input.scopeType,
    });
    if (res.status !== 201 || !res.body?.link) throw new Error(`Invite failed (${res.status})`);
    const token = String(res.body.link).split("/invite/")[1];
    const client = new Client(input.name, BASE);
    const accept = await client.post(`/api/invite/${token}`, { name: input.name, password: PASSWORD });
    if (accept.status !== 201) throw new Error(`Invite accept failed (${accept.status})`);
    await client.login(input.email, PASSWORD);
    return client;
  }

  beforeAll(async () => {
    const mock = await startMockSmtp(() => validPass);
    S.mock = mock;

    S.owner = new Client("smtp-owner", BASE);
    const signup = await S.owner.post("/api/auth/signup", {
      company: `SMTP ${suffix}`,
      name: "SMTP Owner",
      email: email("owner"),
      password: PASSWORD,
    });
    expect(signup.status).toBe(201);
    await S.owner.login(email("owner"), PASSWORD);
    S.ownerEmail = email("owner");

    S.agent = await invite(S.owner, { name: "SMTP Agent", email: email("agent"), roleKey: "agent", scopeType: "tenant" });

    S.other = new Client("smtp-other", BASE);
    const signupB = await S.other.post("/api/auth/signup", {
      company: `Other SMTP ${suffix}`,
      name: "Other Owner",
      email: email("other"),
      password: PASSWORD,
    });
    expect(signupB.status).toBe(201);
    await S.other.login(email("other"), PASSWORD);
  });

  afterAll(async () => {
    if (S.mock) await S.mock.close();
  });

  it("enforces RBAC and validates SMTP connection input", async () => {
    expect((await S.agent.get("/api/manage/channels")).status).toBe(403);
    expect(
      (
        await S.agent.post("/api/manage/channels", {
          type: "smtp",
          name: "Nope",
          address: email("nope"),
          config: { host: "smtp.example.test" },
        })
      ).status
    ).toBe(403);

    const noHost = await S.owner.post("/api/manage/channels", {
      type: "smtp",
      name: "No host",
      address: email("nohost"),
      config: { host: "" },
    });
    expect(noHost.status).toBe(400);

    const badHost = await S.owner.post("/api/manage/channels", {
      type: "smtp",
      name: "Bad host",
      address: email("badhost"),
      config: { host: "https://smtp.example.test" },
    });
    expect(badHost.status).toBe(400);

    const missingPass = await S.owner.post("/api/manage/channels", {
      type: "smtp",
      name: "Missing password",
      address: email("nopass"),
      config: { host: "smtp.example.test", username: SMTP_USER },
    });
    expect(missingPass.status).toBe(400);

    const strayPass = await S.owner.post("/api/manage/channels", {
      type: "smtp",
      name: "Stray password",
      address: email("stray"),
      config: { host: "smtp.example.test" },
      secret: "unused-password",
    });
    expect(strayPass.status).toBe(400);
  });

  it("connects SMTP, encrypts the password and never returns it", async () => {
    const address = `support-${suffix}@naija.test`;
    const created = await S.owner.post("/api/manage/channels", {
      type: "smtp",
      name: "ZeptoMail SMTP",
      address,
      config: { host: "127.0.0.1", port: S.mock.port, secure: false, username: SMTP_USER },
      secret: initialPass,
    });
    expect(created.status).toBe(201);
    const row = created.body.row;
    S.channelId = row.id;
    expect(row.type).toBe("smtp");
    expect(row.address).toBe(address);
    expect(row.config).toEqual({ host: "127.0.0.1", port: S.mock.port, secure: false, username: SMTP_USER });
    expect(row.hasSecret).toBe(true);
    expect(row.credentialSource).toBe("connection");
    expect(JSON.stringify(created.body)).not.toContain(initialPass);
    expect(row).not.toHaveProperty("secret");

    const duplicate = await S.owner.post("/api/manage/channels", {
      type: "smtp",
      name: "Duplicate",
      address,
      config: { host: "smtp.example.test" },
    });
    expect(duplicate.status).toBe(409);

    const list = await S.owner.get("/api/manage/channels");
    expect(list.status).toBe(200);
    expect(list.body.rows.some((r: any) => r.id === S.channelId)).toBe(true);
    expect(JSON.stringify(list.body)).not.toContain(initialPass);

    const audit = await S.owner.get("/api/org/audit");
    expect(audit.status).toBe(200);
    expect(JSON.stringify(audit.body)).not.toContain(initialPass);
  });

  it("sends a real test email through the stored SMTP connection", async () => {
    S.mock.state.authenticated = false;
    S.mock.state.from = null;
    S.mock.state.to = [];
    S.mock.state.data = "";
    const res = await S.owner.post(`/api/manage/channels/${S.channelId}/test-email`);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.result).toMatchObject({
      outcome: "sent",
      provider: "smtp",
      to: S.ownerEmail,
      error: null,
    });
    expect(S.mock.state.authenticated).toBe(true);
    expect(S.mock.state.from).toBe(`<support-${suffix}@naija.test>`);
    expect(S.mock.state.to).toEqual([`<${S.ownerEmail}>`]);
    expect(S.mock.state.data).toContain("Subject: DeskNaija SMTP test - ZeptoMail SMTP");
    expect(S.mock.state.data).not.toContain(initialPass);

    const detail = await S.owner.get(`/api/manage/channels/${S.channelId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.row.lastError).toBeNull();
    expect(detail.body.row.lastSyncAt).toBeTruthy();
  });

  it("rotates the password, reports auth failures cleanly and edits config", async () => {
    const wrong = `wrong-${suffix}`;
    const rotated = await S.owner.patch(`/api/manage/channels/${S.channelId}`, { secret: wrong });
    expect(rotated.status).toBe(200);
    expect(JSON.stringify(rotated.body)).not.toContain(wrong);

    const failed = await S.owner.post(`/api/manage/channels/${S.channelId}/test-email`);
    expect(failed.status).toBe(502);
    expect(failed.body.ok).toBe(false);
    expect(failed.body.error).toMatch(/AUTH PLAIN failed \(535\)/);
    expect(JSON.stringify(failed.body)).not.toContain(wrong);

    const nextPass = `rotated-${suffix}`;
    validPass = nextPass;
    const fixed = await S.owner.patch(`/api/manage/channels/${S.channelId}`, { secret: nextPass });
    expect(fixed.status).toBe(200);

    const edited = await S.owner.patch(`/api/manage/channels/${S.channelId}`, {
      name: "ZeptoMail primary",
      address: `help-${suffix}@naija.test`,
      config: { host: "127.0.0.1", port: S.mock.port, secure: false, username: SMTP_USER },
    });
    expect(edited.status).toBe(200);
    expect(edited.body.row.name).toBe("ZeptoMail primary");
    expect(edited.body.row.address).toBe(`help-${suffix}@naija.test`);
    expect(JSON.stringify(edited.body)).not.toContain(nextPass);

    const sent = await S.owner.post(`/api/manage/channels/${S.channelId}/test-email`);
    expect(sent.status).toBe(200);
    expect(sent.body.result.outcome).toBe("sent");
    expect(S.mock.state.from).toBe(`<help-${suffix}@naija.test>`);

    const cleared = await S.owner.patch(`/api/manage/channels/${S.channelId}`, {
      clearSecret: true,
      config: { username: "" },
    });
    expect(cleared.status).toBe(200);
    expect(cleared.body.row.hasSecret).toBe(false);
  });

  it("isolates tenants, blocks disabled channels and refuses sync for SMTP", async () => {
    expect((await S.other.get(`/api/manage/channels/${S.channelId}`)).status).toBe(404);
    expect((await S.other.patch(`/api/manage/channels/${S.channelId}`, { name: "Hacked" })).status).toBe(404);
    expect((await S.other.post(`/api/manage/channels/${S.channelId}/test-email`)).status).toBe(404);

    const sync = await S.owner.post(`/api/manage/channels/${S.channelId}/sync`);
    expect(sync.status).toBe(400);
    expect(sync.body.error).toMatch(/Send test email/);

    const disabled = await S.owner.del(`/api/manage/channels/${S.channelId}`);
    expect(disabled.status).toBe(200);
    expect(disabled.body.row.status).toBe("disabled");
    const blocked = await S.owner.post(`/api/manage/channels/${S.channelId}/test-email`);
    expect(blocked.status).toBe(400);
    expect(blocked.body.error).toMatch(/disabled/i);

    const reenabled = await S.owner.patch(`/api/manage/channels/${S.channelId}`, { status: "active" });
    expect(reenabled.status).toBe(200);

    const deleted = await S.owner.del(`/api/manage/channels/${S.channelId}?permanent=1`);
    expect(deleted.status).toBe(200);
    expect(deleted.body.result).toMatchObject({ deleted: true, id: S.channelId });
    expect((await S.owner.get(`/api/manage/channels/${S.channelId}`)).status).toBe(404);
    const list = await S.owner.get("/api/manage/channels");
    expect(list.body.rows.map((r: any) => r.id)).not.toContain(S.channelId);
  });
});
