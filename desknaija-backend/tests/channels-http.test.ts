/**
 * Phase 2a — Microsoft Graph email channel (live server).
 *
 * Opt-in: requires a running dev server and local database. Run with
 * `RBAC_E2E=1 npx vitest run tests/channels-http.test.ts`.
 *
 * No live Microsoft 365 tenant is involved: these tests cover connection
 * CRUD, RBAC, secret handling, feature flag, webhook verification and
 * fail-closed sync behaviour. Graph HTTP itself is unit-tested with an
 * injected fetch in tests/channels.test.ts.
 */
import { describe, expect, it, beforeAll } from "vitest";
import { Client } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

run("Phase 2a Graph email channel (live server)", () => {
  const S: Record<string, any> = {};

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
    S.owner = new Client("ch-owner");
    const signup = await S.owner.post("/api/auth/signup", {
      company: `Channels ${suffix}`,
      name: "Channels Owner",
      email: email("owner"),
      password: PASSWORD,
    });
    expect(signup.status).toBe(201);
    await S.owner.login(email("owner"), PASSWORD);
    S.agent = await invite(S.owner, { name: "Agent", email: email("agent"), roleKey: "agent", scopeType: "tenant" });

    S.other = new Client("ch-other");
    const signupB = await S.other.post("/api/auth/signup", {
      company: `Other ${suffix}`,
      name: "Other Owner",
      email: email("other"),
      password: PASSWORD,
    });
    expect(signupB.status).toBe(201);
    await S.other.login(email("other"), PASSWORD);
  });

  it("connects a mailbox, stores the secret encrypted, and never returns it", async () => {
    const list = await S.owner.get("/api/manage/channels");
    expect(list.status).toBe(200);
    expect(list.body.rows).toEqual([]);

    // Agents have no channel permissions at all.
    expect((await S.agent.get("/api/manage/channels")).status).toBe(403);
    expect(
      (await S.agent.post("/api/manage/channels", { name: "Nope", address: `nope.${suffix}@example.ng` })).status
    ).toBe(403);

    const bad = await S.owner.post("/api/manage/channels", { name: "Bad", address: "not-an-email" });
    expect(bad.status).toBe(400);

    const secret = `graph-secret-${suffix}-ABCD`;
    const created = await S.owner.post("/api/manage/channels", {
      type: "email_graph",
      name: "Support inbox",
      address: `Support.${suffix}@Example.NG`,
      config: { tenantId: "tenant-abc", clientId: "client-abc" },
      secret,
    });
    expect(created.status).toBe(201);
    const row = created.body.row;
    S.channelId = row.id;
    S.clientState = row.clientState;
    expect(row.address).toBe(`support.${suffix}@example.ng`);
    expect(row.hasSecret).toBe(true);
    expect(row.credentialSource).toBe("connection");
    expect(row.status).toBe("active");
    expect(row.clientState).toBeTruthy();
    expect(JSON.stringify(created.body)).not.toContain(secret);
    expect(row).not.toHaveProperty("secret");
    expect(row.config).toEqual({ tenantId: "tenant-abc", clientId: "client-abc" });

    // A second connection for the same mailbox is rejected.
    const dup = await S.owner.post("/api/manage/channels", {
      name: "Duplicate",
      address: `support.${suffix}@example.ng`,
    });
    expect(dup.status).toBe(409);

    // Environment-credential connections can be saved without a secret.
    const envOnly = await S.owner.post("/api/manage/channels", {
      name: "Env mailbox",
      address: `env.${suffix}@example.ng`,
    });
    expect(envOnly.status).toBe(201);
    expect(envOnly.body.row.hasSecret).toBe(false);
    S.envChannelId = envOnly.body.row.id;

    const list2 = await S.owner.get("/api/manage/channels");
    expect(list2.status).toBe(200);
    expect(list2.body.rows.map((r: any) => r.id)).toContain(S.channelId);
    expect(JSON.stringify(list2.body)).not.toContain(secret);

    // Audit trail records the connection without any secret material.
    const audit = await S.owner.get("/api/org/audit");
    expect(audit.status).toBe(200);
    const events = (audit.body.entries ?? []) as any[];
    const createdEvent = events.find((e) => e.action === "channel.created" && e.entityId === S.channelId);
    expect(createdEvent).toBeTruthy();
    expect(JSON.stringify(createdEvent)).not.toContain(secret);
  });

  it("rotates, clears and disables a channel without deleting history", async () => {
    const rotated = await S.owner.patch(`/api/manage/channels/${S.channelId}`, {
      name: "Support inbox (primary)",
      secret: `rotated-secret-${suffix}`,
    });
    expect(rotated.status).toBe(200);
    expect(rotated.body.row.name).toBe("Support inbox (primary)");
    expect(rotated.body.row.hasSecret).toBe(true);
    expect(JSON.stringify(rotated.body)).not.toContain(`rotated-secret-${suffix}`);

    // Disabling via DELETE is a soft disable, not a hard delete.
    const disabled = await S.owner.del(`/api/manage/channels/${S.channelId}`);
    expect(disabled.status).toBe(200);
    expect(disabled.body.row.status).toBe("disabled");

    // A disabled channel refuses sync.
    const syncDisabled = await S.owner.post(`/api/manage/channels/${S.channelId}/sync`);
    expect(syncDisabled.status).toBe(400);

    // Re-enable and clear the stored secret (falls back to env, which is unset).
    const enabled = await S.owner.patch(`/api/manage/channels/${S.channelId}`, { status: "active" });
    expect(enabled.status).toBe(200);
    expect(enabled.body.row.status).toBe("active");
    const cleared = await S.owner.patch(`/api/manage/channels/${S.channelId}`, { clearSecret: true });
    expect(cleared.status).toBe(200);
    expect(cleared.body.row.hasSecret).toBe(false);
    expect(cleared.body.row.credentialSource).toBe("missing");
  });

  it("fails closed when Graph credentials are missing and records the error", async () => {
    const sync = await S.owner.post(`/api/manage/channels/${S.channelId}/sync`);
    expect(sync.status).toBe(502);
    expect(sync.body.error).toMatch(/not configured/i);

    const detail = await S.owner.get(`/api/manage/channels/${S.channelId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.row.status).toBe("error");
    expect(detail.body.row.lastError).toMatch(/not configured/i);
    expect(detail.body.row.lastSyncAt).toBeNull();

    // The agent cannot trigger a sync either.
    expect((await S.agent.post(`/api/manage/channels/${S.channelId}/sync`)).status).toBe(403);
  });

  it("verifies Graph webhooks via validationToken and clientState", async () => {
    const token = `validation-token-${suffix}`;
    const handshake = await S.owner.raw(`/api/channels/graph/notifications?validationToken=${encodeURIComponent(token)}`);
    expect(handshake.status).toBe(200);
    expect(handshake.body.raw).toBe(token);

    // Bogus notifications are acknowledged (so Graph stops retrying) but never processed.
    const bogus = await S.owner.post("/api/channels/graph/notifications", {
      value: [{ subscriptionId: "unknown", clientState: "wrong" }],
    });
    expect(bogus.status).toBe(202);
    expect(bogus.body).toEqual({ accepted: 0, processed: 0 });

    // A valid clientState is accepted; the sync still fails closed (no credentials).
    const valid = await S.owner.post("/api/channels/graph/notifications", {
      value: [{ subscriptionId: "sub-x", clientState: S.clientState }],
    });
    expect(valid.status).toBe(202);
    expect(valid.body.accepted).toBe(1);
    expect(valid.body.processed).toBe(0);

    // Subscribing without Graph credentials fails with a clear error.
    const subscribe = await S.owner.post(`/api/manage/channels/${S.channelId}/subscription`);
    expect(subscribe.status).toBe(400);
  });

  it("protects cron and isolates tenants", async () => {
    // Unauthenticated calls are 401; a signed-in workspace owner is still 403.
    const anon = await fetch(`${process.env.RBAC_BASE_URL || "http://localhost:3000"}/api/cron/graph`, { method: "POST" });
    expect(anon.status).toBe(401);
    const cron = await S.owner.post("/api/cron/graph", {});
    expect(cron.status).toBe(403);

    // Tenant B cannot see, modify, sync or disable tenant A's channel.
    const listB = await S.other.get("/api/manage/channels");
    expect(listB.status).toBe(200);
    expect(listB.body.rows).toEqual([]);
    expect((await S.other.get(`/api/manage/channels/${S.channelId}`)).status).toBe(404);
    expect((await S.other.patch(`/api/manage/channels/${S.channelId}`, { name: "Hacked" })).status).toBe(404);
    expect((await S.other.del(`/api/manage/channels/${S.channelId}`)).status).toBe(404);
    expect((await S.other.post(`/api/manage/channels/${S.channelId}/sync`)).status).toBe(404);

    // Tenant B can connect the same address for its own workspace.
    const sameAddress = await S.other.post("/api/manage/channels", {
      name: "B mailbox",
      address: `support.${suffix}@example.ng`,
    });
    expect(sameAddress.status).toBe(201);

    // Feature flag off blocks new connections but leaves existing data readable.
    await S.other.patch("/api/settings", { features: { emailGraph: false } });
    const blocked = await S.other.post("/api/manage/channels", {
      name: "Blocked",
      address: `blocked.${suffix}@example.ng`,
    });
    expect(blocked.status).toBe(403);
    expect((await S.other.get("/api/manage/channels")).status).toBe(200);
  });

  it("edits a channel connection's name, mailbox, config and secret", async () => {
    const detail = await S.owner.get(`/api/manage/channels/${S.envChannelId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.row.type).toBe("email_graph");

    const newSecret = `edited-secret-${suffix}`;
    const edited = await S.owner.patch(`/api/manage/channels/${S.envChannelId}`, {
      name: "Primary support mailbox",
      address: `primary.${suffix}@example.ng`,
      config: { tenantId: "tenant-edited", clientId: "client-edited" },
      secret: newSecret,
    });
    expect(edited.status).toBe(200);
    expect(edited.body.row.name).toBe("Primary support mailbox");
    expect(edited.body.row.address).toBe(`primary.${suffix}@example.ng`);
    expect(edited.body.row.config).toEqual({ tenantId: "tenant-edited", clientId: "client-edited" });
    expect(edited.body.row.hasSecret).toBe(true);
    expect(edited.body.row.credentialSource).toBe("connection");
    expect(JSON.stringify(edited.body)).not.toContain(newSecret);

    // Saving without a secret keeps the stored credential.
    const kept = await S.owner.patch(`/api/manage/channels/${S.envChannelId}`, { name: "Primary mailbox" });
    expect(kept.status).toBe(200);
    expect(kept.body.row.hasSecret).toBe(true);
    expect(JSON.stringify(kept.body)).not.toContain(newSecret);

    // Agents cannot edit.
    expect((await S.agent.patch(`/api/manage/channels/${S.envChannelId}`, { name: "Agent edit" })).status).toBe(403);
  });

  it("permanently deletes a channel only when explicitly requested and audits it", async () => {
    // Default DELETE stays a soft disable.
    const soft = await S.owner.del(`/api/manage/channels/${S.envChannelId}`);
    expect(soft.status).toBe(200);
    expect(soft.body.row.status).toBe("disabled");
    expect((await S.owner.get(`/api/manage/channels/${S.envChannelId}`)).status).toBe(200);

    // Another tenant cannot permanently delete it.
    expect((await S.other.del(`/api/manage/channels/${S.envChannelId}?permanent=1`)).status).toBe(404);

    const removed = await S.owner.del(`/api/manage/channels/${S.envChannelId}?permanent=1`);
    expect(removed.status).toBe(200);
    expect(removed.body).toMatchObject({ ok: true, result: { deleted: true, id: S.envChannelId } });
    expect((await S.owner.get(`/api/manage/channels/${S.envChannelId}`)).status).toBe(404);

    const list = await S.owner.get("/api/manage/channels");
    expect(list.body.rows.map((r: any) => r.id)).not.toContain(S.envChannelId);

    const audit = await S.owner.get("/api/org/audit");
    const deleted = ((audit.body.entries ?? []) as any[]).find(
      (e) => e.action === "channel.deleted" && e.entityId === S.envChannelId
    );
    expect(deleted).toBeTruthy();
    expect(JSON.stringify(deleted)).not.toContain("edited-secret");

    // The address can be connected again after permanent deletion.
    const recreated = await S.owner.post("/api/manage/channels", {
      name: "Recreated mailbox",
      address: `primary.${suffix}@example.ng`,
    });
    expect(recreated.status).toBe(201);
  });
});
