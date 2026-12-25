/**
 * Phase 2f - SCIM 2.0 provisioning (live server, opt-in).
 *
 * Run with a dev server + local database:
 *   RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001 npx vitest run tests/scim-http.test.ts
 *
 * Covers SCIM token management RBAC, bearer authentication, discovery
 * endpoints, Users/Groups CRUD + PATCH/PUT, filtering/pagination/sorting,
 * soft deactivation, tenant isolation and the `scim` feature-flag kill switch.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { Client, sleep } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;
const BASE = process.env.RBAC_BASE_URL || "http://localhost:3000";
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

type ScimResult = { status: number; body: any; headers: Headers };

async function scim(
  path: string,
  opts: { method?: string; token?: string; body?: unknown; rawBody?: string; headers?: Record<string, string> } = {}
): Promise<ScimResult> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  let body: BodyInit | undefined;
  if (opts.rawBody !== undefined) {
    headers["content-type"] = "application/scim+json";
    body = opts.rawBody;
  } else if (opts.body !== undefined) {
    headers["content-type"] = "application/scim+json";
    body = JSON.stringify(opts.body);
  }
  const res = await fetch(`${BASE}/api/scim/v2${path}`, { method: opts.method ?? "GET", headers, body });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text.slice(0, 500) };
  }
  return { status: res.status, body: json, headers: res.headers };
}

function expectScimError(res: ScimResult, status: number, scimType?: string) {
  expect(res.status).toBe(status);
  expect(res.body?.schemas).toContain("urn:ietf:params:scim:api:messages:2.0:Error");
  expect(res.body?.status).toBe(String(status));
  expect(typeof res.body?.detail).toBe("string");
  expect(res.body.detail.length).toBeGreaterThan(0);
  if (scimType) expect(res.body?.scimType).toBe(scimType);
  expect(res.headers.get("content-type") ?? "").toContain("application/scim+json");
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

run("Phase 2f SCIM 2.0 provisioning (live server)", () => {
  const S: Record<string, any> = {};

  beforeAll(async () => {
    S.owner = new Client("scim-owner");
    const signupA = await S.owner.post("/api/auth/signup", {
      company: `SCIM ${suffix}`,
      name: "SCIM Owner",
      email: email("owner"),
      password: PASSWORD,
    });
    expect(signupA.status).toBe(201);
    const sessionA = await S.owner.login(email("owner"), PASSWORD);
    S.ownerId = sessionA.user.id as string;

    S.agent = (await invite(S.owner, { name: "SCIM Agent", email: email("agent"), roleKey: "agent", scopeType: "tenant" })).client;
    S.manager = (await invite(S.owner, { name: "SCIM Manager", email: email("manager"), roleKey: "department_manager", scopeType: "tenant" })).client;
    S.auditor = (await invite(S.owner, { name: "SCIM Auditor", email: email("auditor"), roleKey: "auditor", scopeType: "tenant" })).client;

    S.ownerB = new Client("scim-owner-b");
    const signupB = await S.ownerB.post("/api/auth/signup", {
      company: `SCIM B ${suffix}`,
      name: "SCIM Owner B",
      email: email("b-owner"),
      password: PASSWORD,
    });
    expect(signupB.status).toBe(201);
    await S.ownerB.login(email("b-owner"), PASSWORD);
  });

  it("enforces SCIM token management RBAC and hides secrets", async () => {
    expect((await S.agent.get("/api/manage/scim-tokens")).status).toBe(403);
    expect((await S.agent.post("/api/manage/scim-tokens", { name: "Agent token" })).status).toBe(403);
    expect((await S.manager.get("/api/manage/scim-tokens")).status).toBe(403);
    expect((await S.manager.post("/api/manage/scim-tokens", { name: "Manager token" })).status).toBe(403);

    const auditorList = await S.auditor.get("/api/manage/scim-tokens");
    expect(auditorList.status).toBe(200);
    expect((await S.auditor.post("/api/manage/scim-tokens", { name: "Auditor token" })).status).toBe(403);

    const created = await S.owner.post("/api/manage/scim-tokens", {
      name: "Entra ID",
      description: "Integration suite",
    });
    expect(created.status).toBe(201);
    expect(created.body.token).toMatch(/^dns_[0-9a-f]{16}_[A-Za-z0-9_-]{43}$/);
    expect(created.body.row).toMatchObject({ name: "Entra ID", status: "active" });
    expect(created.body.row.prefix).toMatch(/^dns_[0-9a-f]{16}$/);
    expect(JSON.stringify(created.body)).not.toMatch(/secretHash|tokenId/i);
    S.tokenA = created.body.token as string;
    S.tokenAId = created.body.row.id as string;

    const list = await S.owner.get("/api/manage/scim-tokens");
    expect(list.status).toBe(200);
    expect(list.body.rows.some((r: any) => r.id === S.tokenAId)).toBe(true);
    expect(JSON.stringify(list.body)).not.toContain(S.tokenA);

    const detail = await S.owner.get(`/api/manage/scim-tokens/${S.tokenAId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.row.id).toBe(S.tokenAId);
    expect(JSON.stringify(detail.body)).not.toContain(S.tokenA);

    expect((await S.owner.post("/api/manage/scim-tokens", { name: "x" })).status).toBe(400);
    expect((await S.owner.post("/api/manage/scim-tokens", { name: "Past", expiresAt: "2020-01-01T00:00:00.000Z" })).status).toBe(400);

    const noop = await S.owner.patch(`/api/manage/scim-tokens/${S.tokenAId}`, { name: "Entra ID" });
    expect(noop.status).toBe(200);
    const renamed = await S.owner.patch(`/api/manage/scim-tokens/${S.tokenAId}`, { description: "Updated description" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.row.description).toBe("Updated description");

    // Tenant isolation for token management
    expect((await S.ownerB.get(`/api/manage/scim-tokens/${S.tokenAId}`)).status).toBe(404);
    expect((await S.ownerB.patch(`/api/manage/scim-tokens/${S.tokenAId}`, { name: "Hijack" })).status).toBe(404);
    expect((await S.ownerB.del(`/api/manage/scim-tokens/${S.tokenAId}`)).status).toBe(404);
  });

  it("rejects missing, malformed, unknown, tampered, revoked and expired tokens", async () => {
    expectScimError(await scim("/Users"), 401);
    expect((await scim("/Users")).headers.get("www-authenticate")).toBe("Bearer");

    expectScimError(
      await scim("/Users", { headers: { authorization: "Basic dXNlcjpwYXNz" } }),
      401
    );
    expectScimError(await scim("/Users", { token: "not-a-token" }), 401);
    expectScimError(await scim("/Users", { token: `dns_${"0".repeat(16)}_${"A".repeat(43)}` }), 401);

    const tampered = S.tokenA.slice(0, -1) + (S.tokenA.endsWith("A") ? "B" : "A");
    expectScimError(await scim("/Users", { token: tampered }), 401);

    // Revoke a dedicated token: it must stop working immediately and DELETE is idempotent.
    const extra = await S.owner.post("/api/manage/scim-tokens", { name: "Temporary" });
    expect(extra.status).toBe(201);
    expect((await scim("/ServiceProviderConfig", { token: extra.body.token })).status).toBe(200);

    const revoked = await S.owner.del(`/api/manage/scim-tokens/${extra.body.row.id}`);
    expect(revoked.status).toBe(200);
    expect(revoked.body.row.status).toBe("revoked");
    expect(revoked.body.row.revokedAt).toBeTruthy();
    const revokedAgain = await S.owner.del(`/api/manage/scim-tokens/${extra.body.row.id}`);
    expect(revokedAgain.status).toBe(200);
    expect(revokedAgain.body.row.revokedAt).toBe(revoked.body.row.revokedAt);
    expect((await S.owner.patch(`/api/manage/scim-tokens/${extra.body.row.id}`, { name: "Nope" })).status).toBe(409);
    expectScimError(await scim("/Users", { token: extra.body.token }), 401);

    // Expired token
    const shortLived = await S.owner.post("/api/manage/scim-tokens", {
      name: "Short lived",
      expiresAt: new Date(Date.now() + 1200).toISOString(),
    });
    expect(shortLived.status).toBe(201);
    await sleep(1600);
    expectScimError(await scim("/Users", { token: shortLived.body.token }), 401);
  });

  it("serves discovery endpoints for authenticated tokens", async () => {
    const spc = await scim("/ServiceProviderConfig", { token: S.tokenA });
    expect(spc.status).toBe(200);
    expect(spc.body.schemas).toContain("urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig");
    expect(spc.body.patch.supported).toBe(true);
    expect(spc.body.filter.supported).toBe(true);
    expect(spc.body.sort.supported).toBe(true);
    expect(spc.body.authenticationSchemes[0].type).toBe("oauthbearer");

    const schemas = await scim("/Schemas", { token: S.tokenA });
    expect(schemas.status).toBe(200);
    expect(schemas.body.totalResults).toBe(2);
    expect(schemas.body.Resources.map((s: any) => s.name).sort()).toEqual(["Group", "User"]);

    const types = await scim("/ResourceTypes", { token: S.tokenA });
    expect(types.status).toBe(200);
    expect(types.body.Resources.map((r: any) => r.endpoint).sort()).toEqual(["/Groups", "/Users"]);
  });

  it("creates, lists, filters, paginates, updates and soft-deletes users", async () => {
    const user1Email = email("ada");
    const created = await scim("/Users", {
      method: "POST",
      token: S.tokenA,
      body: {
        schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
        userName: user1Email,
        externalId: `ext-ada-${suffix}`,
        name: { givenName: "Ada", familyName: "Lovelace" },
        title: "Engineer",
        active: true,
      },
    });
    expect(created.status).toBe(201);
    expect(created.headers.get("location")).toContain(`/api/scim/v2/Users/${created.body.id}`);
    expect(created.body).toMatchObject({
      userName: user1Email,
      displayName: "Ada Lovelace",
      title: "Engineer",
      active: true,
      externalId: `ext-ada-${suffix}`,
    });
    expect(created.body.emails[0]).toMatchObject({ value: user1Email, type: "work", primary: true });
    S.user1Id = created.body.id as string;
    S.user1Email = user1Email;

    // Case-insensitive duplicate userName and externalId -> 409 uniqueness
    expectScimError(
      await scim("/Users", {
        method: "POST",
        token: S.tokenA,
        body: { userName: user1Email.toUpperCase(), displayName: "Duplicate" },
      }),
      409,
      "uniqueness"
    );
    expectScimError(
      await scim("/Users", {
        method: "POST",
        token: S.tokenA,
        body: { userName: email("other"), displayName: "Other", externalId: `ext-ada-${suffix}` },
      }),
      409,
      "uniqueness"
    );
    expectScimError(await scim("/Users", { method: "POST", token: S.tokenA, body: { displayName: "No username" } }), 400, "invalidValue");
    expectScimError(
      await scim("/Users", { method: "POST", token: S.tokenA, body: { userName: "not-an-email" } }),
      400,
      "invalidValue"
    );

    const user2Email = email("grace");
    const created2 = await scim("/Users", {
      method: "POST",
      token: S.tokenA,
      body: { userName: user2Email, displayName: "Grace Hopper", title: "Admiral", externalId: `ext-grace-${suffix}` },
    });
    expect(created2.status).toBe(201);
    S.user2Id = created2.body.id as string;

    const user3Email = email("katherine");
    const created3 = await scim("/Users", {
      method: "POST",
      token: S.tokenA,
      body: { userName: user3Email, displayName: "Katherine Johnson" },
    });
    expect(created3.status).toBe(201);
    S.user3Id = created3.body.id as string;

    // List + filter + sort + pagination
    const list = await scim("/Users", { token: S.tokenA });
    expect(list.status).toBe(200);
    expect(list.body.schemas).toContain("urn:ietf:params:scim:api:messages:2.0:ListResponse");
    expect(list.body.totalResults).toBeGreaterThanOrEqual(4); // owner + 3 SCIM users
    expect(list.body.Resources.some((u: any) => u.id === S.user1Id)).toBe(true);
    expect(JSON.stringify(list.body)).not.toMatch(/passwordHash|mfaSecret/i);

    const filtered = await scim(`/Users?filter=${encodeURIComponent(`userName eq "${user1Email}"`)}`, { token: S.tokenA });
    expect(filtered.status).toBe(200);
    expect(filtered.body.totalResults).toBe(1);
    expect(filtered.body.Resources[0].id).toBe(S.user1Id);

    const byExternal = await scim(`/Users?filter=${encodeURIComponent(`externalId eq "ext-grace-${suffix}"`)}`, { token: S.tokenA });
    expect(byExternal.status).toBe(200);
    expect(byExternal.body.totalResults).toBe(1);
    expect(byExternal.body.Resources[0].id).toBe(S.user2Id);

    expectScimError(await scim(`/Users?filter=${encodeURIComponent('password eq "x"')}`, { token: S.tokenA }), 400, "invalidFilter");
    expectScimError(await scim(`/Users?filter=${encodeURIComponent("userName eq")}`, { token: S.tokenA }), 400, "invalidFilter");
    expectScimError(await scim("/Users?startIndex=0", { token: S.tokenA }), 400, "invalidValue");
    expectScimError(await scim("/Users?sortBy=password", { token: S.tokenA }), 400, "invalidValue");

    const paged = await scim("/Users?startIndex=1&count=1&sortBy=userName&sortOrder=ascending", { token: S.tokenA });
    expect(paged.status).toBe(200);
    expect(paged.body.startIndex).toBe(1);
    expect(paged.body.itemsPerPage).toBe(1);
    expect(paged.body.Resources).toHaveLength(1);
    const page2 = await scim("/Users?startIndex=2&count=1&sortBy=userName&sortOrder=ascending", { token: S.tokenA });
    expect(page2.body.Resources[0].id).not.toBe(paged.body.Resources[0].id);

    // GET by id, cross-tenant and malformed ids
    expect((await scim(`/Users/${S.user1Id}`, { token: S.tokenA })).status).toBe(200);
    expectScimError(await scim(`/Users/not-a-uuid`, { token: S.tokenA }), 404);

    // Tenant B sees none of tenant A's users and gets its own token
    const tokenB = await S.ownerB.post("/api/manage/scim-tokens", { name: "Tenant B" });
    expect(tokenB.status).toBe(201);
    S.tokenB = tokenB.body.token as string;
    const listB = await scim("/Users", { token: S.tokenB });
    expect(listB.status).toBe(200);
    expect(listB.body.Resources.every((u: any) => u.id !== S.user1Id)).toBe(true);
    expectScimError(await scim(`/Users/${S.user1Id}`, { token: S.tokenB }), 404);
    expectScimError(await scim(`/Users/${S.user1Id}`, { method: "PATCH", token: S.tokenB, body: { Operations: [{ op: "replace", path: "active", value: false }] } }), 404);

    // Entra-style PATCH: deactivate, rename, title/externalId/email updates
    const deactivated = await scim(`/Users/${S.user1Id}`, {
      method: "PATCH",
      token: S.tokenA,
      body: {
        schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
        Operations: [
          { op: "Replace", path: "active", value: "False" },
          { op: "Replace", path: "name.givenName", value: "Augusta" },
          { op: "Replace", path: "title", value: "Principal Engineer" },
          { op: "Replace", path: "externalId", value: `ext-ada-2-${suffix}` },
          { op: "Replace", path: "emails", value: [{ value: email("augusta"), primary: true }] },
        ],
      },
    });
    expect(deactivated.status).toBe(200);
    expect(deactivated.body).toMatchObject({
      id: S.user1Id,
      displayName: "Augusta Lovelace",
      title: "Principal Engineer",
      externalId: `ext-ada-2-${suffix}`,
      active: false,
    });
    expect(deactivated.body.emails[0].value).toBe(email("augusta"));

    const reactivated = await scim(`/Users/${S.user1Id}`, {
      method: "PATCH",
      token: S.tokenA,
      body: { Operations: [{ op: "Replace", path: "active", value: true }] },
    });
    expect(reactivated.status).toBe(200);
    expect(reactivated.body.active).toBe(true);

    const pathless = await scim(`/Users/${S.user1Id}`, {
      method: "PATCH",
      token: S.tokenA,
      body: { Operations: [{ op: "Replace", value: { displayName: "Ada King", title: null } }] },
    });
    expect(pathless.status).toBe(400);
    expectScimError(pathless, 400, "invalidValue");

    const removed = await scim(`/Users/${S.user1Id}`, {
      method: "PATCH",
      token: S.tokenA,
      body: {
        Operations: [
          { op: "Replace", value: { displayName: "Ada King" } },
          { op: "Remove", path: "title" },
          { op: "Remove", path: "externalId" },
        ],
      },
    });
    expect(removed.status).toBe(200);
    expect(removed.body).toMatchObject({ displayName: "Ada King", active: true });
    expect(removed.body.title).toBeUndefined();
    expect(removed.body.externalId).toBeUndefined();

    // PUT full replace
    const replaced = await scim(`/Users/${S.user2Id}`, {
      method: "PUT",
      token: S.tokenA,
      body: {
        userName: email("grace2"),
        displayName: "Grace Murray Hopper",
        title: "Rear Admiral",
        externalId: `ext-grace-2-${suffix}`,
        active: false,
      },
    });
    expect(replaced.status).toBe(200);
    expect(replaced.body).toMatchObject({
      userName: email("grace2"),
      displayName: "Grace Murray Hopper",
      title: "Rear Admiral",
      active: false,
    });

    // The last active tenant admin cannot be deactivated through SCIM.
    const lastAdmin = await scim(`/Users/${S.ownerId}`, {
      method: "PATCH",
      token: S.tokenA,
      body: { Operations: [{ op: "Replace", path: "active", value: false }] },
    });
    expect(lastAdmin.status).toBe(400);

    // DELETE is soft (inactive) and idempotent.
    const deleted = await scim(`/Users/${S.user3Id}`, { method: "DELETE", token: S.tokenA });
    expect(deleted.status).toBe(204);
    expect(deleted.body).toBeNull();
    const afterDelete = await scim(`/Users/${S.user3Id}`, { token: S.tokenA });
    expect(afterDelete.status).toBe(200);
    expect(afterDelete.body.active).toBe(false);
    expect((await scim(`/Users/${S.user3Id}`, { method: "DELETE", token: S.tokenA })).status).toBe(204);
  });

  it("provisions groups and reconciles members through PATCH/PUT/DELETE", async () => {
    const groupName = `Support Tier 2 ${suffix}`;
    // The users test left user2 inactive (PUT active:false) and user3 soft-deleted;
    // SCIM group membership only links active users, so reactivate both first.
    for (const userId of [S.user2Id, S.user3Id]) {
      const re = await scim(`/Users/${userId}`, {
        method: "PATCH",
        token: S.tokenA,
        body: { Operations: [{ op: "Replace", path: "active", value: true }] },
      });
      expect(re.status).toBe(200);
    }
    const created = await scim("/Groups", {
      method: "POST",
      token: S.tokenA,
      body: {
        schemas: ["urn:ietf:params:scim:schemas:core:2.0:Group"],
        displayName: groupName,
        externalId: `grp-${suffix}`,
        members: [{ value: S.user1Id }, { value: S.user2Id }],
      },
    });
    expect(created.status).toBe(201);
    expect(created.headers.get("location")).toContain(`/api/scim/v2/Groups/${created.body.id}`);
    expect(created.body).toMatchObject({ displayName: groupName, externalId: `grp-${suffix}` });
    expect(created.body.members).toHaveLength(2);
    expect(created.body.members[0]).toMatchObject({ value: expect.any(String), display: expect.any(String) });
    expect(created.body.members[0].$ref).toContain("/api/scim/v2/Users/");
    S.groupId = created.body.id as string;

    expectScimError(
      await scim("/Groups", { method: "POST", token: S.tokenA, body: { displayName: groupName.toUpperCase() } }),
      409,
      "uniqueness"
    );
    expectScimError(
      await scim("/Groups", { method: "POST", token: S.tokenA, body: { displayName: "Dup external", externalId: `grp-${suffix}` } }),
      409,
      "uniqueness"
    );
    expectScimError(await scim("/Groups", { method: "POST", token: S.tokenA, body: { displayName: "" } }), 400, "invalidValue");

    const list = await scim("/Groups", { token: S.tokenA });
    expect(list.status).toBe(200);
    expect(list.body.Resources.some((g: any) => g.id === S.groupId)).toBe(true);

    const filtered = await scim(`/Groups?filter=${encodeURIComponent(`displayName eq "${groupName}"`)}`, { token: S.tokenA });
    expect(filtered.status).toBe(200);
    expect(filtered.body.totalResults).toBe(1);
    expect(filtered.body.Resources[0].id).toBe(S.groupId);
    expectScimError(await scim(`/Groups?filter=${encodeURIComponent('members eq "x"')}`, { token: S.tokenA }), 400, "invalidFilter");

    // Cross-tenant isolation
    expectScimError(await scim(`/Groups/${S.groupId}`, { token: S.tokenB }), 404);
    const listB = await scim("/Groups", { token: S.tokenB });
    expect(listB.body.Resources.every((g: any) => g.id !== S.groupId)).toBe(true);

    // Entra-style member add
    const added = await scim(`/Groups/${S.groupId}`, {
      method: "PATCH",
      token: S.tokenA,
      body: {
        schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
        Operations: [{ op: "Add", path: "members", value: [{ value: S.user3Id }] }],
      },
    });
    expect(added.status).toBe(200);
    expect(added.body.members.map((m: any) => m.value).sort()).toEqual([S.user1Id, S.user2Id, S.user3Id].sort());

    // Deactivated users are excluded from group members; reactivation restores membership.
    await scim(`/Users/${S.user3Id}`, {
      method: "PATCH",
      token: S.tokenA,
      body: { Operations: [{ op: "Replace", path: "active", value: true }] },
    });
    const afterReactivate = await scim(`/Groups/${S.groupId}`, { token: S.tokenA });
    expect(afterReactivate.body.members.map((m: any) => m.value)).toContain(S.user3Id);
    await scim(`/Users/${S.user3Id}`, {
      method: "PATCH",
      token: S.tokenA,
      body: { Operations: [{ op: "Replace", path: "active", value: false }] },
    });
    const afterDeactivate = await scim(`/Groups/${S.groupId}`, { token: S.tokenA });
    expect(afterDeactivate.body.members.map((m: any) => m.value)).not.toContain(S.user3Id);

    // Remove by value filter
    const removedFilter = await scim(`/Groups/${S.groupId}`, {
      method: "PATCH",
      token: S.tokenA,
      body: { Operations: [{ op: "Remove", path: `members[value eq "${S.user2Id}"]` }] },
    });
    expect(removedFilter.status).toBe(200);
    expect(removedFilter.body.members.map((m: any) => m.value)).toEqual([S.user1Id]);

    // Replace displayName/externalId and members list
    const replaced = await scim(`/Groups/${S.groupId}`, {
      method: "PATCH",
      token: S.tokenA,
      body: {
        Operations: [
          { op: "Replace", path: "displayName", value: `${groupName} Renamed` },
          { op: "Replace", path: "externalId", value: `grp-2-${suffix}` },
          { op: "Replace", path: "members", value: [{ value: S.user2Id }] },
        ],
      },
    });
    expect(replaced.status).toBe(200);
    expect(replaced.body).toMatchObject({ displayName: `${groupName} Renamed`, externalId: `grp-2-${suffix}` });
    expect(replaced.body.members.map((m: any) => m.value)).toEqual([S.user2Id]);

    // PUT full replace
    const put = await scim(`/Groups/${S.groupId}`, {
      method: "PUT",
      token: S.tokenA,
      body: { displayName: `${groupName} Final`, members: [{ value: S.user1Id }] },
    });
    expect(put.status).toBe(200);
    expect(put.body.displayName).toBe(`${groupName} Final`);
    expect(put.body.members.map((m: any) => m.value)).toEqual([S.user1Id]);
    expect(put.body.externalId).toBeUndefined();

    // DELETE is soft (hidden from SCIM) and idempotent.
    const deleted = await scim(`/Groups/${S.groupId}`, { method: "DELETE", token: S.tokenA });
    expect(deleted.status).toBe(204);
    expectScimError(await scim(`/Groups/${S.groupId}`, { token: S.tokenA }), 404);
    const afterDelete = await scim("/Groups", { token: S.tokenA });
    expect(afterDelete.body.Resources.every((g: any) => g.id !== S.groupId)).toBe(true);
    expect((await scim(`/Groups/${S.groupId}`, { method: "DELETE", token: S.tokenA })).status).toBe(204);
  });

  it("honours the scim feature flag as a kill switch", async () => {
    const off = await S.owner.patch("/api/settings", { features: { scim: false } });
    expect(off.status).toBe(200);

    const blocked = await scim("/Users", { token: S.tokenA });
    expectScimError(blocked, 403);
    expect(blocked.body.detail).toContain("not enabled");

    // Existing tokens remain visible and revocable during an incident; creation is refused.
    expect((await S.owner.get("/api/manage/scim-tokens")).status).toBe(200);
    expect((await S.owner.post("/api/manage/scim-tokens", { name: "Blocked token" })).status).toBe(403);

    const on = await S.owner.patch("/api/settings", { features: { scim: true } });
    expect(on.status).toBe(200);
    expect((await scim("/Users", { token: S.tokenA })).status).toBe(200);
  });
});
