/**
 * Social channels - Zoho-style OAuth connection flow (live server).
 *
 * Opt-in: requires a running dev server and local database. Run with
 * `RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001 npx vitest run tests/social-http.test.ts`.
 *
 * The server must be started with shell/provider env that points at this file's
 * in-process mock provider (do NOT persist these in .env.local, or the real
 * Connect button will send the browser to Facebook with a mock app ID):
 *   META_APP_ID=123456789012345 META_APP_SECRET=live-test-meta-secret
 *   META_VERIFY_TOKEN=live-test-verify-token
 *   META_GRAPH_BASE_URL=http://127.0.0.1:49600
 *   X_CLIENT_ID=live-test-x-client X_CLIENT_SECRET=live-test-x-secret
 *   X_CONSUMER_SECRET=live-test-x-consumer
 *   X_API_BASE_URL=http://127.0.0.1:49600 X_WEBHOOK_ENV=prod
 * No real Meta or X account is involved.
 */
import { describe, expect, it, beforeAll, afterAll } from "vitest";
import http from "node:http";
import { createHmac } from "node:crypto";
import { Client } from "./http-client";
import { signMetaPayload } from "@/lib/channels/social";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;
const BASE = (process.env.RBAC_BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

// Must match the server env: META_GRAPH_BASE_URL / X_API_BASE_URL.
const PROVIDER_PORT = 49600;
const PROVIDER_BASE = `http://127.0.0.1:${PROVIDER_PORT}`;
const META_APP_SECRET = "live-test-meta-secret";
const META_VERIFY_TOKEN = "live-test-verify-token";
const X_CONSUMER_SECRET = "live-test-x-consumer";

// Unique per run: the app-level webhook fans out to every tenant connection
// whose provider account id matches, so fixed ids would collide with
// connections left behind by earlier runs of this suite.
const PAGE_ID = `page-${suffix}`;
const PAGE_ID_2 = `page2-${suffix}`;
const IG_ID = `ig-${suffix}`;
const X_USER_ID = `x-${suffix}`;
const X_USERNAME = `support_${suffix}`;

type MockRecord = {
  method: string;
  path: string;
  query: URLSearchParams;
  body: string;
  headers: http.IncomingHttpHeaders;
};

/**
 * Minimal Meta Graph + X API stand-in. The server exchanges codes and
 * subscribes webhooks against it, so the whole OAuth connection flow runs
 * live without provider accounts.
 */
function startMockProvider(): Promise<{ server: http.Server; records: MockRecord[] }> {
  const records: MockRecord[] = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", PROVIDER_BASE);
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      records.push({
        method: req.method ?? "",
        path: url.pathname,
        query: url.searchParams,
        body,
        headers: req.headers,
      });
      const send = (status: number, payload: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(payload));
      };

      if (req.method === "GET" && url.pathname === "/v21.0/oauth/access_token") {
        if (url.searchParams.get("fb_exchange_token")) {
          return send(200, { access_token: "meta-long-token", token_type: "bearer", expires_in: 5184000 });
        }
        if (url.searchParams.get("code") === "bad-code") {
          return send(400, { error: { message: "Invalid verification code" } });
        }
        return send(200, { access_token: "meta-short-token", token_type: "bearer", expires_in: 3600 });
      }
      if (req.method === "GET" && url.pathname === "/v21.0/me/accounts") {
        return send(200, {
          data: [
            {
              id: PAGE_ID,
              name: "Desk Naija",
              access_token: `meta-page-token-${PAGE_ID}`,
              instagram_business_account: { id: IG_ID, username: "desknaija", name: "Desk Naija IG" },
            },
            { id: PAGE_ID_2, name: "Support Page", access_token: "meta-page-token-1002" },
          ],
        });
      }
      if (req.method === "POST" && new RegExp(`^/v21\\.0/${PAGE_ID}/subscribed_apps$`).test(url.pathname)) {
        return send(200, { success: true });
      }
      if (req.method === "POST" && url.pathname === "/2/oauth2/token") {
        return send(200, {
          access_token: "x-access-token",
          refresh_token: "x-refresh-token",
          expires_in: 7200,
          token_type: "bearer",
          scope: "tweet.read users.read dm.read offline.access",
        });
      }
      if (req.method === "GET" && url.pathname === "/2/users/me") {
        return send(200, { data: { id: X_USER_ID, name: "Desk Naija Support", username: X_USERNAME } });
      }
      if (req.method === "POST" && url.pathname === "/1.1/account_activity/all/prod/subscriptions.json") {
        return send(200, { ok: true });
      }
      return send(404, { error: { message: `mock provider: unhandled ${req.method} ${url.pathname}` } });
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(PROVIDER_PORT, "127.0.0.1", () => resolve({ server, records }));
  });
}

async function postWebhook(
  endpoint: "meta" | "x",
  payload: unknown,
  opts: { signature?: string | null; rawBody?: string } = {}
) {
  const rawBody = opts.rawBody ?? JSON.stringify(payload);
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.signature) {
    headers[endpoint === "meta" ? "x-hub-signature-256" : "x-twitter-webhooks-signature"] = opts.signature;
  }
  const res = await fetch(`${BASE}/api/inbound/social/${endpoint}`, { method: "POST", headers, body: rawBody });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text.slice(0, 300) };
  }
  return { status: res.status, body };
}

run("Social channels OAuth (live server)", () => {
  const S: Record<string, any> = {};
  let mock: { server: http.Server; records: MockRecord[] };

  async function invite(owner: Client, input: { name: string; email: string; roleKey: string; scopeType: string }) {
    const res = await owner.post("/api/agents/invite", {
      name: input.name,
      email: input.email,
      roleKey: input.roleKey,
      scopeType: input.scopeType,
      scopeId: null,
    });
    if (res.status !== 201 || !res.body?.link) throw new Error(`Invite failed (${res.status}): ${JSON.stringify(res.body)}`);
    const token = String(res.body.link).split("/invite/")[1];
    const client = new Client(input.name, BASE);
    const accept = await client.post(`/api/invite/${token}`, { name: input.name, password: PASSWORD });
    if (accept.status !== 201) throw new Error(`Invite accept failed (${accept.status}): ${JSON.stringify(accept.body)}`);
    await client.login(input.email, PASSWORD);
    return client;
  }

  /** Follow the browser callback with the initiating admin's session cookie. */
  async function oauthCallback(client: Client, query: Record<string, string>) {
    const qs = new URLSearchParams(query).toString();
    const cookie = [...client.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(`${BASE}/api/manage/channels/social/oauth/callback?${qs}`, {
      headers: { cookie },
      redirect: "manual",
    });
    return { status: res.status, location: res.headers.get("location") ?? "" };
  }

  function stateFrom(authorizationUrl: string): string {
    return new URL(authorizationUrl).searchParams.get("state") ?? "";
  }

  beforeAll(async () => {
    mock = await startMockProvider();

    S.owner = new Client("social-owner", BASE);
    const signup = await S.owner.post("/api/auth/signup", {
      company: `Social ${suffix}`,
      name: "Social Owner",
      email: email("owner"),
      password: PASSWORD,
    });
    expect(signup.status).toBe(201);
    await S.owner.login(email("owner"), PASSWORD);
    S.agent = await invite(S.owner, { name: "Agent", email: email("agent"), roleKey: "agent", scopeType: "tenant" });

    S.other = new Client("social-other", BASE);
    const signupB = await S.other.post("/api/auth/signup", {
      company: `Other Social ${suffix}`,
      name: "Other Owner",
      email: email("other"),
      password: PASSWORD,
    });
    expect(signupB.status).toBe(201);
    await S.other.login(email("other"), PASSWORD);
  });

  afterAll(async () => {
    await new Promise((resolve) => mock?.server.close(resolve));
  });

  it("rejects manual social setup and gates the OAuth start", async () => {
    expect((await S.owner.get("/api/manage/channels")).status).toBe(200);
    expect((await S.agent.get("/api/manage/channels")).status).toBe(403);

    // Manual credentials are no longer accepted - connections are OAuth-only.
    const manual = await S.owner.post("/api/manage/channels", {
      type: "facebook",
      name: "Manual page",
      address: "page-9999",
    });
    expect(manual.status).toBe(400);
    expect(manual.body.error).toMatch(/oauth/i);
    expect((await S.owner.post("/api/manage/channels", { type: "x", name: "Manual X", address: "@nope" })).status).toBe(400);

    // RBAC on the OAuth handshake.
    expect((await S.agent.post("/api/manage/channels/social/oauth/start", { platform: "facebook" })).status).toBe(403);
    expect((await fetch(`${BASE}/api/manage/channels/social/oauth/start`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ platform: "facebook" }),
    })).status).toBe(401);
    expect((await S.owner.post("/api/manage/channels/social/oauth/start", { platform: "tiktok" })).status).toBe(400);

    // Start returns a provider authorization URL with a signed state.
    const started = await S.owner.post("/api/manage/channels/social/oauth/start", { platform: "facebook" });
    expect(started.status).toBe(200);
    expect(started.body.platform).toBe("facebook");
    expect(started.body.authorizationUrl).toContain("facebook.com");
    expect(started.body.authorizationUrl).toContain(`state=${stateFrom(started.body.authorizationUrl)}`);
    expect(Date.parse(started.body.expiresAt)).toBeGreaterThan(Date.now());
    S.facebookState = stateFrom(started.body.authorizationUrl);
  });

  it("connects Facebook Pages and Instagram through the account picker", async () => {
    // A bad code fails the exchange and lands on settings with an error.
    const bad = await oauthCallback(S.owner, { code: "bad-code", state: S.facebookState });
    expect(bad.status).toBe(307);
    expect(bad.location).toContain("/dashboard/settings");
    expect(bad.location).toContain("socialError=");

    // Fresh handshake for the successful path.
    const started = await S.owner.post("/api/manage/channels/social/oauth/start", { platform: "facebook" });
    const state = stateFrom(started.body.authorizationUrl);

    // Replay protection: the same state cannot be exchanged twice.
    const first = await oauthCallback(S.owner, { code: "good-code", state });
    expect(first.status).toBe(307);
    const pendingMatch = first.location.match(/socialOAuth=([^&]+)/);
    expect(pendingMatch).toBeTruthy();
    const pendingId = pendingMatch![1];
    S.facebookPendingId = pendingId;

    const replay = await oauthCallback(S.owner, { code: "good-code", state });
    expect(replay.location).toContain("socialError=");

    // Multi-account handshake lands in the picker; connect two of three.
    const complete = await S.owner.post("/api/manage/channels/social/oauth/complete", {
      pendingId,
      accountKeys: [`facebook:${PAGE_ID}`, `instagram:${IG_ID}`],
    });
    expect(complete.status).toBe(201);
    expect(complete.body.rows).toHaveLength(2);
    const fbRow = complete.body.rows.find((r: any) => r.type === "facebook");
    const igRow = complete.body.rows.find((r: any) => r.type === "instagram");
    expect(fbRow).toMatchObject({ address: PAGE_ID, status: "active", hasSecret: true });
    expect(fbRow.webhookUrl).toMatch(/\/api\/inbound\/social\/meta$/);
    expect(igRow).toMatchObject({ address: IG_ID, status: "active", hasSecret: true });
    expect(igRow.config).toMatchObject({ accountId: IG_ID, pageId: PAGE_ID, username: "desknaija" });
    expect(fbRow).not.toHaveProperty("secret");
    S.facebookId = fbRow.id;
    S.instagramId = igRow.id;

    // Tokens never leak through the API surface.
    const listed = await S.owner.get("/api/manage/channels");
    const serialized = JSON.stringify(listed.body);
    expect(serialized).not.toContain("meta-page-token");
    expect(serialized).not.toContain("meta-long-token");
    expect(serialized).not.toContain(META_APP_SECRET);

    // Subscriptions were registered against the provider app automatically.
    const subs = mock.records.filter((r) => r.path === `/v21.0/${PAGE_ID}/subscribed_apps`);
    expect(subs.length).toBeGreaterThanOrEqual(2);
    expect(subs[0].body).toContain("messages");
    expect(subs.some((r) => r.body.includes("comments"))).toBe(true);
    expect(subs.every((r) => r.body.includes(`access_token=meta-page-token-${PAGE_ID}`))).toBe(true);

    // Completing the same session again is rejected (single use).
    const again = await S.owner.post("/api/manage/channels/social/oauth/complete", {
      pendingId,
      accountKeys: [`facebook:${PAGE_ID_2}`],
    });
    expect(again.status).toBe(400);

    // Reconnecting the same page updates the existing connection in place.
    const resumedStart = await S.owner.post("/api/manage/channels/social/oauth/start", { platform: "facebook" });
    const resumed = await oauthCallback(S.owner, { code: "good-code", state: stateFrom(resumedStart.body.authorizationUrl) });
    const resumedPending = resumed.location.match(/socialOAuth=([^&]+)/)![1];
    const reconnect = await S.owner.post("/api/manage/channels/social/oauth/complete", {
      pendingId: resumedPending,
      accountKeys: [`facebook:${PAGE_ID}`],
    });
    expect(reconnect.status).toBe(201);
    expect(reconnect.body.rows[0].id).toBe(S.facebookId);

    // Other tenants cannot touch these connections.
    expect((await S.other.get(`/api/manage/channels/${S.facebookId}`)).status).toBe(404);
    expect((await S.other.patch(`/api/manage/channels/${S.facebookId}`, { name: "Hijacked" })).status).toBe(404);
    expect((await S.other.post(`/api/manage/channels/${S.facebookId}/test-message`)).status).toBe(404);
  });

  it("auto-connects a single X profile without a picker", async () => {
    const started = await S.owner.post("/api/manage/channels/social/oauth/start", { platform: "x" });
    expect(started.status).toBe(200);
    expect(started.body.authorizationUrl).toContain("twitter.com/i/oauth2/authorize");
    expect(started.body.authorizationUrl).toContain("code_challenge=");
    const state = stateFrom(started.body.authorizationUrl);

    const callback = await oauthCallback(S.owner, { code: "x-good-code", state });
    expect(callback.status).toBe(307);
    expect(callback.location).toContain("social=connected");

    // PKCE verifier and profile lookup ran against the provider.
    const tokenCall = mock.records.find((r) => r.path === "/2/oauth2/token");
    expect(tokenCall?.body).toContain("grant_type=authorization_code");
    expect(tokenCall?.body).toContain("code_verifier=");
    expect(String(tokenCall?.headers.authorization)).toMatch(/^Basic /);
    expect(mock.records.some((r) => r.path === "/2/users/me")).toBe(true);
    expect(
      mock.records.some((r) => r.path === "/1.1/account_activity/all/prod/subscriptions.json")
    ).toBe(true);

    const listed = await S.owner.get("/api/manage/channels");
    const xRow = listed.body.rows.find((r: any) => r.type === "x");
    expect(xRow).toMatchObject({ address: `@${X_USERNAME}`, status: "active", hasSecret: true });
    expect(xRow.webhookUrl).toMatch(/\/api\/inbound\/social\/x$/);
    expect(JSON.stringify(listed.body)).not.toContain("x-access-token");
    S.xId = xRow.id;
  });

  it("authenticates Meta webhooks with the app secret and threads tickets", async () => {
    const senderId = `fbuser-${suffix}`;
    const basePayload = {
      object: "page",
      entry: [
        {
          id: PAGE_ID,
          time: Math.floor(Date.now() / 1000),
          messaging: [
            {
              sender: { id: senderId, name: "Ada Obi" },
              recipient: { id: PAGE_ID },
              timestamp: Date.now(),
              message: { mid: `m_fb_${suffix}_1`, text: "My order has not arrived" },
            },
          ],
        },
      ],
    };
    const raw = JSON.stringify(basePayload);

    // Unsigned, wrongly signed and tampered deliveries are rejected.
    expect((await postWebhook("meta", basePayload)).status).toBe(401);
    expect((await postWebhook("meta", basePayload, { signature: "sha256=deadbeef" })).status).toBe(401);
    expect(
      (await postWebhook("meta", null, { signature: signMetaPayload(raw, META_APP_SECRET), rawBody: `${raw} ` })).status
    ).toBe(401);
    // A correctly signed but malformed body is a parse error, not an auth error.
    expect(
      (await postWebhook("meta", null, { signature: signMetaPayload("{not json", META_APP_SECRET), rawBody: "{not json" })).status
    ).toBe(400);

    // Valid signature creates the ticket.
    const created = await postWebhook("meta", basePayload, { signature: signMetaPayload(raw, META_APP_SECRET) });
    expect(created.status).toBe(200);
    expect(created.body.ok).toBe(true);
    expect(created.body.processed).toBe(1);
    expect(created.body.results[0].result).toMatchObject({ outcome: "created", platform: "facebook" });
    expect(created.body.results[0].result.ticket.subject).toBe("My order has not arrived");
    S.facebookTicketId = created.body.results[0].result.ticket.id;

    const ticket = await S.owner.get(`/api/tickets/${S.facebookTicketId}`);
    expect(ticket.status).toBe(200);
    expect(ticket.body.ticket.channel).toBe("facebook");
    expect(ticket.body.customer.email).toBe(`facebook:${senderId}`.toLowerCase());
    expect(ticket.body.customer.name).toBe("Ada Obi");

    // Replay is a duplicate; a follow-up in the same conversation threads.
    const duplicate = await postWebhook("meta", basePayload, { signature: signMetaPayload(raw, META_APP_SECRET) });
    expect(duplicate.body.results[0].result.outcome).toBe("duplicate");
    expect(duplicate.body.results[0].result.ticket.id).toBe(S.facebookTicketId);

    const replyPayload = {
      object: "page",
      entry: [
        {
          id: PAGE_ID,
          time: Math.floor(Date.now() / 1000),
          messaging: [
            {
              sender: { id: senderId, name: "Ada Obi" },
              recipient: { id: PAGE_ID },
              timestamp: Date.now() + 1000,
              message: { mid: `m_fb_${suffix}_2`, text: "Any update please?" },
            },
          ],
        },
      ],
    };
    const replyRaw = JSON.stringify(replyPayload);
    const reply = await postWebhook("meta", replyPayload, { signature: signMetaPayload(replyRaw, META_APP_SECRET) });
    expect(reply.body.results[0].result).toMatchObject({ outcome: "reply" });
    expect(reply.body.results[0].result.ticket.id).toBe(S.facebookTicketId);

    // Entries for accounts nobody connected are ignored, not errors.
    const unknown = await postWebhook("meta", {
      object: "page",
      entry: [{ id: "999999", time: 1, messaging: [] }],
    }, { signature: signMetaPayload(JSON.stringify({ object: "page", entry: [{ id: "999999", time: 1, messaging: [] }] }), META_APP_SECRET) });
    expect(unknown.status).toBe(200);
    expect(unknown.body.processed).toBe(0);

    // Verification handshake uses the deployment verify token.
    const qs = new URLSearchParams({
      "hub.mode": "subscribe",
      "hub.verify_token": META_VERIFY_TOKEN,
      "hub.challenge": `challenge-${suffix}`,
    });
    const handshake = await fetch(`${BASE}/api/inbound/social/meta?${qs}`);
    expect(handshake.status).toBe(200);
    expect(await handshake.text()).toBe(`challenge-${suffix}`);
    const badToken = await fetch(
      `${BASE}/api/inbound/social/meta?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=x`
    );
    expect(badToken.status).toBe(403);
  });

  it("authenticates X webhooks with the consumer secret", async () => {
    const senderId = `xuser-${suffix}`;
    const dmPayload = {
      for_user_id: X_USER_ID,
      direct_message_events: [
        {
          id: `x_dm_${suffix}_1`,
          created_timestamp: String(Math.floor(Date.now() / 1000)),
          message_create: {
            sender_id: senderId,
            sender_name: "Tunde",
            target: { recipient_id: X_USER_ID },
            message_data: { text: "Invoice question from X" },
          },
        },
      ],
    };
    const raw = JSON.stringify(dmPayload);
    const signature = `sha256=${createHmac("sha256", X_CONSUMER_SECRET).update(raw).digest("base64")}`;

    expect((await postWebhook("x", dmPayload)).status).toBe(401);
    expect((await postWebhook("x", dmPayload, { signature: "sha256=nope" })).status).toBe(401);

    const created = await postWebhook("x", dmPayload, { signature });
    expect(created.status).toBe(200);
    expect(created.body.results[0].result).toMatchObject({ outcome: "created", platform: "x" });
    expect(created.body.results[0].result.ticket.subject).toContain("Invoice question from X");
    S.xTicketId = created.body.results[0].result.ticket.id;

    const ticket = await S.owner.get(`/api/tickets/${S.xTicketId}`);
    expect(ticket.body.ticket.channel).toBe("x");
    expect(ticket.body.customer.email).toBe(`x:${senderId}`);

    // Second DM in the same conversation threads as a reply.
    const replyPayload = {
      for_user_id: X_USER_ID,
      direct_message_events: [
        {
          id: `x_dm_${suffix}_2`,
          created_timestamp: String(Math.floor(Date.now() / 1000) + 1),
          message_create: {
            sender_id: senderId,
            target: { recipient_id: X_USER_ID },
            message_data: { text: "Following up" },
          },
        },
      ],
    };
    const replyRaw = JSON.stringify(replyPayload);
    const reply = await postWebhook("x", replyPayload, {
      signature: `sha256=${createHmac("sha256", X_CONSUMER_SECRET).update(replyRaw).digest("base64")}`,
    });
    expect(reply.body.results[0].result).toMatchObject({ outcome: "reply", platform: "x" });
    expect(reply.body.results[0].result.ticket.id).toBe(S.xTicketId);

    // CRC handshake answers with the HMAC of the token.
    const crcToken = `crc-${suffix}`;
    const crc = await fetch(`${BASE}/api/inbound/social/x?crc_token=${crcToken}`);
    expect(crc.status).toBe(200);
    expect(crc.headers.get("content-type")).toContain("application/json");
    const expected = `sha256=${createHmac("sha256", X_CONSUMER_SECRET).update(crcToken).digest("base64")}`;
    expect((await crc.json()).response_token).toBe(expected);
  });

  it("runs test messages, honours disable and audits without secrets", async () => {
    expect((await S.agent.post(`/api/manage/channels/${S.instagramId}/test-message`)).status).toBe(403);

    const tested = await S.owner.post(`/api/manage/channels/${S.instagramId}/test-message`);
    expect(tested.status).toBe(200);
    expect(tested.body.result).toMatchObject({ outcome: "created", platform: "instagram" });
    expect(tested.body.result.ticket.subject).toBeTruthy();
    S.instagramTicketId = tested.body.result.ticket.id;

    const ticket = await S.owner.get(`/api/tickets/${S.instagramTicketId}`);
    expect(ticket.body.ticket.channel).toBe("instagram");

    // Instagram webhooks route by the IG account id too.
    const igPayload = {
      object: "instagram",
      entry: [
        {
          id: IG_ID,
          time: Math.floor(Date.now() / 1000),
          messaging: [
            {
              sender: { id: `iguser-${suffix}`, name: "Ngozi" },
              recipient: { id: IG_ID },
              timestamp: Date.now(),
              message: { mid: `ig_m_${suffix}_1`, text: "Do you deliver to Lekki?" },
            },
          ],
        },
      ],
    };
    const igRaw = JSON.stringify(igPayload);
    const igWebhook = await postWebhook("meta", igPayload, { signature: signMetaPayload(igRaw, META_APP_SECRET) });
    expect(igWebhook.body.results[0].result).toMatchObject({ outcome: "created", platform: "instagram" });

    // Social credentials are managed through OAuth reconnect only.
    expect((await S.owner.post(`/api/manage/channels/${S.facebookId}/rotate-secret`)).status).toBe(400);
    const credPatch = await S.owner.patch(`/api/manage/channels/${S.facebookId}`, { secret: "sneaky" });
    expect(credPatch.status).toBe(400);
    expect((await S.owner.post(`/api/manage/channels/${S.facebookId}/sync`)).status).toBe(400);
    const renamed = await S.owner.patch(`/api/manage/channels/${S.facebookId}`, { name: "Desk Naija Main" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.row.name).toBe("Desk Naija Main");

    // Disabled connections ignore webhooks and refuse test messages.
    expect((await S.owner.patch(`/api/manage/channels/${S.instagramId}`, { status: "disabled" })).status).toBe(200);
    const disabledWebhook = await postWebhook("meta", igPayload, { signature: signMetaPayload(igRaw, META_APP_SECRET) });
    expect(disabledWebhook.body.processed).toBe(0);
    expect((await S.owner.post(`/api/manage/channels/${S.instagramId}/test-message`)).status).toBe(400);
    expect((await S.owner.patch(`/api/manage/channels/${S.instagramId}`, { status: "active" })).status).toBe(200);

    // Audit trail records the flow but never token material.
    const audit = await S.owner.get("/api/org/audit");
    expect(audit.status).toBe(200);
    const serialized = JSON.stringify(audit.body);
    expect(serialized).not.toContain(META_APP_SECRET);
    expect(serialized).not.toContain("meta-page-token");
    expect(serialized).not.toContain("x-access-token");
    const events = (audit.body.entries ?? []) as any[];
    expect(events.some((e) => e.action === "channel.social_oauth_started")).toBe(true);
    expect(events.some((e) => e.action === "channel.social_connected")).toBe(true);
    expect(events.some((e) => e.action === "channel.social.processed")).toBe(true);
    expect(events.some((e) => e.action === "channel.test_social")).toBe(true);
  });
});
