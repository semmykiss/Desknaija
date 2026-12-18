/**
 * Phase 2c — public REST API (live server).
 *
 * Opt-in: requires a running dev server, local database and migration 0012.
 * Run with `RBAC_E2E=1 npx vitest run tests/rest-api-http.test.ts`.
 *
 * Exercises API key management (Settings -> API keys routes), the `/api/v1`
 * pipeline (auth, scope capping, live RBAC cascade, idempotency, rate limits,
 * body cap, structured errors, tenant isolation) and the `restApi` feature
 * flag kill switch. No external network access is required.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { Client, sleep } from "./http-client";
import { API_SCOPE_CODES } from "@/lib/api/scopes";
import { API_KEY_DEFAULT_RATE_LIMIT } from "@/lib/api/keys";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;
const BASE = process.env.RBAC_BASE_URL || "http://localhost:3000";
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

type ApiResult = { status: number; body: any; headers: Headers };

/** Public API call: API key auth (never the dashboard cookie). */
async function call(
  path: string,
  opts: {
    method?: string;
    key?: string;
    via?: "bearer" | "x-api-key";
    body?: unknown;
    rawBody?: string;
    headers?: Record<string, string>;
  } = {}
): Promise<ApiResult> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.key) {
    if (opts.via === "x-api-key") headers["x-api-key"] = opts.key;
    else headers.authorization = `Bearer ${opts.key}`;
  }
  let body: BodyInit | undefined;
  if (opts.rawBody !== undefined) {
    headers["content-type"] = "application/json";
    body = opts.rawBody;
  } else if (opts.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  const res = await fetch(BASE + path, { method: opts.method ?? "GET", headers, body });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text.slice(0, 500) };
  }
  return { status: res.status, body: json, headers: res.headers };
}

function expectApiError(res: ApiResult, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(res.body?.error?.code).toBe(code);
  expect(typeof res.body?.error?.message).toBe("string");
  expect(res.body.error.message.length).toBeGreaterThan(0);
  // Every error response still carries the request id and is not cacheable.
  expect(res.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/i);
  expect(res.headers.get("cache-control")).toContain("no-store");
}

async function invite(
  owner: Client,
  input: { name: string; email: string; roleKey: string; scopeType: string; scopeId?: string | null }
) {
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
  const session = await client.login(input.email, PASSWORD);
  return { client, userId: session.user.id as string };
}

run("Phase 2c public REST API (live server)", () => {
  const S: Record<string, any> = {};

  async function makeKey(name: string, scopes: string[], extra: Record<string, unknown> = {}) {
    const res = await S.owner.post("/api/manage/api-keys", { name, scopes, ...extra });
    if (res.status !== 201) throw new Error(`Key create failed (${res.status}): ${JSON.stringify(res.body)}`);
    return res.body as { row: any; key: string };
  }

  beforeAll(async () => {
    // Tenant A
    S.owner = new Client("api-owner");
    const signupA = await S.owner.post("/api/auth/signup", {
      company: `REST API ${suffix}`,
      name: "API Owner",
      email: email("owner"),
      password: PASSWORD,
    });
    expect(signupA.status).toBe(201);
    const sessionA = await S.owner.login(email("owner"), PASSWORD);
    S.ownerId = sessionA.user.id as string;

    const rolesRes = await S.owner.get("/api/org/roles");
    expect(rolesRes.status).toBe(200);
    S.roles = Object.fromEntries(rolesRes.body.roles.map((r: any) => [r.key, r.id]));

    const deptsRes = await S.owner.get("/api/org/departments");
    expect(deptsRes.status).toBe(200);
    S.deptGeneral = deptsRes.body.departments.find((d: any) => d.department.slug === "general").department.id;

    const agent = await invite(S.owner, { name: "API Agent", email: email("agent"), roleKey: "agent", scopeType: "tenant" });
    S.agent = agent.client;
    S.agentId = agent.userId;
    S.manager = (
      await invite(S.owner, { name: "API Manager", email: email("manager"), roleKey: "department_manager", scopeType: "tenant" })
    ).client;
    S.auditor = (
      await invite(S.owner, { name: "API Auditor", email: email("auditor"), roleKey: "auditor", scopeType: "tenant" })
    ).client;
    const admin2 = await invite(S.owner, {
      name: "API Admin Two",
      email: email("admin2"),
      roleKey: "tenant_admin",
      scopeType: "tenant",
    });
    S.admin2 = admin2.client;
    S.admin2Id = admin2.userId;

    // Tenant B
    S.ownerB = new Client("api-owner-b");
    const signupB = await S.ownerB.post("/api/auth/signup", {
      company: `REST API B ${suffix}`,
      name: "API Owner B",
      email: email("b-owner"),
      password: PASSWORD,
    });
    expect(signupB.status).toBe(201);
    const sessionB = await S.ownerB.login(email("b-owner"), PASSWORD);
    S.ownerBId = sessionB.user.id as string;
  });

  it("rejects missing, malformed and tampered API keys with structured errors", async () => {
    expect(API_SCOPE_CODES.length).toBeGreaterThan(0);

    const missing = await call("/api/v1/me");
    expectApiError(missing, 401, "missing_api_key");
    expect(missing.headers.get("www-authenticate")).toBe("Bearer");

    const malformed = await call("/api/v1/me", { headers: { authorization: "Basic dXNlcjpwYXNz" } });
    expectApiError(malformed, 401, "invalid_api_key");

    const garbage = await call("/api/v1/me", { key: "not-a-key" });
    expectApiError(garbage, 401, "invalid_api_key");

    const unknownWellFormed = await call("/api/v1/me", { key: `dnk_${"0".repeat(16)}_${"A".repeat(43)}` });
    expectApiError(unknownWellFormed, 401, "invalid_api_key");

    // Create the full-access key (used throughout this suite) and a default-limit key.
    const created = await S.owner.post("/api/manage/api-keys", {
      name: "Full access",
      description: "Integration suite key",
      scopes: [...API_SCOPE_CODES],
      rateLimitPerMinute: 600,
    });
    expect(created.status).toBe(201);
    S.fullKeyId = created.body.row.id;
    S.fullKey = created.body.key;
    expect(S.fullKey).toMatch(/^dnk_[0-9a-f]{16}_[A-Za-z0-9_-]{43}$/);
    expect(created.body.row).toMatchObject({
      name: "Full access",
      prefix: `dnk_${S.fullKey.split("_")[1]}`,
      scopes: [...API_SCOPE_CODES],
      rateLimitPerMinute: 600,
      status: "active",
      revokedAt: null,
    });
    expect(JSON.stringify(created.body.row)).not.toContain(S.fullKey);
    expect(created.body.row).not.toHaveProperty("secretHash");
    expect(created.body.row).not.toHaveProperty("keyId");

    const defaults = await S.owner.post("/api/manage/api-keys", { name: "Default limit", scopes: ["ticket.view"] });
    expect(defaults.status).toBe(201);
    expect(defaults.body.row.rateLimitPerMinute).toBe(API_KEY_DEFAULT_RATE_LIMIT);
    expect(defaults.body.row.description).toBeNull();
    S.defaultKey = defaults.body.key;

    // Tampering with any part of the secret fails closed.
    const last = S.fullKey.slice(-1);
    const tampered = S.fullKey.slice(0, -1) + (last === "A" ? "B" : "A");
    expectApiError(await call("/api/v1/me", { key: tampered }), 401, "invalid_api_key");
    const swappedSecret = `dnk_${"0".repeat(16)}_${S.fullKey.split("_")[2]}`;
    expectApiError(await call("/api/v1/me", { key: swappedSecret }), 401, "invalid_api_key");

    // Valid key: both auth headers work, and /me reflects the key without secrets.
    const me = await call("/api/v1/me", { key: S.fullKey });
    expect(me.status).toBe(200);
    expect(me.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/i);
    expect(me.headers.get("cache-control")).toContain("no-store");
    expect(me.body.data.key.id).toBe(S.fullKeyId);
    expect(me.body.data.owner.id).toBe(S.ownerId);
    expect(me.body.data.tenantId).toBeTruthy();
    expect(me.body.data.effectivePermissions).toEqual([...API_SCOPE_CODES].sort());
    expect(me.headers.get("x-ratelimit-limit")).toBe("600");
    expect(Number(me.headers.get("x-ratelimit-remaining"))).toBeGreaterThanOrEqual(0);
    expect(Number(me.headers.get("x-ratelimit-reset"))).toBeGreaterThan(Date.now() / 1000 - 5);
    expect(JSON.stringify(me.body)).not.toContain(S.fullKey);
    expect(me.body.data.key).not.toHaveProperty("secretHash");

    const viaHeader = await call("/api/v1/me", { key: S.fullKey, via: "x-api-key" });
    expect(viaHeader.status).toBe(200);
    expect(viaHeader.body.data.key.id).toBe(S.fullKeyId);

    const meDefault = await call("/api/v1/me", { key: S.defaultKey });
    expect(meDefault.status).toBe(200);
    expect(meDefault.headers.get("x-ratelimit-limit")).toBe("60");
    expect(meDefault.body.data.key.scopes).toEqual(["ticket.view"]);
  });

  it("enforces management permissions, tenant scope and input validation without leaking secrets", async () => {
    // Agent / department manager / auditor permissions.
    expect((await S.agent.get("/api/manage/api-keys")).status).toBe(403);
    expect((await S.agent.post("/api/manage/api-keys", { name: "Nope", scopes: ["ticket.view"] })).status).toBe(403);
    expect((await S.manager.get("/api/manage/api-keys")).status).toBe(403);
    expect((await S.manager.post("/api/manage/api-keys", { name: "Nope", scopes: ["ticket.view"] })).status).toBe(403);

    const auditorList = await S.auditor.get("/api/manage/api-keys");
    expect(auditorList.status).toBe(200);
    expect(auditorList.body.rows.map((r: any) => r.id)).toContain(S.fullKeyId);
    expect(JSON.stringify(auditorList.body)).not.toContain(S.fullKey);
    expect((await S.auditor.post("/api/manage/api-keys", { name: "Nope", scopes: ["ticket.view"] })).status).toBe(403);
    expect((await S.auditor.patch(`/api/manage/api-keys/${S.fullKeyId}`, { name: "Hacked" })).status).toBe(403);
    expect((await S.auditor.del(`/api/manage/api-keys/${S.fullKeyId}`)).status).toBe(403);

    // A department-scoped role bundling apikey.* is still refused: management is tenant-scoped.
    const role = await S.owner.post("/api/org/roles", {
      name: `Scoped key role ${suffix}`,
      permissions: ["apikey.view", "apikey.manage"],
    });
    expect(role.status).toBe(201);
    const assign = await S.owner.post("/api/org/assignments", {
      userId: S.agentId,
      roleId: role.body.role.id,
      scopeType: "department",
      scopeId: S.deptGeneral,
    });
    expect(assign.status).toBe(201);
    const scopedList = await S.agent.get("/api/manage/api-keys");
    expect(scopedList.status).toBe(403);
    expect(scopedList.body.error).toContain("tenant scope");
    const scopedCreate = await S.agent.post("/api/manage/api-keys", { name: "Scoped", scopes: ["ticket.view"] });
    expect(scopedCreate.status).toBe(403);
    expect(scopedCreate.body.error).toContain("tenant scope");
    expect(scopedCreate.status).toBe(403);
    // Clean up the temporary role grant.
    expect((await S.owner.del(`/api/org/assignments/${assign.body.assignment.id}`)).status).toBe(200);
    await S.owner.del(`/api/org/roles/${role.body.role.id}`);

    // Owner list / detail never contain the secret or its hash; audit trail records creation only.
    const list = await S.owner.get("/api/manage/api-keys");
    expect(list.status).toBe(200);
    expect(list.body.rows.map((r: any) => r.id)).toContain(S.fullKeyId);
    expect(JSON.stringify(list.body)).not.toContain(S.fullKey);
    expect(JSON.stringify(list.body)).not.toContain("secretHash");
    const detail = await S.owner.get(`/api/manage/api-keys/${S.fullKeyId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.row.id).toBe(S.fullKeyId);
    expect(JSON.stringify(detail.body)).not.toContain(S.fullKey);

    const audit = await S.owner.get("/api/org/audit?limit=200");
    expect(audit.status).toBe(200);
    const entries = (audit.body.entries ?? []) as any[];
    expect(entries.some((e) => e.action === "api_key.created" && e.entityId === S.fullKeyId)).toBe(true);
    expect(JSON.stringify(entries)).not.toContain(S.fullKey);

    // Validation failures never create keys.
    const bad = (body: Record<string, unknown>) => S.owner.post("/api/manage/api-keys", body);
    expect((await bad({})).status).toBe(400);
    expect((await bad({ name: "A", scopes: ["ticket.view"] })).status).toBe(400); // name too short
    expect((await bad({ name: "No scopes", scopes: [] })).status).toBe(400);
    expect((await bad({ name: "Bad scope", scopes: ["ticket.view", "ticket.delete"] })).status).toBe(400);
    expect((await bad({ name: "String scope", scopes: "ticket.view" })).status).toBe(400);
    expect((await bad({ name: "Zero rate", scopes: ["ticket.view"], rateLimitPerMinute: 0 })).status).toBe(400);
    expect((await bad({ name: "Huge rate", scopes: ["ticket.view"], rateLimitPerMinute: 6001 })).status).toBe(400);
    expect((await bad({ name: "Fractional", scopes: ["ticket.view"], rateLimitPerMinute: 1.5 })).status).toBe(400);
    expect((await bad({ name: "Past expiry", scopes: ["ticket.view"], expiresAt: "2020-01-01T00:00:00.000Z" })).status).toBe(400);
    expect((await bad({ name: "Bad expiry", scopes: ["ticket.view"], expiresAt: "tomorrow" })).status).toBe(400);
    expect((await bad({ name: "Null expiry ok", scopes: ["ticket.view"], expiresAt: null })).status).toBe(201);
    expect((await S.owner.get("/api/manage/api-keys")).body.rows.length).toBe(3); // full + default + null-expiry

    // Update validation.
    expect((await S.owner.patch(`/api/manage/api-keys/${S.fullKeyId}`, { scopes: [] })).status).toBe(400);
    expect((await S.owner.patch(`/api/manage/api-keys/${S.fullKeyId}`, { rateLimitPerMinute: 0 })).status).toBe(400);
    expect((await S.owner.get(`/api/manage/api-keys/not-a-uuid`)).status).toBe(404);
    expect((await S.owner.get(`/api/manage/api-keys/${randomUUID()}`)).status).toBe(404);

    // View-only key for public API scope tests.
    const view = await makeKey("Read only", ["ticket.view"]);
    S.viewKey = view.key;
    S.viewKeyId = view.row.id;
  });

  it("creates tickets over /api/v1 and enforces scopes as a cap on the key", async () => {
    const created = await call("/api/v1/tickets", {
      method: "POST",
      key: S.fullKey,
      body: {
        subject: `API ticket ${suffix}`,
        body: "First reported via API",
        priority: "high",
        tags: ["api", "vip"],
      },
    });
    expect(created.status).toBe(201);
    const ticket = created.body.data;
    S.ticketId = ticket.id;
    expect(ticket.subject).toBe(`API ticket ${suffix}`);
    expect(ticket.channel).toBe("api");
    expect(ticket.status).toBe("open");
    expect(ticket.priority).toBe("high");
    expect([...ticket.tags].sort()).toEqual(["api", "vip"]);
    expect(typeof ticket.number).toBe("number");
    // Internal fields are never serialized.
    for (const hidden of ["source", "portalToken", "csatToken", "metadata"]) {
      expect(ticket).not.toHaveProperty(hidden);
    }
    expect(JSON.stringify(ticket)).not.toContain("rest-api");

    const viewMe = await call("/api/v1/me", { key: S.viewKey });
    expect(viewMe.status).toBe(200);
    expect(viewMe.body.data.effectivePermissions).toEqual(["ticket.view"]);
    expect((await call("/api/v1/tickets", { key: S.viewKey })).status).toBe(200);

    // Missing scope → distinct 403 insufficient_scope, never a silent pass.
    const viewCreate = await call("/api/v1/tickets", {
      method: "POST",
      key: S.viewKey,
      body: { subject: "Denied ticket", body: "Should not exist" },
    });
    expectApiError(viewCreate, 403, "insufficient_scope");
    expect(viewCreate.body.error.message).toContain("ticket.create");

    const viewPatch = await call(`/api/v1/tickets/${S.ticketId}`, {
      method: "PATCH",
      key: S.viewKey,
      body: { priority: "low" },
    });
    expectApiError(viewPatch, 403, "insufficient_scope");
    expect(viewPatch.body.error.message).toContain("ticket.update");

    // Scoped keys created for granular PATCH / message checks.
    S.updateKey = (await makeKey("Ticket updater", ["ticket.view", "ticket.update"])).key;
    S.assignKey = (await makeKey("Ticket assigner", ["ticket.view", "ticket.assign"])).key;
    S.closeKey = (await makeKey("Ticket closer", ["ticket.view", "ticket.close"])).key;
    S.replyKey = (await makeKey("Ticket replier", ["ticket.view", "ticket.reply"])).key;
  });

  it("requires the specific scope for each field in PATCH and each message type", async () => {
    // ticket.update covers subject/priority/tags/category/type/custom fields…
    const updated = await call(`/api/v1/tickets/${S.ticketId}`, {
      method: "PATCH",
      key: S.updateKey,
      body: { subject: `Updated ${suffix}`, priority: "medium", tags: ["api", "updated"] },
    });
    expect(updated.status).toBe(200);
    expect(updated.body.data.subject).toBe(`Updated ${suffix}`);
    expect(updated.body.data.priority).toBe("medium");
    expect([...updated.body.data.tags].sort()).toEqual(["api", "updated"]);

    // …but not status transitions that resolve/close (ticket.close)…
    const updateResolve = await call(`/api/v1/tickets/${S.ticketId}`, {
      method: "PATCH",
      key: S.updateKey,
      body: { status: "resolved" },
    });
    expectApiError(updateResolve, 403, "insufficient_scope");
    expect(updateResolve.body.error.message).toContain("ticket.close");

    // …and not assignment (ticket.assign).
    const updateAssign = await call(`/api/v1/tickets/${S.ticketId}`, {
      method: "PATCH",
      key: S.updateKey,
      body: { assigneeId: S.ownerId },
    });
    expectApiError(updateAssign, 403, "insufficient_scope");
    expect(updateAssign.body.error.message).toContain("ticket.assign");
    expect((await call(`/api/v1/tickets/${S.ticketId}`, { key: S.fullKey })).body.data.ticket.assigneeId).toBeNull();

    // ticket.assign can assign/unassign, but not edit other fields or close.
    const assigned = await call(`/api/v1/tickets/${S.ticketId}`, {
      method: "PATCH",
      key: S.assignKey,
      body: { assigneeId: S.ownerId },
    });
    expect(assigned.status).toBe(200);
    expect(assigned.body.data.assigneeId).toBe(S.ownerId);

    const unassigned = await call(`/api/v1/tickets/${S.ticketId}`, {
      method: "PATCH",
      key: S.assignKey,
      body: { assigneeId: null },
    });
    expect(unassigned.status).toBe(200);
    expect(unassigned.body.data.assigneeId).toBeNull();

    const assignEdit = await call(`/api/v1/tickets/${S.ticketId}`, {
      method: "PATCH",
      key: S.assignKey,
      body: { priority: "urgent" },
    });
    expectApiError(assignEdit, 403, "insufficient_scope");
    expect(assignEdit.body.error.message).toContain("ticket.update");

    const assignClose = await call(`/api/v1/tickets/${S.ticketId}`, {
      method: "PATCH",
      key: S.assignKey,
      body: { status: "resolved" },
    });
    expectApiError(assignClose, 403, "insufficient_scope");
    expect(assignClose.body.error.message).toContain("ticket.close");

    // Mixed payload requires both scopes: nothing is applied.
    const mixed = await call(`/api/v1/tickets/${S.ticketId}`, {
      method: "PATCH",
      key: S.assignKey,
      body: { assigneeId: S.ownerId, priority: "urgent" },
    });
    expectApiError(mixed, 403, "insufficient_scope");
    expect((await call(`/api/v1/tickets/${S.ticketId}`, { key: S.fullKey })).body.data.ticket.assigneeId).toBeNull();

    // ticket.close resolves/reopens, but cannot edit other fields or use pending (ticket.update).
    const resolved = await call(`/api/v1/tickets/${S.ticketId}`, {
      method: "PATCH",
      key: S.closeKey,
      body: { status: "resolved" },
    });
    expect(resolved.status).toBe(200);
    expect(resolved.body.data.status).toBe("resolved");
    expect(resolved.body.data.resolvedAt).toBeTruthy();

    // Reopening is a ticket.close action too — a ticket.update key cannot do it.
    const updateReopen = await call(`/api/v1/tickets/${S.ticketId}`, {
      method: "PATCH",
      key: S.updateKey,
      body: { status: "open" },
    });
    expectApiError(updateReopen, 403, "insufficient_scope");
    expect(updateReopen.body.error.message).toContain("ticket.close");

    const reopened = await call(`/api/v1/tickets/${S.ticketId}`, {
      method: "PATCH",
      key: S.closeKey,
      body: { status: "open" },
    });
    expect(reopened.status).toBe(200);
    expect(reopened.body.data.status).toBe("open");
    expect(reopened.body.data.resolvedAt).toBeNull();

    const closePending = await call(`/api/v1/tickets/${S.ticketId}`, {
      method: "PATCH",
      key: S.closeKey,
      body: { status: "pending" },
    });
    expectApiError(closePending, 403, "insufficient_scope");
    expect(closePending.body.error.message).toContain("ticket.update");

    const closeEdit = await call(`/api/v1/tickets/${S.ticketId}`, {
      method: "PATCH",
      key: S.closeKey,
      body: { priority: "low" },
    });
    expectApiError(closeEdit, 403, "insufficient_scope");
    expect(closeEdit.body.error.message).toContain("ticket.update");

    // ticket.reply posts public replies, but internal notes need ticket.note.
    const reply = await call(`/api/v1/tickets/${S.ticketId}/messages`, {
      method: "POST",
      key: S.replyKey,
      body: { body: "We are on it", internal: false },
    });
    expect(reply.status).toBe(201);
    expect(reply.body.data.body).toBe("We are on it");
    expect(reply.body.data.isInternal).toBe(false);
    expect(reply.body.data.ticketId).toBe(S.ticketId);

    const noteDenied = await call(`/api/v1/tickets/${S.ticketId}/messages`, {
      method: "POST",
      key: S.replyKey,
      body: { body: "Internal only attempt", internal: true },
    });
    expectApiError(noteDenied, 403, "insufficient_scope");
    expect(noteDenied.body.error.message).toContain("ticket.note");

    const note = await call(`/api/v1/tickets/${S.ticketId}/messages`, {
      method: "POST",
      key: S.fullKey,
      body: { body: "Internal only", internal: true },
    });
    expect(note.status).toBe(201);
    expect(note.body.data.isInternal).toBe(true);
    expect(note.body.data.body).toBe("Internal only");

    // Default internal flag is false (public reply); unknown fields are rejected.
    const publicDefault = await call(`/api/v1/tickets/${S.ticketId}/messages`, {
      method: "POST",
      key: S.fullKey,
      body: { body: "Public by default" },
    });
    expect(publicDefault.status).toBe(201);
    expect(publicDefault.body.data.isInternal).toBe(false);

    const messageUnknown = await call(`/api/v1/tickets/${S.ticketId}/messages`, {
      method: "POST",
      key: S.fullKey,
      body: { body: "Sneaky", internal: false, authorType: "customer" },
    });
    expectApiError(messageUnknown, 400, "validation_error");

    // Service-level validation errors are still structured.
    const badAssignee = await call(`/api/v1/tickets/${S.ticketId}`, {
      method: "PATCH",
      key: S.fullKey,
      body: { assigneeId: randomUUID() },
    });
    expectApiError(badAssignee, 400, "bad_request");
    expect(badAssignee.body.error.message).toBe("Assignee not found");
  });

  it("paginates, filters and sorts tickets; detail omits internal tokens", async () => {
    const priorities = ["low", "urgent", "medium", "high"];
    const pageIds: string[] = [];
    for (let i = 1; i <= 4; i++) {
      const res = await call("/api/v1/tickets", {
        method: "POST",
        key: S.fullKey,
        body: {
          subject: `Paged ${suffix} ${i}`,
          body: `Page body ${i}`,
          priority: priorities[i - 1],
          tags: [`page-${suffix}`],
        },
      });
      expect(res.status).toBe(201);
      pageIds.push(res.body.data.id);
    }

    const page1 = await call(`/api/v1/tickets?tag=page-${suffix}&sort=oldest&limit=2&offset=0`, { key: S.fullKey });
    expect(page1.status).toBe(200);
    expect(page1.body.data).toHaveLength(2);
    expect(page1.body.pagination).toEqual({ limit: 2, offset: 0, hasMore: true });
    const page1Ids = page1.body.data.map((t: any) => t.id);

    const page2 = await call(`/api/v1/tickets?tag=page-${suffix}&sort=oldest&limit=2&offset=2`, { key: S.fullKey });
    expect(page2.status).toBe(200);
    expect(page2.body.data).toHaveLength(2);
    expect(page2.body.pagination).toEqual({ limit: 2, offset: 2, hasMore: false });
    const page2Ids = page2.body.data.map((t: any) => t.id);
    expect(page1Ids.filter((id: string) => page2Ids.includes(id))).toEqual([]);
    expect([...page1Ids, ...page2Ids].sort()).toEqual([...pageIds].sort());

    const beyond = await call(`/api/v1/tickets?tag=page-${suffix}&limit=2&offset=10`, { key: S.fullKey });
    expect(beyond.status).toBe(200);
    expect(beyond.body.data).toEqual([]);
    expect(beyond.body.pagination).toEqual({ limit: 2, offset: 10, hasMore: false });

    const byPriority = await call(`/api/v1/tickets?tag=page-${suffix}&priority=urgent`, { key: S.fullKey });
    expect(byPriority.status).toBe(200);
    expect(byPriority.body.data).toHaveLength(1);
    expect(byPriority.body.data[0].subject).toBe(`Paged ${suffix} 2`);

    const byChannel = await call(`/api/v1/tickets?tag=page-${suffix}&channel=api`, { key: S.fullKey });
    expect(byChannel.status).toBe(200);
    expect(byChannel.body.data).toHaveLength(4);

    const byStatus = await call(`/api/v1/tickets?tag=page-${suffix}&status=closed`, { key: S.fullKey });
    expect(byStatus.status).toBe(200);
    expect(byStatus.body.data).toEqual([]);

    const bySearch = await call(`/api/v1/tickets?q=${encodeURIComponent(`Paged ${suffix}`)}`, { key: S.fullKey });
    expect(bySearch.status).toBe(200);
    expect(bySearch.body.data).toHaveLength(4);

    const defaults = await call(`/api/v1/tickets?tag=page-${suffix}`, { key: S.fullKey });
    expect(defaults.status).toBe(200);
    expect(defaults.body.pagination).toEqual({ limit: 25, offset: 0, hasMore: false });

    // Query validation.
    for (const bad of [
      "limit=0",
      "limit=101",
      "limit=abc",
      "offset=-1",
      "status=bogus",
      "priority=bogus",
      "sort=bogus",
      "unknown=1",
      `departmentId=not-a-uuid`,
      "tag=",
    ]) {
      const res = await call(`/api/v1/tickets?${bad}`, { key: S.fullKey });
      expectApiError(res, 400, "validation_error");
    }
    expectApiError(await call("/api/v1/tickets?tag=", { key: S.fullKey }), 400, "validation_error");

    // Detail shape: explicit projections, never tokens or metadata.
    const detail = await call(`/api/v1/tickets/${S.ticketId}`, { key: S.fullKey });
    expect(detail.status).toBe(200);
    const data = detail.body.data;
    expect(Object.keys(data).sort()).toEqual(["customer", "events", "followers", "messages", "ticket"]);
    expect(data.ticket.id).toBe(S.ticketId);
    expect(data.customer).toBeNull();
    const messageBodies = data.messages.map((m: any) => m.body);
    expect(messageBodies).toContain("First reported via API");
    expect(messageBodies).toContain("We are on it");
    expect(messageBodies).toContain("Internal only");
    expect(data.messages.every((m: any) => typeof m.id === "string" && m.ticketId === S.ticketId)).toBe(true);
    expect(data.events.length).toBeGreaterThanOrEqual(1);
    expect(data.events.every((e: any) => typeof e.type === "string")).toBe(true);
    expect(Array.isArray(data.followers)).toBe(true);
    const serialized = JSON.stringify(data);
    for (const forbidden of ["portalToken", "csatToken", "source", "metadata", "rest-api"]) {
      expect(serialized).not.toContain(forbidden);
    }

    expectApiError(await call(`/api/v1/tickets/${randomUUID()}`, { key: S.fullKey }), 404, "not_found");
    expectApiError(await call("/api/v1/tickets/not-a-uuid", { key: S.fullKey }), 404, "not_found");
  });

  it("validates bodies strictly, caps payloads at 256 KiB and reports structured errors", async () => {
    // Malformed JSON bodies.
    expectApiError(
      await call("/api/v1/tickets", { method: "POST", key: S.fullKey, rawBody: "{not json" }),
      400,
      "invalid_json"
    );
    expectApiError(await call("/api/v1/tickets", { method: "POST", key: S.fullKey, rawBody: "[]" }), 400, "invalid_json");
    expectApiError(await call("/api/v1/tickets", { method: "POST", key: S.fullKey, rawBody: "" }), 400, "invalid_json");
    expectApiError(await call("/api/v1/tickets", { method: "POST", key: S.fullKey, rawBody: "null" }), 400, "invalid_json");

    // Strict schema validation.
    const create = (body: unknown) => call("/api/v1/tickets", { method: "POST", key: S.fullKey, body });
    expectApiError(await create({ body: "No subject" }), 400, "validation_error");
    expectApiError(await create({ subject: "x", body: "Too short subject" }), 400, "validation_error");
    expectApiError(await create({ subject: "No body" }), 400, "validation_error");
    expectApiError(await create({ subject: "Unknown field", body: "Hi", hacked: true }), 400, "validation_error");
    expectApiError(
      await create({ subject: "Bad priority", body: "Hi", priority: "critical" }),
      400,
      "validation_error"
    );
    expectApiError(await create({ subject: "Bad tags", body: "Hi", tags: "vip" }), 400, "validation_error");

    // Oversized payloads are refused before validation.
    const big = JSON.stringify({ subject: "Big ticket", body: "x".repeat(300 * 1024) });
    const tooLarge = await call("/api/v1/tickets", { method: "POST", key: S.fullKey, rawBody: big });
    expectApiError(tooLarge, 413, "payload_too_large");

    // PATCH schemas.
    expectApiError(
      await call(`/api/v1/tickets/${S.ticketId}`, { method: "PATCH", key: S.fullKey, body: {} }),
      400,
      "validation_error"
    );
    expectApiError(
      await call(`/api/v1/tickets/${S.ticketId}`, { method: "PATCH", key: S.fullKey, body: { hacked: true } }),
      400,
      "validation_error"
    );
    expectApiError(
      await call(`/api/v1/tickets/${S.ticketId}`, { method: "PATCH", key: S.fullKey, body: { status: "deleted" } }),
      400,
      "validation_error"
    );
    expectApiError(
      await call(`/api/v1/tickets/${S.ticketId}`, { method: "PATCH", key: S.fullKey, body: { followers: [] } }),
      400,
      "validation_error"
    );
    expectApiError(
      await call(`/api/v1/tickets/${S.ticketId}`, { method: "PATCH", key: S.fullKey, body: { parentTicketId: null } }),
      400,
      "validation_error"
    );

    // Message schema.
    expectApiError(
      await call(`/api/v1/tickets/${S.ticketId}/messages`, { method: "POST", key: S.fullKey, body: { body: "" } }),
      400,
      "validation_error"
    );

    // Missing tickets are 404 not_found for PATCH and messages too.
    expectApiError(
      await call(`/api/v1/tickets/${randomUUID()}`, { method: "PATCH", key: S.fullKey, body: { priority: "low" } }),
      404,
      "not_found"
    );
    expectApiError(await call("/api/v1/tickets/not-a-uuid", { method: "PATCH", key: S.fullKey, body: { priority: "low" } }), 404, "not_found");
    expectApiError(
      await call(`/api/v1/tickets/${randomUUID()}/messages`, { method: "POST", key: S.fullKey, body: { body: "Anyone?" } }),
      404,
      "not_found"
    );

    // None of the rejected creates made it into the workspace.
    const denied = await call(`/api/v1/tickets?q=${encodeURIComponent("Big ticket")}`, { key: S.fullKey });
    expect(denied.status).toBe(200);
    expect(denied.body.data).toEqual([]);
  });

  it("makes POST and PATCH idempotent: replays stored responses and rejects key reuse with different input", async () => {
    const createKey = `idem-create-${suffix}`;
    const createBody = { subject: `Idem create ${suffix}`, body: "Created once" };
    const first = await call("/api/v1/tickets", {
      method: "POST",
      key: S.fullKey,
      headers: { "Idempotency-Key": createKey },
      body: createBody,
    });
    expect(first.status).toBe(201);
    expect(first.headers.get("idempotent-replayed")).toBeNull();
    const idemTicketId = first.body.data.id;

    // Exact replay returns the stored 201 + body and flags the replay.
    const replay = await call("/api/v1/tickets", {
      method: "POST",
      key: S.fullKey,
      headers: { "Idempotency-Key": createKey },
      body: createBody,
    });
    expect(replay.status).toBe(201);
    expect(replay.headers.get("idempotent-replayed")).toBe("true");
    expect(replay.body.data.id).toBe(idemTicketId);

    // Only one ticket exists.
    const search = await call(`/api/v1/tickets?q=${encodeURIComponent(`Idem create ${suffix}`)}&limit=100`, {
      key: S.fullKey,
    });
    expect(search.status).toBe(200);
    expect(search.body.data).toHaveLength(1);
    expect(search.body.data[0].id).toBe(idemTicketId);

    // Same key, different payload → 409 and the original response is preserved.
    const conflict = await call("/api/v1/tickets", {
      method: "POST",
      key: S.fullKey,
      headers: { "Idempotency-Key": createKey },
      body: { subject: `Idem create ${suffix} v2`, body: "Different" },
    });
    expectApiError(conflict, 409, "idempotency_key_reused");
    expect(conflict.headers.get("idempotent-replayed")).toBeNull();

    const replayAfterConflict = await call("/api/v1/tickets", {
      method: "POST",
      key: S.fullKey,
      headers: { "Idempotency-Key": createKey },
      body: createBody,
    });
    expect(replayAfterConflict.status).toBe(201);
    expect(replayAfterConflict.headers.get("idempotent-replayed")).toBe("true");
    expect(replayAfterConflict.body.data.id).toBe(idemTicketId);

    // A fresh key with the same body creates a new ticket.
    const fresh = await call("/api/v1/tickets", {
      method: "POST",
      key: S.fullKey,
      headers: { "Idempotency-Key": `idem-create-2-${suffix}` },
      body: createBody,
    });
    expect(fresh.status).toBe(201);
    expect(fresh.body.data.id).not.toBe(idemTicketId);

    // Idempotency is scoped per API key: another key with the same key value creates its own ticket.
    const createKey2 = await makeKey("Second creator", ["ticket.view", "ticket.create"]);
    const otherKeyRes = await call("/api/v1/tickets", {
      method: "POST",
      key: createKey2.key,
      headers: { "Idempotency-Key": createKey },
      body: createBody,
    });
    expect(otherKeyRes.status).toBe(201);
    expect(otherKeyRes.headers.get("idempotent-replayed")).toBeNull();
    expect(otherKeyRes.body.data.id).not.toBe(idemTicketId);

    // PATCH idempotency.
    const patchKey = `idem-patch-${suffix}`;
    const p1 = await call(`/api/v1/tickets/${idemTicketId}`, {
      method: "PATCH",
      key: S.fullKey,
      headers: { "Idempotency-Key": patchKey },
      body: { category: "billing" },
    });
    expect(p1.status).toBe(200);
    expect(p1.body.data.category).toBe("billing");
    expect(p1.headers.get("idempotent-replayed")).toBeNull();

    const p2 = await call(`/api/v1/tickets/${idemTicketId}`, {
      method: "PATCH",
      key: S.fullKey,
      headers: { "Idempotency-Key": patchKey },
      body: { category: "billing" },
    });
    expect(p2.status).toBe(200);
    expect(p2.headers.get("idempotent-replayed")).toBe("true");
    expect(p2.body).toEqual(p1.body);

    const pConflict = await call(`/api/v1/tickets/${idemTicketId}`, {
      method: "PATCH",
      key: S.fullKey,
      headers: { "Idempotency-Key": patchKey },
      body: { category: "support" },
    });
    expectApiError(pConflict, 409, "idempotency_key_reused");
    expect(pConflict.body.error.message).toContain("different request");
    // The conflicting request was not applied.
    expect((await call(`/api/v1/tickets/${idemTicketId}`, { key: S.fullKey })).body.data.ticket.category).toBe("billing");

    // Stored 4xx responses replay deterministically too.
    const badKey = `idem-bad-${suffix}`;
    const bad1 = await call("/api/v1/tickets", {
      method: "POST",
      key: S.fullKey,
      headers: { "Idempotency-Key": badKey },
      body: { subject: "x" },
    });
    expectApiError(bad1, 400, "validation_error");
    const bad2 = await call("/api/v1/tickets", {
      method: "POST",
      key: S.fullKey,
      headers: { "Idempotency-Key": badKey },
      body: { subject: "x" },
    });
    expectApiError(bad2, 400, "validation_error");
    expect(bad2.headers.get("idempotent-replayed")).toBe("true");
    expect(bad2.body).toEqual(bad1.body);

    // Idempotency-Key format validation (mutating requests only).
    for (const badHeader of ["short", "has space", "a".repeat(256)]) {
      const res = await call("/api/v1/tickets", {
        method: "POST",
        key: S.fullKey,
        headers: { "Idempotency-Key": badHeader },
        body: createBody,
      });
      expectApiError(res, 400, "invalid_idempotency_key");
    }
    // GET ignores the header entirely (even an invalid value).
    const getWithHeader = await call("/api/v1/me", { key: S.fullKey, headers: { "Idempotency-Key": "short" } });
    expect(getWithHeader.status).toBe(200);
  });

  it("rate limits per key with X-RateLimit headers, Retry-After and replays counting toward the quota", async () => {
    const rlKey = await makeKey("Rate limited", ["ticket.view"], { rateLimitPerMinute: 3 });
    const rlIdem = await makeKey("Rate limited idempotent", ["ticket.view", "ticket.create"], { rateLimitPerMinute: 2 });

    // Stay away from the UTC minute boundary so the fixed window does not roll over mid-test.
    const second = new Date().getUTCSeconds();
    if (second >= 45) await sleep((60 - second) * 1000 + 300);

    const r1 = await call("/api/v1/me", { key: rlKey.key });
    expect(r1.status).toBe(200);
    expect(r1.headers.get("x-ratelimit-limit")).toBe("3");
    expect(r1.headers.get("x-ratelimit-remaining")).toBe("2");
    const reset1 = Number(r1.headers.get("x-ratelimit-reset"));
    expect(Number.isFinite(reset1)).toBe(true);
    expect(reset1).toBeGreaterThanOrEqual(Math.floor(Date.now() / 1000) - 1);
    expect(reset1).toBeLessThanOrEqual(Math.ceil(Date.now() / 1000) + 61);

    const r2 = await call("/api/v1/me", { key: rlKey.key });
    expect(r2.status).toBe(200);
    expect(r2.headers.get("x-ratelimit-remaining")).toBe("1");
    expect(r2.headers.get("x-ratelimit-reset")).toBe(String(reset1));

    const r3 = await call("/api/v1/me", { key: rlKey.key });
    expect(r3.status).toBe(200);
    expect(r3.headers.get("x-ratelimit-remaining")).toBe("0");

    const r4 = await call("/api/v1/me", { key: rlKey.key });
    expectApiError(r4, 429, "rate_limit_exceeded");
    expect(r4.headers.get("x-ratelimit-limit")).toBe("3");
    expect(r4.headers.get("x-ratelimit-remaining")).toBe("0");
    const retryAfter = Number(r4.headers.get("retry-after"));
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(r4.body.error.message).toContain("Rate limit");

    // Still blocked within the same window.
    const r5 = await call("/api/v1/tickets", { key: rlKey.key });
    expectApiError(r5, 429, "rate_limit_exceeded");

    // Replays consume quota too: create (1), replay (2), then the next request is blocked.
    const idemKey = `idem-rl-${suffix}`;
    const idemBody = { subject: `Rate limited idem ${suffix}`, body: "One ticket" };
    const c1 = await call("/api/v1/tickets", {
      method: "POST",
      key: rlIdem.key,
      headers: { "Idempotency-Key": idemKey },
      body: idemBody,
    });
    expect(c1.status).toBe(201);
    expect(c1.headers.get("x-ratelimit-remaining")).toBe("1");
    const c2 = await call("/api/v1/tickets", {
      method: "POST",
      key: rlIdem.key,
      headers: { "Idempotency-Key": idemKey },
      body: idemBody,
    });
    expect(c2.status).toBe(201);
    expect(c2.headers.get("idempotent-replayed")).toBe("true");
    expect(c2.headers.get("x-ratelimit-remaining")).toBe("0");
    const c3 = await call("/api/v1/tickets", {
      method: "POST",
      key: rlIdem.key,
      headers: { "Idempotency-Key": idemKey },
      body: idemBody,
    });
    expectApiError(c3, 429, "rate_limit_exceeded");

    // Limits are per key: other keys are unaffected.
    expect((await call("/api/v1/me", { key: S.fullKey })).status).toBe(200);
    expect((await call("/api/v1/me", { key: S.viewKey })).status).toBe(200);
  });

  it("supports key updates, expiry and soft idempotent revocation with audit history", async () => {
    const temp = await makeKey("Temp key", ["ticket.view"]);
    expect((await call("/api/v1/me", { key: temp.key })).status).toBe(200);

    const patched = await S.owner.patch(`/api/manage/api-keys/${temp.row.id}`, {
      name: "Temp key renamed",
      description: "Used for lifecycle checks",
      scopes: ["ticket.reply", "ticket.view", "ticket.reply"],
      rateLimitPerMinute: 30,
    });
    expect(patched.status).toBe(200);
    expect(patched.body.row.name).toBe("Temp key renamed");
    expect(patched.body.row.description).toBe("Used for lifecycle checks");
    expect(patched.body.row.scopes).toEqual(["ticket.view", "ticket.reply"]); // canonical order + dedupe
    expect(patched.body.row.rateLimitPerMinute).toBe(30);
    expect(JSON.stringify(patched.body)).not.toContain(temp.key);

    const meAfter = await call("/api/v1/me", { key: temp.key });
    expect(meAfter.status).toBe(200);
    expect(meAfter.headers.get("x-ratelimit-limit")).toBe("30");
    expect(meAfter.body.data.key.scopes).toEqual(["ticket.view", "ticket.reply"]);

    // No-op update doesn't change updatedAt or write noise.
    const unchanged = await S.owner.patch(`/api/manage/api-keys/${temp.row.id}`, { name: "Temp key renamed" });
    expect(unchanged.status).toBe(200);
    expect(unchanged.body.row.updatedAt).toBe(patched.body.row.updatedAt);

    // Expiry: the key stops working once expiresAt passes.
    const expiring = await makeKey("Expiring key", ["ticket.view"], {
      expiresAt: new Date(Date.now() + 1500).toISOString(),
    });
    expect(expiring.row.expiresAt).toBeTruthy();
    expect((await call("/api/v1/me", { key: expiring.key })).status).toBe(200);
    await sleep(2000);
    expectApiError(await call("/api/v1/me", { key: expiring.key }), 401, "api_key_inactive");

    // Clearing expiry on an active key is allowed; setting a past expiry is not.
    const clearExpiry = await S.owner.patch(`/api/manage/api-keys/${temp.row.id}`, { expiresAt: null });
    expect(clearExpiry.status).toBe(200);
    expect(clearExpiry.body.row.expiresAt).toBeNull();
    expect(
      (await S.owner.patch(`/api/manage/api-keys/${temp.row.id}`, { expiresAt: "2020-01-01T00:00:00.000Z" })).status
    ).toBe(400);

    // Soft revoke: immediately refused, history retained, idempotent, immutable afterwards.
    const revoked = await S.owner.del(`/api/manage/api-keys/${temp.row.id}`);
    expect(revoked.status).toBe(200);
    expect(revoked.body.row.status).toBe("revoked");
    expect(revoked.body.row.revokedAt).toBeTruthy();
    expectApiError(await call("/api/v1/me", { key: temp.key }), 401, "api_key_inactive");
    expectApiError(await call("/api/v1/tickets", { key: temp.key }), 401, "api_key_inactive");

    const again = await S.owner.del(`/api/manage/api-keys/${temp.row.id}`);
    expect(again.status).toBe(200);
    expect(again.body.row.revokedAt).toBe(revoked.body.row.revokedAt);

    const afterRevoke = await S.owner.get(`/api/manage/api-keys/${temp.row.id}`);
    expect(afterRevoke.status).toBe(200);
    expect(afterRevoke.body.row.status).toBe("revoked");
    expect(afterRevoke.body.row.name).toBe("Temp key renamed");
    const listAfter = await S.owner.get("/api/manage/api-keys");
    expect(listAfter.body.rows.some((r: any) => r.id === temp.row.id && r.status === "revoked")).toBe(true);

    expect((await S.owner.patch(`/api/manage/api-keys/${temp.row.id}`, { name: "Nope" })).status).toBe(409);
    expect((await S.owner.del(`/api/manage/api-keys/${randomUUID()}`)).status).toBe(404);
    expect((await S.owner.del("/api/manage/api-keys/not-a-uuid")).status).toBe(404);

    // Audit trail records update + revoke, never the secret.
    const audit = await S.owner.get("/api/org/audit?limit=200");
    const entries = (audit.body.entries ?? []) as any[];
    expect(entries.some((e) => e.action === "api_key.updated" && e.entityId === temp.row.id)).toBe(true);
    expect(entries.some((e) => e.action === "api_key.revoked" && e.entityId === temp.row.id)).toBe(true);
    expect(JSON.stringify(entries)).not.toContain(temp.key);
  });

  it("cascades live RBAC changes to API keys: role revocation, deactivation and restoration", async () => {
    const created = await S.admin2.post("/api/manage/api-keys", {
      name: "Admin2 key",
      scopes: ["ticket.view", "ticket.create"],
    });
    expect(created.status).toBe(201);
    const key = created.body.key as string;
    expect((await call("/api/v1/me", { key })).status).toBe(200);
    expect((await call("/api/v1/tickets", { key })).status).toBe(200);

    // Revoke admin2's tenant_admin assignment → the key authenticates but loses all permissions.
    const assignments = await S.owner.get("/api/org/assignments");
    expect(assignments.status).toBe(200);
    const adminAssignment = assignments.body.assignments.find(
      (a: any) => a.userId === S.admin2Id && a.roleKey === "tenant_admin"
    );
    expect(adminAssignment).toBeTruthy();
    expect((await S.owner.del(`/api/org/assignments/${adminAssignment.id}`)).status).toBe(200);

    const strippedMe = await call("/api/v1/me", { key });
    expect(strippedMe.status).toBe(200);
    expect(strippedMe.body.data.effectivePermissions).toEqual([]);
    const stripped = await call("/api/v1/tickets", { key });
    expectApiError(stripped, 403, "insufficient_scope");
    expect(stripped.body.error.message).toContain("ticket.view");

    // Deactivate the key owner → owner_inactive (401), even with a live key.
    expect((await S.owner.patch(`/api/agents/${S.admin2Id}`, { isActive: false })).status).toBe(200);
    expectApiError(await call("/api/v1/me", { key }), 401, "owner_inactive");

    // Reactivate without a role → still no permissions.
    expect((await S.owner.patch(`/api/agents/${S.admin2Id}`, { isActive: true })).status).toBe(200);
    expect((await call("/api/v1/me", { key })).status).toBe(200);
    expectApiError(await call("/api/v1/tickets", { key }), 403, "insufficient_scope");

    // Re-granting the tenant_admin role restores the key's effective permissions immediately.
    const reassign = await S.owner.post("/api/org/assignments", {
      userId: S.admin2Id,
      roleId: S.roles.tenant_admin,
      scopeType: "tenant",
    });
    expect(reassign.status).toBe(201);
    const restored = await call("/api/v1/me", { key });
    expect(restored.status).toBe(200);
    expect(restored.body.data.effectivePermissions).toEqual(["ticket.create", "ticket.view"]);
    expect((await call("/api/v1/tickets", { key })).status).toBe(200);
  });

  it("isolates tenants across tickets, keys and management routes", async () => {
    const createdB = await S.ownerB.post("/api/manage/api-keys", {
      name: "Tenant B key",
      scopes: ["ticket.view", "ticket.create", "ticket.update", "ticket.reply"],
    });
    expect(createdB.status).toBe(201);
    S.bKey = createdB.body.key;
    S.bKeyId = createdB.body.row.id;

    const meB = await call("/api/v1/me", { key: S.bKey });
    expect(meB.status).toBe(200);
    expect(meB.body.data.owner.id).toBe(S.ownerBId);
    expect(meB.body.data.key.id).toBe(S.bKeyId);

    // B creates its own ticket; A's tickets never appear in B's list.
    const ticketB = await call("/api/v1/tickets", {
      method: "POST",
      key: S.bKey,
      body: { subject: `B secret ${suffix}`, body: "Tenant B only" },
    });
    expect(ticketB.status).toBe(201);
    S.bTicketId = ticketB.body.data.id;

    const listB = await call("/api/v1/tickets?limit=100", { key: S.bKey });
    expect(listB.status).toBe(200);
    const idsB = listB.body.data.map((t: any) => t.id);
    expect(idsB).toContain(S.bTicketId);
    expect(idsB).not.toContain(S.ticketId);

    // Cross-tenant ticket access is indistinguishable from missing.
    expectApiError(await call(`/api/v1/tickets/${S.ticketId}`, { key: S.bKey }), 404, "not_found");
    expectApiError(
      await call(`/api/v1/tickets/${S.ticketId}`, { method: "PATCH", key: S.bKey, body: { priority: "low" } }),
      404,
      "not_found"
    );
    expectApiError(
      await call(`/api/v1/tickets/${S.ticketId}/messages`, { method: "POST", key: S.bKey, body: { body: "Cross-tenant" } }),
      404,
      "not_found"
    );
    expectApiError(await call(`/api/v1/tickets/${S.bTicketId}`, { key: S.fullKey }), 404, "not_found");
    expectApiError(
      await call(`/api/v1/tickets/${S.bTicketId}`, { method: "PATCH", key: S.fullKey, body: { priority: "low" } }),
      404,
      "not_found"
    );

    // Cross-tenant key management is not found either.
    const listKeysB = await S.ownerB.get("/api/manage/api-keys");
    expect(listKeysB.status).toBe(200);
    expect(listKeysB.body.rows.map((r: any) => r.id)).toEqual([S.bKeyId]);
    expect((await S.ownerB.get(`/api/manage/api-keys/${S.fullKeyId}`)).status).toBe(404);
    expect((await S.ownerB.patch(`/api/manage/api-keys/${S.fullKeyId}`, { name: "Stolen" })).status).toBe(404);
    expect((await S.ownerB.del(`/api/manage/api-keys/${S.fullKeyId}`)).status).toBe(404);
    expect((await S.owner.get(`/api/manage/api-keys/${S.bKeyId}`)).status).toBe(404);
    expect((await S.owner.del(`/api/manage/api-keys/${S.bKeyId}`)).status).toBe(404);
    // A's key still works and B's name was untouched.
    expect((await call("/api/v1/me", { key: S.fullKey })).status).toBe(200);
    expect((await S.ownerB.get(`/api/manage/api-keys/${S.bKeyId}`)).body.row.name).toBe("Tenant B key");
  });

  it("honours the restApi feature flag as a kill switch while keeping key records manageable", async () => {
    // Settings pages render with the flag on (A) and off (B later).
    expect((await S.owner.get("/dashboard/settings")).status).toBe(200);

    const off = await S.ownerB.patch("/api/settings", { features: { restApi: false } });
    expect(off.status).toBe(200);
    expect(off.body.features.restApi).toBe(false);

    // Public API is refused for every key while disabled.
    expectApiError(await call("/api/v1/me", { key: S.bKey }), 403, "feature_disabled");
    expectApiError(
      await call("/api/v1/tickets", { method: "POST", key: S.bKey, body: { subject: "Flag off", body: "Denied" } }),
      403,
      "feature_disabled"
    );

    // New keys and config changes are refused…
    const createWhileOff = await S.ownerB.post("/api/manage/api-keys", { name: "Blocked", scopes: ["ticket.view"] });
    expect(createWhileOff.status).toBe(403);
    expect((await S.ownerB.patch(`/api/manage/api-keys/${S.bKeyId}`, { name: "Blocked rename" })).status).toBe(403);

    // …but existing key records stay readable/revocable and the settings page still renders.
    const listWhileOff = await S.ownerB.get("/api/manage/api-keys");
    expect(listWhileOff.status).toBe(200);
    expect(listWhileOff.body.rows.map((r: any) => r.id)).toContain(S.bKeyId);
    expect((await S.ownerB.get(`/api/manage/api-keys/${S.bKeyId}`)).status).toBe(200);
    expect((await S.ownerB.get("/dashboard/settings")).status).toBe(200);
    const revokeWhileOff = await S.ownerB.del(`/api/manage/api-keys/${S.bKeyId}`);
    expect(revokeWhileOff.status).toBe(200);
    expect(revokeWhileOff.body.row.status).toBe("revoked");

    // Re-enabling the flag: the revoked key stays dead, fresh keys work again.
    const on = await S.ownerB.patch("/api/settings", { features: { restApi: true } });
    expect(on.status).toBe(200);
    expectApiError(await call("/api/v1/me", { key: S.bKey }), 401, "api_key_inactive");

    const freshB = await S.ownerB.post("/api/manage/api-keys", { name: "Tenant B fresh", scopes: ["ticket.view"] });
    expect(freshB.status).toBe(201);
    expect((await call("/api/v1/me", { key: freshB.body.key })).status).toBe(200);
    expect((await S.ownerB.patch(`/api/manage/api-keys/${S.bKeyId}`, { name: "Still revoked" })).status).toBe(409);
  });
});
