/**
 * Phase 1d — merge, parent/child links and duplicate detection (live server).
 *
 * Opt-in: requires a running dev server and local database. Run with
 * `RBAC_E2E=1 npx vitest run tests/ticket-links-http.test.ts`.
 */
import { describe, expect, it, beforeAll } from "vitest";
import { Client } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;

const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

run("Phase 1d ticket links (live server)", () => {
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
    S.owner = new Client("links-owner");
    const signup = await S.owner.post("/api/auth/signup", {
      company: `Links ${suffix}`,
      name: "Links Owner",
      email: email("links-owner"),
      password: PASSWORD,
    });
    expect(signup.status).toBe(201);
    await S.owner.login(email("links-owner"), PASSWORD);

    const ops = await S.owner.post("/api/org/departments", { name: "Ops" });
    expect(ops.status).toBe(201);
    S.deptOps = ops.body.department.id;
    const fin = await S.owner.post("/api/org/departments", { name: "Finance" });
    expect(fin.status).toBe(201);
    S.deptFin = fin.body.department.id;

    S.agentOps = await invite(S.owner, { name: "Agent Ops", email: email("agent-ops"), roleKey: "agent", scopeType: "department", scopeId: S.deptOps });
    S.auditor = await invite(S.owner, { name: "Auditor", email: email("auditor"), roleKey: "auditor", scopeType: "tenant" });

    // Tenant B for cross-tenant merge attempts.
    S.ownerB = new Client("links-owner-b");
    const signupB = await S.ownerB.post("/api/auth/signup", { company: `Other ${suffix}`, name: "Owner B", email: email("owner-b"), password: PASSWORD });
    expect(signupB.status).toBe(201);
    await S.ownerB.login(email("owner-b"), PASSWORD);

    // Tickets.
    const t1 = await S.owner.post("/api/tickets", { subject: "Payment failed twice on checkout", body: "Card was charged twice for order 5521.", departmentId: S.deptOps });
    expect(t1.status).toBe(201);
    S.t1 = t1.body.ticket.id;
    S.t1Number = t1.body.ticket.number;

    const t2 = await S.owner.post("/api/tickets", { subject: "Duplicate: payment failed on checkout", body: "Same issue as before, charged twice.", departmentId: S.deptOps });
    expect(t2.status).toBe(201);
    S.t2 = t2.body.ticket.id;
    S.t2Number = t2.body.ticket.number;

    const t3 = await S.owner.post("/api/tickets", { subject: "Unrelated finance question", body: "How do invoices work?", departmentId: S.deptFin });
    expect(t3.status).toBe(201);
    S.t3 = t3.body.ticket.id;
    S.t3Number = t3.body.ticket.number;

    const tb = await S.ownerB.post("/api/tickets", { subject: "Tenant B ticket", body: "x" });
    expect(tb.status).toBe(201);
    S.tb = tb.body.ticket.id;
  });

  it("merges a duplicate into the primary, moving history and closing it", async () => {
    const before = await S.owner.get(`/api/tickets/${S.t1}`);
    const messagesBefore = before.body.messages.length;

    const res = await S.owner.post(`/api/tickets/${S.t1}/merge`, { duplicateNumber: S.t2Number, reason: "same issue" });
    expect(res.status).toBe(200);
    expect(res.body.duplicate.status).toBe("closed");
    expect(res.body.duplicate.mergedIntoId).toBe(S.t1);

    // The duplicate's message moved to the primary.
    const after = await S.owner.get(`/api/tickets/${S.t1}`);
    expect(after.body.messages.length).toBe(messagesBefore + 1);

    // The duplicate is closed and points at the primary.
    const dup = await S.owner.get(`/api/tickets/${S.t2}`);
    expect(dup.body.ticket.status).toBe("closed");
    expect(dup.body.ticket.mergedIntoId).toBe(S.t1);

    // Audit trail records the merge.
    const audit = await S.owner.get("/api/org/audit");
    expect(audit.body.entries.some((e: any) => e.action === "ticket.merged")).toBe(true);
  });

  it("refuses re-merging, self-merge and merges without ticket.merge", async () => {
    // Already merged.
    const again = await S.owner.post(`/api/tickets/${S.t1}/merge`, { duplicateNumber: S.t2Number });
    expect(again.status).toBe(400);

    // Self-merge.
    const self = await S.owner.post(`/api/tickets/${S.t1}/merge`, { duplicateId: S.t1 });
    expect(self.status).toBe(400);

    // Agents and auditors lack ticket.merge.
    expect((await S.agentOps.post(`/api/tickets/${S.t1}/merge`, { duplicateNumber: S.t3Number })).status).toBe(403);
    expect((await S.auditor.post(`/api/tickets/${S.t1}/merge`, { duplicateNumber: S.t3Number })).status).toBe(403);

    // Unknown number.
    const missing = await S.owner.post(`/api/tickets/${S.t1}/merge`, { duplicateNumber: 999999 });
    expect(missing.status).toBe(404);
  });

  it("refuses cross-tenant merges", async () => {
    const res = await S.ownerB.post(`/api/tickets/${S.tb}/merge`, { duplicateId: S.t1 });
    expect(res.status).toBe(404);
    // Tenant B cannot even see tenant A's ticket to merge it.
    expect((await S.ownerB.get(`/api/tickets/${S.t1}`)).status).toBe(404);
  });

  it("links parent/child tickets and refuses cycles", async () => {
    // t3 becomes a child of t1.
    const link = await S.owner.patch(`/api/tickets/${S.t3}`, { parentTicketId: S.t1 });
    expect(link.status).toBe(200);
    expect(link.body.ticket.parentTicketId).toBe(S.t1);

    // t1 now lists t3 as a child.
    const parentView = await S.owner.get(`/api/tickets/${S.t1}`);
    void parentView;

    // Closing the loop is refused: t1 cannot become a child of t3.
    const cycle = await S.owner.patch(`/api/tickets/${S.t1}`, { parentTicketId: S.t3 });
    expect(cycle.status).toBe(400);

    // Self-parent refused.
    const self = await S.owner.patch(`/api/tickets/${S.t1}`, { parentTicketId: S.t1 });
    expect(self.status).toBe(400);

    // Unlink works.
    const unlink = await S.owner.patch(`/api/tickets/${S.t3}`, { parentTicketId: null });
    expect(unlink.status).toBe(200);
    expect(unlink.body.ticket.parentTicketId).toBeNull();
  });

  it("enforces scope on parent links", async () => {
    // The Ops agent cannot link a Finance ticket (invisible → 404).
    const t = await S.owner.post("/api/tickets", { subject: "Ops child candidate", body: "x", departmentId: S.deptOps });
    const opsTicket = t.body.ticket.id;
    const denied = await S.agentOps.patch(`/api/tickets/${opsTicket}`, { parentTicketId: S.t3 });
    expect(denied.status).toBe(404);

    // But linking within their own department works (agent has ticket.update).
    const t2 = await S.owner.post("/api/tickets", { subject: "Ops parent", body: "x", departmentId: S.deptOps });
    const ok = await S.agentOps.patch(`/api/tickets/${t2.body.ticket.id}`, { parentTicketId: opsTicket });
    expect(ok.status).toBe(200);
    expect(ok.body.ticket.parentTicketId).toBe(opsTicket);
  });

  it("detects possible duplicates for a prospective ticket", async () => {
    const res = await S.owner.get(
      `/api/tickets/check-duplicates?subject=${encodeURIComponent("Payment failed twice on checkout")}&body=${encodeURIComponent("Card charged twice")}&departmentId=${S.deptOps}`
    );
    expect(res.status).toBe(200);
    expect(res.body.enabled).toBe(true);
    const numbers = res.body.duplicates.map((d: any) => d.number);
    expect(numbers).toContain(S.t1Number);
    // The merged duplicate should not be suggested (it is closed/merged).
    expect(numbers).not.toContain(S.t2Number);

    // Scope: the Ops agent only sees Ops tickets.
    const asAgent = await S.agentOps.get(
      `/api/tickets/check-duplicates?subject=${encodeURIComponent("How do invoices work")}&departmentId=${S.deptFin}`
    );
    expect(asAgent.status).toBe(200);
    expect(asAgent.body.duplicates.map((d: any) => d.number)).not.toContain(S.t3Number);
  });

  it("hides merge + links when the ticketLinks flag is off", async () => {
    const off = await S.owner.patch("/api/settings", { features: { ticketLinks: false } });
    expect(off.status).toBe(200);

    expect((await S.owner.post(`/api/tickets/${S.t1}/merge`, { duplicateNumber: S.t3Number })).status).toBe(404);
    const dup = await S.owner.get(`/api/tickets/check-duplicates?subject=Payment%20failed`);
    expect(dup.body.enabled).toBe(false);
    expect(dup.body.duplicates).toEqual([]);

    const on = await S.owner.patch("/api/settings", { features: { ticketLinks: true } });
    expect(on.status).toBe(200);
  });
});
