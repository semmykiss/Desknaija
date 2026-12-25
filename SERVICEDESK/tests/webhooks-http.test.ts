/**
 * Phase 2b — signed outbound webhooks (live server).
 *
 * Opt-in: requires a running dev server, local database and migration 0011.
 * Run with `RBAC_E2E=1 npx vitest run tests/webhooks-http.test.ts`.
 *
 * A throwaway HTTP listener on 127.0.0.1 plays the customer endpoint, so the
 * signing, test delivery and cron dispatch paths are exercised end to end
 * (no real external network access is needed).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { Client } from "./http-client";
import { verifyWebhookSignature } from "@/lib/webhooks/signature";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

function readLocalEnv(name: string): string {
  if (process.env[name]) return process.env[name]!;
  try {
    const raw = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
    const line = raw.split(/\r?\n/).find((l) => l.trim().startsWith(`${name}=`));
    if (!line) return "";
    return line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "");
  } catch {
    return "";
  }
}

type Received = { path: string; headers: Record<string, string | string[] | undefined>; body: string };
const header = (r: Received, name: string): string => {
  const v = r.headers[name.toLowerCase()];
  return Array.isArray(v) ? v[0] : (v ?? "");
};

run("Phase 2b outbound webhooks (live server)", () => {
  const S: Record<string, any> = {};
  const received: Received[] = [];
  let server: Server;
  let receiverBase = "";
  let cronSecret = "";

  async function invite(owner: Client, input: { name: string; email: string; roleKey: string; scopeType: string; scopeId?: string | null }) {
    const res = await owner.post("/api/agents/invite", {
      name: input.name,
      email: input.email,
      roleKey: input.roleKey,
      scopeType: input.scopeType,
      scopeId: input.scopeId ?? null,
    });
    if (res.status !== 201 || !res.body?.link) throw new Error(`Invite failed (${res.status}): ${JSON.stringify(res.body)}`);
    const token = String(res.body.link).split("/invite/")[1];
    const client = new Client(input.name);
    const accept = await client.post(`/api/invite/${token}`, { name: input.name, password: PASSWORD });
    if (accept.status !== 201) throw new Error(`Invite accept failed (${accept.status}): ${JSON.stringify(accept.body)}`);
    await client.login(input.email, PASSWORD);
    return client;
  }

  beforeAll(async () => {
    cronSecret = readLocalEnv("CRON_SECRET");
    if (!cronSecret) throw new Error("CRON_SECRET must be set (in the environment or .env.local) for webhook cron tests");

    server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        const path = req.url ?? "";
        received.push({ path, headers: req.headers, body });
        if (path.startsWith("/flaky")) {
          res.statusCode = 503;
          res.setHeader("content-type", "text/plain");
          res.end("temporarily unavailable");
          return;
        }
        res.statusCode = 200;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: true }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    receiverBase = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    S.owner = new Client("wh-owner");
    const signup = await S.owner.post("/api/auth/signup", {
      company: `Webhooks ${suffix}`,
      name: "Webhooks Owner",
      email: email("owner"),
      password: PASSWORD,
    });
    expect(signup.status).toBe(201);
    await S.owner.login(email("owner"), PASSWORD);
    S.agent = await invite(S.owner, { name: "Agent", email: email("agent"), roleKey: "agent", scopeType: "tenant" });

    S.manager = await invite(S.owner, { name: "Manager", email: email("manager"), roleKey: "department_manager", scopeType: "tenant" });

    S.other = new Client("wh-other");
    const signupB = await S.other.post("/api/auth/signup", {
      company: `Other ${suffix}`,
      name: "Other Owner",
      email: email("other"),
      password: PASSWORD,
    });
    expect(signupB.status).toBe(201);
    await S.other.login(email("other"), PASSWORD);
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("enforces webhook permissions (tenant-scoped view-only for managers, none for agents)", async () => {
    expect((await S.agent.get("/api/manage/webhooks")).status).toBe(403);
    expect(
      (await S.agent.post("/api/manage/webhooks", {
        name: "Nope",
        url: `${receiverBase}/hook`,
        events: ["ticket.created"],
      })).status
    ).toBe(403);

    // Tenant-scoped department managers can read webhooks but cannot create them.
    const listM = await S.manager.get("/api/manage/webhooks");
    expect(listM.status).toBe(200);
    expect(listM.body.rows).toEqual([]);
    const createM = await S.manager.post("/api/manage/webhooks", {
      name: "Manager hook",
      url: `${receiverBase}/hook`,
      events: ["ticket.created"],
    });
    expect(createM.status).toBe(403);

    const ownerList = await S.owner.get("/api/manage/webhooks");
    expect(ownerList.status).toBe(200);
    expect(ownerList.body.rows).toEqual([]);
  });

  it("validates event subscriptions and URL safety", async () => {
    const post = (body: Record<string, unknown>) => S.owner.post("/api/manage/webhooks", body);

    expect((await post({ name: "Bad events", url: `${receiverBase}/hook`, events: ["ticket.hacked"] })).status).toBe(400);
    expect((await post({ name: "No events", url: `${receiverBase}/hook`, events: [] })).status).toBe(400);
    expect((await post({ name: "Missing events", url: `${receiverBase}/hook` })).status).toBe(400);
    expect((await post({ name: "X", url: `${receiverBase}/hook`, events: ["ticket.created"] })).status).toBe(400);
    expect((await post({ name: "Ftp scheme", url: "ftp://hooks.example.ng/x", events: ["*"] })).status).toBe(400);
    // Localhost hostnames and cloud metadata addresses are always refused.
    expect((await post({ name: "Localhost", url: "http://localhost:9999/hook", events: ["*"] })).status).toBe(400);
    expect((await post({ name: "Metadata", url: "https://169.254.169.254/latest/meta-data/", events: ["*"] })).status).toBe(400);
    expect((await post({ name: "Internal", url: "https://metadata.google.internal/x", events: ["*"] })).status).toBe(400);
    expect((await post({ name: "Creds", url: "https://user:pass@hooks.example.ng/x", events: ["*"] })).status).toBe(400);

    // Nothing was created by the rejected requests.
    expect((await S.owner.get("/api/manage/webhooks")).body.rows).toEqual([]);
  });

  it("creates a webhook, reveals the signing secret once, and never returns it afterwards", async () => {
    const before = received.length;
    const created = await S.owner.post("/api/manage/webhooks", {
      name: "CRM sync",
      description: "Ticket lifecycle → CRM",
      url: `${receiverBase}/hook`,
      events: ["ticket.created", "ticket.updated", "ticket.created"],
    });
    expect(created.status).toBe(201);
    S.webhookId = created.body.row.id;
    S.secret = created.body.secret;
    expect(S.secret).toMatch(/^whsec_[A-Za-z0-9_-]{20,}$/);
    expect(created.body.row.events).toEqual(["ticket.created", "ticket.updated"]);
    expect(created.body.row.status).toBe("active");
    expect(created.body.row.hasSecret).toBe(true);
    expect(JSON.stringify(created.body.row)).not.toContain(S.secret);
    // Creating does not deliver anything.
    expect(received.length).toBe(before);

    const list = await S.owner.get("/api/manage/webhooks");
    expect(list.status).toBe(200);
    expect(list.body.rows.map((r: any) => r.id)).toContain(S.webhookId);
    expect(JSON.stringify(list.body)).not.toContain(S.secret);
    expect(list.body.rows[0]).not.toHaveProperty("secret");

    const detail = await S.owner.get(`/api/manage/webhooks/${S.webhookId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.row.id).toBe(S.webhookId);
    expect(detail.body.deliveries).toEqual([]);
    expect(JSON.stringify(detail.body)).not.toContain(S.secret);

    const audit = await S.owner.get("/api/org/audit");
    expect(audit.status).toBe(200);
    const entries = (audit.body.entries ?? []) as any[];
    const createdEvent = entries.find((e) => e.action === "webhook.created" && e.entityId === S.webhookId);
    expect(createdEvent).toBeTruthy();
    expect(JSON.stringify(entries)).not.toContain(S.secret);
  });

  it("sends a signed webhook.test event and records the delivery", async () => {
    const before = received.length;
    const res = await S.owner.post(`/api/manage/webhooks/${S.webhookId}/test`);
    expect(res.status).toBe(200);
    const delivery = res.body.delivery;
    expect(delivery.status).toBe("success");
    expect(delivery.eventType).toBe("webhook.test");
    expect(delivery.responseStatus).toBe(200);
    expect(delivery.attempts).toBe(1);
    expect(delivery.maxAttempts).toBe(1);
    expect(delivery.deliveredAt).toBeTruthy();
    expect(typeof delivery.durationMs).toBe("number");

    expect(received.length).toBe(before + 1);
    const req = received[received.length - 1];
    expect(req.path).toBe("/hook");
    expect(header(req, "x-desknaija-event")).toBe("webhook.test");
    expect(header(req, "x-desknaija-delivery")).toBe(delivery.id);
    expect(header(req, "x-desknaija-attempt")).toBe("1");
    expect(header(req, "user-agent")).toContain("DeskNaija-Webhooks");
    const ts = header(req, "x-desknaija-timestamp");
    const sig = header(req, "x-desknaija-signature");
    expect(ts).toMatch(/^\d+$/);
    expect(sig).toMatch(/^sha256=[0-9a-f]{64}$/);

    // The HMAC covers "<timestamp>.<raw body>" and is verifiable by receivers.
    expect(verifyWebhookSignature({ secret: S.secret, timestamp: ts, body: req.body, signature: sig })).toBe(true);
    expect(verifyWebhookSignature({ secret: S.secret, timestamp: Number(ts) + 1, body: req.body, signature: sig })).toBe(false);
    expect(verifyWebhookSignature({ secret: S.secret, timestamp: ts, body: req.body + " ", signature: sig })).toBe(false);
    expect(verifyWebhookSignature({ secret: "whsec_wrong", timestamp: ts, body: req.body, signature: sig })).toBe(false);

    const body = JSON.parse(req.body);
    expect(body.type).toBe("webhook.test");
    expect(body.data.webhookId).toBe(S.webhookId);

    const deliveries = await S.owner.get(`/api/manage/webhooks/${S.webhookId}/deliveries`);
    expect(deliveries.status).toBe(200);
    expect(deliveries.body.rows.some((r: any) => r.id === delivery.id && r.status === "success")).toBe(true);
  });

  it("enqueues ticket events and delivers them through the cron dispatcher", async () => {
    const ticket = await S.owner.post("/api/tickets", { subject: "Webhook ticket", body: "Please call me" });
    expect(ticket.status).toBe(201);
    S.ticketId = ticket.body.ticket.id;

    // The event is queued (pending), not sent inline with the ticket request.
    const pendingDetail = await S.owner.get(`/api/manage/webhooks/${S.webhookId}`);
    const pending = (pendingDetail.body.deliveries ?? []).find((d: any) => d.eventType === "ticket.created");
    expect(pending).toBeTruthy();
    expect(pending.status).toBe("pending");
    expect(pending.attempts).toBe(0);
    expect(pending.nextAttemptAt).toBeTruthy();
    expect(received.filter((r) => r.body.includes('"ticket.created"') && r.body.includes(S.ticketId))).toHaveLength(0);

    // Cron dispatches due deliveries when presented with CRON_SECRET.
    const before = received.length;
    const scheduled = await fetch(`${S.owner.base}/api/cron/webhooks`, {
      method: "POST",
      headers: { "x-cron-secret": cronSecret },
    });
    expect(scheduled.status).toBe(200);
    const summary = await scheduled.json();
    expect(summary.ok).toBe(true);
    expect(summary.attempted).toBeGreaterThanOrEqual(1);
    expect(summary.succeeded).toBeGreaterThanOrEqual(1);
    expect(summary.failed).toBe(0);

    expect(received.length).toBe(before + 1);
    const req = received[received.length - 1];
    expect(header(req, "x-desknaija-event")).toBe("ticket.created");
    expect(header(req, "x-desknaija-delivery")).toBe(pending.id);
    expect(
      verifyWebhookSignature({
        secret: S.secret,
        timestamp: header(req, "x-desknaija-timestamp"),
        body: req.body,
        signature: header(req, "x-desknaija-signature"),
      })
    ).toBe(true);
    const payload = JSON.parse(req.body);
    expect(payload.id).toBeTruthy();
    expect(payload.type).toBe("ticket.created");
    expect(payload.data.ticket.id).toBe(S.ticketId);
    expect(payload.data.ticket.subject).toBe("Webhook ticket");
    expect(payload.data.ticket.number).toBeGreaterThan(0);
    expect(payload.data.event.type).toBe("created");
    expect(received.filter((r) => header(r, "x-desknaija-delivery") === pending.id)).toHaveLength(1);

    // The delivery is now terminal and is not sent twice.
    const doneDetail = await S.owner.get(`/api/manage/webhooks/${S.webhookId}`);
    const done = (doneDetail.body.deliveries ?? []).find((d: any) => d.id === pending.id);
    expect(done.status).toBe("success");
    expect(done.attempts).toBe(1);
    expect(done.responseStatus).toBe(200);
    expect(done.deliveredAt).toBeTruthy();

    const secondRun = await fetch(`${S.owner.base}/api/cron/webhooks`, {
      method: "POST",
      headers: { authorization: `Bearer ${cronSecret}` },
    });
    expect(secondRun.status).toBe(200);
    // The already-delivered event is not attempted again.
    expect(received.filter((r) => header(r, "x-desknaija-delivery") === pending.id)).toHaveLength(1);
    const afterSecond = await S.owner.get(`/api/manage/webhooks/${S.webhookId}`);
    const doneAgain = (afterSecond.body.deliveries ?? []).find((d: any) => d.id === pending.id);
    expect(doneAgain.attempts).toBe(1);
  });

  it("records failed deliveries as retrying with backoff, and never retries test events", async () => {
    const created = await S.owner.post("/api/manage/webhooks", {
      name: "Flaky endpoint",
      url: `${receiverBase}/flaky`,
      events: ["ticket.updated"],
    });
    expect(created.status).toBe(201);
    S.flakyId = created.body.row.id;

    // A staff update fires ticket.updated → queued for the flaky webhook only.
    const patched = await S.owner.patch(`/api/tickets/${S.ticketId}`, { priority: "high" });
    expect(patched.status).toBe(200);

    const before = received.filter((r) => r.path === "/flaky").length;
    const runCron = async () => {
      const res = await fetch(`${S.owner.base}/api/cron/webhooks`, {
        method: "POST",
        headers: { "x-cron-secret": cronSecret },
      });
      expect(res.status).toBe(200);
      return res.json();
    };

    const startedAt = Date.now();
    const first = await runCron();
    expect(first.attempted).toBeGreaterThanOrEqual(1);
    expect(first.retrying).toBeGreaterThanOrEqual(1);
    expect(received.filter((r) => r.path === "/flaky").length).toBe(before + 1);
    // The success-path webhook (subscribed only to created/updated… updated is
    // also a success for /hook, so check the flaky delivery explicitly).
    const detail = await S.owner.get(`/api/manage/webhooks/${S.flakyId}`);
    const delivery = (detail.body.deliveries ?? []).find((d: any) => d.eventType === "ticket.updated");
    expect(delivery).toBeTruthy();
    expect(delivery.status).toBe("retrying");
    expect(delivery.attempts).toBe(1);
    expect(delivery.maxAttempts).toBe(6);
    expect(delivery.error).toBe("HTTP 503");
    expect(delivery.responseStatus).toBe(503);
    expect(delivery.responseBody).toBe("temporarily unavailable");
    expect(delivery.deliveredAt).toBeNull();
    // Backoff after the first failure is 60 seconds.
    const nextAt = new Date(delivery.nextAttemptAt).getTime();
    expect(nextAt).toBeGreaterThanOrEqual(startedAt + 55_000);
    expect(nextAt).toBeLessThanOrEqual(Date.now() + 65_000);

    // Not due yet: an immediate second run does not resend this delivery.
    await runCron();
    expect(received.filter((r) => r.path === "/flaky").length).toBe(before + 1);
    const notDue = await S.owner.get(`/api/manage/webhooks/${S.flakyId}`);
    const notDueDelivery = (notDue.body.deliveries ?? []).find((d: any) => d.id === delivery.id);
    expect(notDueDelivery.attempts).toBe(1);

    // Manual test events get a single attempt; failures are terminal.
    const test = await S.owner.post(`/api/manage/webhooks/${S.flakyId}/test`);
    expect(test.status).toBe(200);
    expect(test.body.delivery.status).toBe("failed");
    expect(test.body.delivery.attempts).toBe(1);
    expect(test.body.delivery.maxAttempts).toBe(1);
    expect(test.body.delivery.error).toBe("HTTP 503");

    // Disabling is soft and stops the webhook from being triggered further.
    const disabled = await S.owner.del(`/api/manage/webhooks/${S.flakyId}`);
    expect(disabled.status).toBe(200);
    expect(disabled.body.row.status).toBe("disabled");
    expect((await S.owner.post(`/api/manage/webhooks/${S.flakyId}/test`)).status).toBe(400);
    // History is retained after disabling.
    const afterDisable = await S.owner.get(`/api/manage/webhooks/${S.flakyId}`);
    expect(afterDisable.status).toBe(200);
    expect(afterDisable.body.deliveries.length).toBeGreaterThanOrEqual(2);
  });

  it("rotates the signing secret without exposing it", async () => {
    // Re-enable the primary webhook if it was left active and rotate its secret.
    const rotated = await S.owner.post(`/api/manage/webhooks/${S.webhookId}/rotate-secret`);
    expect(rotated.status).toBe(200);
    const newSecret = rotated.body.secret;
    expect(newSecret).toMatch(/^whsec_/);
    expect(newSecret).not.toBe(S.secret);
    expect(rotated.body.row.hasSecret).toBe(true);
    expect(JSON.stringify(rotated.body.row)).not.toContain(newSecret);
    expect(JSON.stringify((await S.owner.get("/api/manage/webhooks")).body)).not.toContain(newSecret);

    const before = received.length;
    const test = await S.owner.post(`/api/manage/webhooks/${S.webhookId}/test`);
    expect(test.status).toBe(200);
    expect(test.body.delivery.status).toBe("success");
    const req = received[before];
    const ts = header(req, "x-desknaija-timestamp");
    const sig = header(req, "x-desknaija-signature");
    expect(verifyWebhookSignature({ secret: newSecret, timestamp: ts, body: req.body, signature: sig })).toBe(true);
    expect(verifyWebhookSignature({ secret: S.secret, timestamp: ts, body: req.body, signature: sig })).toBe(false);

    const audit = await S.owner.get("/api/org/audit");
    const entries = (audit.body.entries ?? []) as any[];
    expect(entries.some((e) => e.action === "webhook.secret_rotated" && e.entityId === S.webhookId)).toBe(true);
    expect(entries.some((e) => e.action === "webhook.disabled" && e.entityId === S.flakyId)).toBe(true);
    expect(entries.some((e) => e.action === "webhook.tested" && e.entityId === S.webhookId)).toBe(true);
    expect(JSON.stringify(entries)).not.toContain(newSecret);
  });

  it("protects the cron route, isolates tenants and honours the feature flag", async () => {
    // Unauthenticated → 401, signed-in workspace owner (not platform admin) → 403.
    const anon = await fetch(`${S.owner.base}/api/cron/webhooks`, { method: "POST" });
    expect(anon.status).toBe(401);
    expect((await S.owner.post("/api/cron/webhooks", {})).status).toBe(403);

    // Tenant B cannot see or touch tenant A's webhooks.
    expect((await S.other.get("/api/manage/webhooks")).body.rows).toEqual([]);
    expect((await S.other.get(`/api/manage/webhooks/${S.webhookId}`)).status).toBe(404);
    expect((await S.other.get(`/api/manage/webhooks/${S.webhookId}/deliveries`)).status).toBe(404);
    expect((await S.other.patch(`/api/manage/webhooks/${S.webhookId}`, { name: "Hacked" })).status).toBe(404);
    expect((await S.other.del(`/api/manage/webhooks/${S.webhookId}`)).status).toBe(404);
    expect((await S.other.post(`/api/manage/webhooks/${S.webhookId}/rotate-secret`)).status).toBe(404);
    expect((await S.other.post(`/api/manage/webhooks/${S.webhookId}/test`)).status).toBe(404);

    // Tenant B can create its own webhook (new signups enable the flag).
    const ownB = await S.other.post("/api/manage/webhooks", {
      name: "B hook",
      url: `${receiverBase}/hook`,
      events: ["*"],
    });
    expect(ownB.status).toBe(201);
    S.otherWebhookId = ownB.body.row.id;

    // Tenant isolation of delivery: events in tenant A never enqueue for B.
    const detailB = await S.other.get(`/api/manage/webhooks/${S.otherWebhookId}`);
    expect(detailB.body.deliveries).toEqual([]);

    // Feature-flag rollback: new/changed configuration is refused, data stays readable.
    await S.other.patch("/api/settings", { features: { webhooks: false } });
    expect(
      (await S.other.post("/api/manage/webhooks", {
        name: "Blocked",
        url: `${receiverBase}/hook`,
        events: ["ticket.created"],
      })).status
    ).toBe(403);
    expect((await S.other.get("/api/manage/webhooks")).status).toBe(200);
    expect((await S.other.post(`/api/manage/webhooks/${S.otherWebhookId}/test`)).status).toBe(403);
    expect((await S.other.post(`/api/manage/webhooks/${S.otherWebhookId}/rotate-secret`)).status).toBe(403);
  });
});
