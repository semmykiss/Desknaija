/**
 * Phase 1c — attachments HTTP matrix.
 *
 * Opt-in: requires a running dev server (ATTACHMENT_MAX_MB=1 in .env.local
 * keeps the oversize test fast) and the local database. Run with
 * `RBAC_E2E=1 npx vitest run tests/attachments-http.test.ts`.
 */
import { describe, expect, it, beforeAll } from "vitest";
import { Client } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;

const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

run("Phase 1c attachments (live server)", () => {
  const S: Record<string, any> = {};

  async function invite(owner: Client, input: { name: string; email: string; roleKey: string; scopeType: string; scopeId?: string | null }) {
    const res = await owner.post("/api/agents/invite", { name: input.name, email: input.email, roleKey: input.roleKey, scopeType: input.scopeType, scopeId: input.scopeId ?? null });
    if (res.status !== 201 || !res.body?.link) throw new Error(`Invite failed (${res.status}): ${JSON.stringify(res.body)}`);
    const token = String(res.body.link).split("/invite/")[1];
    const client = new Client(input.name);
    const accept = await client.post(`/api/invite/${token}`, { name: input.name, password: PASSWORD });
    if (accept.status !== 201) throw new Error(`Invite accept failed (${accept.status}): ${JSON.stringify(accept.body)}`);
    await client.login(input.email, PASSWORD);
    return client;
  }

  beforeAll(async () => {
    S.owner = new Client("att-owner");
    const signup = await S.owner.post("/api/auth/signup", {
      company: `Attachments ${suffix}`,
      name: "Att Owner",
      email: email("att-owner"),
      password: PASSWORD,
    });
    expect(signup.status).toBe(201);
    await S.owner.login(email("att-owner"), PASSWORD);

    // Two departments so cross-scope visibility can be tested.
    const ops = await S.owner.post("/api/org/departments", { name: "Ops" });
    expect(ops.status).toBe(201);
    S.deptOps = ops.body.department.id;
    const fin = await S.owner.post("/api/org/departments", { name: "Finance" });
    expect(fin.status).toBe(201);
    S.deptFin = fin.body.department.id;

    S.agentOps = await invite(S.owner, { name: "Agent Ops", email: email("agent-ops"), roleKey: "agent", scopeType: "department", scopeId: S.deptOps });
    S.agentFin = await invite(S.owner, { name: "Agent Fin", email: email("agent-fin"), roleKey: "agent", scopeType: "department", scopeId: S.deptFin });
    S.auditor = await invite(S.owner, { name: "Auditor", email: email("auditor"), roleKey: "auditor", scopeType: "tenant" });

    // Tenant B for cross-tenant checks.
    S.ownerB = new Client("att-owner-b");
    const signupB = await S.ownerB.post("/api/auth/signup", { company: `Other ${suffix}`, name: "Owner B", email: email("owner-b"), password: PASSWORD });
    expect(signupB.status).toBe(201);
    await S.ownerB.login(email("owner-b"), PASSWORD);

    const t = await S.owner.post("/api/tickets", { subject: "Attachment probe", body: "x", departmentId: S.deptOps });
    expect(t.status).toBe(201);
    S.ticketId = t.body.ticket.id;
    const tFin = await S.owner.post("/api/tickets", { subject: "Finance ticket", body: "x", departmentId: S.deptFin });
    expect(tFin.status).toBe(201);
    S.ticketFin = tFin.body.ticket.id;
  });

  it("uploads, lists and downloads a clean file", async () => {
    const content = "invoice summary 2026\n";
    const up = await S.owner.upload(`/api/tickets/${S.ticketId}/attachments`, "invoice.txt", content);
    expect(up.status).toBe(201);
    expect(up.body.attachment.scanStatus).toBe("clean");
    S.attachmentId = up.body.attachment.id;

    const list = await S.owner.get(`/api/tickets/${S.ticketId}/attachments`);
    expect(list.status).toBe(200);
    expect(list.body.attachments.map((a: any) => a.id)).toContain(S.attachmentId);

    const dl = await S.owner.get(`/api/attachments/${S.attachmentId}`);
    expect(dl.status).toBe(200);
    // The client returns non-JSON bodies as { raw }, so check the content round-trips.
    expect(String(dl.body.raw ?? "")).toContain("invoice summary 2026");
  });

  it("enforces ticket visibility on downloads", async () => {
    // Agent in Finance cannot see the Ops ticket's attachment (404 via ticket scope).
    const dl = await S.agentFin.get(`/api/attachments/${S.attachmentId}`);
    expect(dl.status).toBe(404);
    // The owning department's agent can.
    expect((await S.agentOps.get(`/api/attachments/${S.attachmentId}`)).status).toBe(200);
    // Cross-tenant: 404.
    expect((await S.ownerB.get(`/api/attachments/${S.attachmentId}`)).status).toBe(404);
  });

  it("refuses uploads from view-only users, bad types, empty and oversize files", async () => {
    // Auditor has ticket.view but no reply/note/update → cannot attach.
    const denied = await S.auditor.upload(`/api/tickets/${S.ticketId}/attachments`, "note.txt", "x");
    expect(denied.status).toBe(403);

    // Disallowed extension.
    const exe = await S.owner.upload(`/api/tickets/${S.ticketId}/attachments`, "payload.exe", "MZ", "application/octet-stream");
    expect(exe.status).toBe(400);

    // Empty file.
    const empty = await S.owner.upload(`/api/tickets/${S.ticketId}/attachments`, "empty.txt", "");
    expect(empty.status).toBe(400);

    // Over the 1 MB limit (ATTACHMENT_MAX_MB=1 in .env.local).
    const big = await S.owner.upload(`/api/tickets/${S.ticketId}/attachments`, "big.txt", "x".repeat(2 * 1024 * 1024));
    expect(big.status).toBe(413);

    // Not multipart.
    const notMultipart = await S.owner.raw(`/api/tickets/${S.ticketId}/attachments`, { method: "POST", body: { fileName: "x.txt" } });
    expect(notMultipart.status).toBe(400);
  });

  it("soft-deletes: uploader or ticket manager only, then unreachable", async () => {
    const up = await S.agentOps.upload(`/api/tickets/${S.ticketId}/attachments`, "agent-note.txt", "hello from ops");
    expect(up.status).toBe(201);
    const id = up.body.attachment.id;

    // Auditor (view-only) cannot delete someone else's attachment.
    expect((await S.auditor.del(`/api/attachments/${id}`)).status).toBe(403);
    // The uploader can.
    expect((await S.agentOps.del(`/api/attachments/${id}`)).status).toBe(200);
    // Gone: download 404, list excludes it.
    expect((await S.owner.get(`/api/attachments/${id}`)).status).toBe(404);
    const list = await S.owner.get(`/api/tickets/${S.ticketId}/attachments`);
    expect(list.body.attachments.map((a: any) => a.id)).not.toContain(id);
  });

  it("hides the whole module when the feature flag is off", async () => {
    const off = await S.owner.patch("/api/settings", { features: { attachments: false } });
    expect(off.status).toBe(200);

    expect((await S.owner.upload(`/api/tickets/${S.ticketId}/attachments`, "x.txt", "x")).status).toBe(404);
    expect((await S.owner.get(`/api/tickets/${S.ticketId}/attachments`)).status).toBe(404);

    const on = await S.owner.patch("/api/settings", { features: { attachments: true } });
    expect(on.status).toBe(200);
    expect((await S.owner.get(`/api/tickets/${S.ticketId}/attachments`)).status).toBe(200);
  });
});
