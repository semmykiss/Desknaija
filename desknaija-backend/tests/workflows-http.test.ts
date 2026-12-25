/**
 * Phase 2g - workflow builder + approvals (live server, opt-in).
 *
 * Run with a dev server + local database:
 *   RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001 npx vitest run tests/workflows-http.test.ts
 *
 * Covers workflow CRUD + validation RBAC, dry-run testing, runtime execution on
 * ticket create/update with the run ledger, the approval request/decide/cancel/
 * expiry flows, tenant isolation and the `workflowBuilder` kill switch.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { Client, sleep } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;
const BASE = process.env.RBAC_BASE_URL || "http://localhost:3000";
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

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

async function createTicket(client: Client, subject: string, extra: Record<string, unknown> = {}) {
  const res = await client.post("/api/tickets", {
    subject,
    body: `Body for ${subject}`,
    priority: "medium",
    ...extra,
  });
  if (res.status !== 201) throw new Error(`Ticket create failed (${res.status}): ${JSON.stringify(res.body)}`);
  return res.body.ticket as { id: string; number: number; tags: string[] };
}

async function getTicket(client: Client, id: string) {
  const res = await client.get(`/api/tickets/${id}`);
  if (res.status !== 200) throw new Error(`Ticket get failed (${res.status}): ${JSON.stringify(res.body)}`);
  return res.body.ticket as { id: string; tags: string[]; priority: string };
}

run("Phase 2g workflow builder + approvals (live server)", () => {
  const S: Record<string, any> = {};

  beforeAll(async () => {
    S.owner = new Client("wf-owner");
    const signup = await S.owner.post("/api/auth/signup", {
      company: `Workflows ${suffix}`,
      name: "WF Owner",
      email: email("owner"),
      password: PASSWORD,
    });
    expect(signup.status).toBe(201);
    await S.owner.login(email("owner"), PASSWORD);

    S.agent = (await invite(S.owner, { name: "WF Agent", email: email("agent"), roleKey: "agent", scopeType: "tenant" })).client;
    S.manager = (await invite(S.owner, { name: "WF Manager", email: email("manager"), roleKey: "department_manager", scopeType: "tenant" })).client;
    S.auditor = (await invite(S.owner, { name: "WF Auditor", email: email("auditor"), roleKey: "auditor", scopeType: "tenant" })).client;

    S.ownerB = new Client("wf-owner-b");
    const signupB = await S.ownerB.post("/api/auth/signup", {
      company: `Workflows B ${suffix}`,
      name: "WF Owner B",
      email: email("b-owner"),
      password: PASSWORD,
    });
    expect(signupB.status).toBe(201);
    await S.ownerB.login(email("b-owner"), PASSWORD);
  });

  it("enforces workflow management RBAC", async () => {
    expect((await S.agent.get("/api/manage/workflows")).status).toBe(403);
    expect((await S.agent.post("/api/manage/workflows", { name: "Agent wf", steps: [{ type: "notify_team" }] })).status).toBe(403);

    expect((await S.auditor.get("/api/manage/workflows")).status).toBe(200);
    expect((await S.auditor.post("/api/manage/workflows", { name: "Auditor wf", steps: [{ type: "notify_team" }] })).status).toBe(403);

    const created = await S.manager.post("/api/manage/workflows", {
      name: "Manager workflow",
      description: "created by the suite",
      event: "ticket.created",
      conditions: { match: "all", rules: [{ field: "priority", op: "is", value: "urgent" }] },
      steps: [{ type: "add_tag", tag: "manager-made" }],
    });
    expect(created.status).toBe(201);
    expect(created.body.row).toMatchObject({ name: "Manager workflow", active: true, event: "ticket.created" });
    S.managerWorkflowId = created.body.row.id as string;

    expect((await S.auditor.patch(`/api/manage/workflows/${S.managerWorkflowId}`, { active: false })).status).toBe(403);
    expect((await S.auditor.del(`/api/manage/workflows/${S.managerWorkflowId}`)).status).toBe(403);
    expect((await S.manager.get(`/api/manage/workflows/${S.managerWorkflowId}`)).status).toBe(200);
    expect((await S.manager.get("/api/manage/workflows/runs")).status).toBe(200);
  });

  it("validates workflow definitions", async () => {
    const base = { name: "Validation wf", event: "ticket.created" };
    expect((await S.manager.post("/api/manage/workflows", { ...base, steps: [] })).status).toBe(400);
    expect((await S.manager.post("/api/manage/workflows", { ...base, steps: [{ type: "explode" }] })).status).toBe(400);
    expect((await S.manager.post("/api/manage/workflows", { ...base, event: "ticket.exploded", steps: [{ type: "notify_team" }] })).status).toBe(400);
    expect(
      (await S.manager.post("/api/manage/workflows", {
        ...base,
        conditions: { match: "all", rules: [{ field: "nope", op: "is", value: "x" }] },
        steps: [{ type: "notify_team" }],
      })).status
    ).toBe(400);
    expect((await S.manager.post("/api/manage/workflows", { name: "x", steps: [{ type: "notify_team" }] })).status).toBe(400);
    expect((await S.manager.post("/api/manage/workflows", { ...base, steps: [{ type: "set_priority", priority: "critical" }] })).status).toBe(400);

    const bad = await S.manager.patch(`/api/manage/workflows/${S.managerWorkflowId}`, { steps: [] });
    expect(bad.status).toBe(400);
    const good = await S.manager.patch(`/api/manage/workflows/${S.managerWorkflowId}`, { description: "updated" });
    expect(good.status).toBe(200);
    expect(good.body.row.description).toBe("updated");
  });

  it("dry-runs workflows without writing anything", async () => {
    // Inline (unsaved) definition.
    const inline = await S.manager.post("/api/manage/workflows/test", {
      event: "ticket.created",
      conditions: { match: "all", rules: [{ field: "subject", op: "contains", value: "AUTO" }] },
      steps: [{ type: "add_tag", tag: "auto" }, { type: "set_priority", priority: "high" }],
      sample: { subject: "AUTO payment issue", priority: "medium" },
    });
    expect(inline.status).toBe(200);
    expect(inline.body.result.matched).toBe(true);
    expect(inline.body.result.plan).toHaveLength(2);
    expect(inline.body.result.plan.every((p: any) => p.status === "planned")).toBe(true);

    const noMatch = await S.manager.post("/api/manage/workflows/test", {
      event: "ticket.created",
      conditions: { match: "all", rules: [{ field: "subject", op: "contains", value: "AUTO" }] },
      steps: [{ type: "add_tag", tag: "auto" }],
      sample: { subject: "nothing special", priority: "medium" },
    });
    expect(noMatch.status).toBe(200);
    expect(noMatch.body.result.matched).toBe(false);
    expect(noMatch.body.result.plan.every((p: any) => p.status === "skipped")).toBe(true);

    // Saved workflow by id.
    const saved = await S.manager.post("/api/manage/workflows/test", {
      workflowId: S.managerWorkflowId,
      sample: { priority: "urgent" },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.result.matched).toBe(true);
    expect(saved.body.result.plan[0]).toMatchObject({ type: "add_tag", status: "planned" });

    // Invalid inline definitions are rejected.
    expect((await S.manager.post("/api/manage/workflows/test", { steps: [{ type: "explode" }] })).status).toBe(400);

    // The dry run must not create ledger rows.
    const runs = await S.manager.get("/api/manage/workflows/runs");
    expect(runs.status).toBe(200);
    expect(runs.body.rows).toHaveLength(0);
  });

  it("runs workflows on ticket creation and updates", async () => {
    const wfA = await S.manager.post("/api/manage/workflows", {
      name: `Auto tag A ${suffix}`,
      event: "ticket.created",
      conditions: { match: "all", rules: [{ field: "subject", op: "contains", value: "AUTO-WF-A" }] },
      steps: [{ type: "add_tag", tag: "wf-a" }, { type: "internal_note", text: "Handled by workflow A." }],
    });
    expect(wfA.status).toBe(201);

    const wfB = await S.manager.post("/api/manage/workflows", {
      name: `Auto tag B ${suffix}`,
      event: "ticket.updated",
      conditions: { match: "all", rules: [{ field: "subject", op: "contains", value: "AUTO-WF-B" }] },
      steps: [{ type: "add_tag", tag: "wf-b" }],
    });
    expect(wfB.status).toBe(201);

    // Matching ticket: the workflow tags it at creation.
    const ticketA = await createTicket(S.owner, `AUTO-WF-A incident ${suffix}`);
    const afterA = await getTicket(S.owner, ticketA.id);
    expect(afterA.tags).toContain("wf-a");

    const runsA = await S.manager.get(`/api/manage/workflows/runs?workflowId=${wfA.body.row.id}`);
    expect(runsA.status).toBe(200);
    expect(runsA.body.rows).toHaveLength(1);
    expect(runsA.body.rows[0]).toMatchObject({ status: "completed", event: "ticket.created", ticketId: ticketA.id });
    expect(runsA.body.rows[0].stepResults).toHaveLength(2);
    expect(runsA.body.rows[0].stepResults.every((s: any) => s.status === "applied")).toBe(true);

    // Non-matching ticket: untouched, no ledger rows.
    const ticketPlain = await createTicket(S.owner, `Ordinary ticket ${suffix}`);
    const afterPlain = await getTicket(S.owner, ticketPlain.id);
    expect(afterPlain.tags).not.toContain("wf-a");
    const runsPlain = await S.manager.get(`/api/manage/workflows/runs?workflowId=${wfA.body.row.id}`);
    expect(runsPlain.body.rows).toHaveLength(1);

    // Update workflow: fires on the change, not before.
    const ticketB = await createTicket(S.owner, `AUTO-WF-B ticket ${suffix}`);
    expect((await getTicket(S.owner, ticketB.id)).tags).not.toContain("wf-b");
    const patched = await S.owner.patch(`/api/tickets/${ticketB.id}`, { priority: "high" });
    expect(patched.status).toBe(200);
    expect((await getTicket(S.owner, ticketB.id)).tags).toContain("wf-b");
    const runsB = await S.manager.get(`/api/manage/workflows/runs?workflowId=${wfB.body.row.id}`);
    expect(runsB.body.rows).toHaveLength(1);
    expect(runsB.body.rows[0]).toMatchObject({ status: "completed", event: "ticket.updated" });

    // Disabling the workflow stops it firing.
    expect((await S.manager.patch(`/api/manage/workflows/${wfB.body.row.id}`, { active: false })).status).toBe(200);
    const ticketC = await createTicket(S.owner, `AUTO-WF-C ticket ${suffix}`);
    const patchedC = await S.owner.patch(`/api/tickets/${ticketC.id}`, { priority: "high" });
    expect(patchedC.status).toBe(200);
    const runsC = await S.manager.get(`/api/manage/workflows/runs?workflowId=${wfB.body.row.id}`);
    expect(runsC.body.rows).toHaveLength(1); // still just the first run

    // Deleting keeps the ledger (workflow name becomes null).
    expect((await S.manager.del(`/api/manage/workflows/${wfB.body.row.id}`)).status === 200).toBe(true);
    const runsAfterDelete = await S.manager.get("/api/manage/workflows/runs");
    expect(runsAfterDelete.body.rows.some((r: any) => r.workflowId === null)).toBe(true);
  });

  it("handles approval requests end to end", async () => {
    const ticket = await createTicket(S.owner, `Approval target ${suffix}`);

    // Agent raises a request.
    const created = await S.agent.post("/api/approvals", {
      ticketId: ticket.id,
      title: "Refund over 50,000",
      reason: "Customer insists on a refund.",
      amount: 62500.5,
    });
    expect(created.status).toBe(201);
    expect(created.body.row).toMatchObject({ title: "Refund over 50,000", status: "pending", amount: 62500.5 });
    expect(created.body.row.ticketNumber).toBe(ticket.number);
    S.approvalId = created.body.row.id as string;

    // Duplicate pending title on the same ticket is refused.
    expect(
      (await S.agent.post("/api/approvals", { ticketId: ticket.id, title: "Refund over 50,000" })).status
    ).toBe(409);
    expect((await S.agent.post("/api/approvals", { ticketId: ticket.id, title: "x" })).status).toBe(400);
    expect((await S.agent.post("/api/approvals", { ticketId: "not-a-uuid", title: "Valid title" })).status).toBe(404);

    // Agents cannot decide; managers can.
    expect((await S.agent.post(`/api/approvals/${S.approvalId}/decide`, { decision: "approved" })).status).toBe(403);
    expect((await S.manager.post(`/api/approvals/${S.approvalId}/decide`, { decision: "maybe" })).status).toBe(400);

    const list = await S.manager.get("/api/approvals?status=pending");
    expect(list.status).toBe(200);
    expect(list.body.rows.some((r: any) => r.id === S.approvalId)).toBe(true);

    const decided = await S.manager.post(`/api/approvals/${S.approvalId}/decide`, {
      decision: "approved",
      note: "Verified with finance.",
    });
    expect(decided.status).toBe(200);
    expect(decided.body.row).toMatchObject({ status: "approved", decisionNote: "Verified with finance." });
    expect(decided.body.row.decidedBy.id).toBeTruthy();

    // Deciding twice is refused.
    expect((await S.manager.post(`/api/approvals/${S.approvalId}/decide`, { decision: "rejected" })).status).toBe(409);

    // Requester cancels a fresh pending request.
    const second = await S.agent.post("/api/approvals", { ticketId: ticket.id, title: "Concession credit" });
    expect(second.status).toBe(201);
    const cancelled = await S.agent.del(`/api/approvals/${second.body.row.id}`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.row.status).toBe("cancelled");
    expect((await S.agent.del(`/api/approvals/${second.body.row.id}`)).status).toBe(409);

    // Expiry: a short-lived request flips to expired on read and refuses decisions.
    const shortLived = await S.agent.post("/api/approvals", {
      ticketId: ticket.id,
      title: "Short lived approval",
      expiresAt: new Date(Date.now() + 1200).toISOString(),
    });
    expect(shortLived.status).toBe(201);
    await sleep(1600);
    const expiredList = await S.manager.get("/api/approvals");
    const expiredRow = expiredList.body.rows.find((r: any) => r.id === shortLived.body.row.id);
    expect(expiredRow.status).toBe("expired");
    expect((await S.manager.post(`/api/approvals/${shortLived.body.row.id}/decide`, { decision: "approved" })).status).toBe(409);

    // The ticket timeline picked up the approval events.
    const detail = await S.owner.get(`/api/tickets/${ticket.id}`);
    expect(detail.status).toBe(200);
    const approvalEvents = (detail.body.events ?? []).filter((e: any) => e.type === "approval");
    expect(approvalEvents.length).toBeGreaterThanOrEqual(2);
  });

  it("isolates tenants across workflows and approvals", async () => {
    const listB = await S.ownerB.get("/api/manage/workflows");
    expect(listB.status).toBe(200);
    expect(listB.body.rows.every((r: any) => r.id !== S.managerWorkflowId)).toBe(true);

    expect((await S.ownerB.get(`/api/manage/workflows/${S.managerWorkflowId}`)).status).toBe(404);
    expect((await S.ownerB.patch(`/api/manage/workflows/${S.managerWorkflowId}`, { active: false })).status).toBe(404);
    expect((await S.ownerB.del(`/api/manage/workflows/${S.managerWorkflowId}`)).status).toBe(404);

    // Tenant B cannot raise an approval on tenant A's ticket.
    const ticketA = await createTicket(S.owner, `Isolation target ${suffix}`);
    expect(
      (await S.ownerB.post("/api/approvals", { ticketId: ticketA.id, title: "Sneaky approval" })).status
    ).toBe(404);

    const approvalsB = await S.ownerB.get("/api/approvals");
    expect(approvalsB.status).toBe(200);
    expect(approvalsB.body.rows).toHaveLength(0);
  });

  it("honours the workflowBuilder feature flag as a kill switch", async () => {
    const off = await S.owner.patch("/api/settings", { features: { workflowBuilder: false } });
    expect(off.status).toBe(200);

    expect((await S.manager.post("/api/manage/workflows", { name: "Blocked wf", steps: [{ type: "notify_team" }] })).status).toBe(403);
    expect((await S.manager.patch(`/api/manage/workflows/${S.managerWorkflowId}`, { active: true })).status).toBe(403);
    expect((await S.manager.post("/api/manage/workflows/test", { workflowId: S.managerWorkflowId, sample: {} })).status).toBe(403);
    expect((await S.agent.post("/api/approvals", { ticketId: (await createTicket(S.owner, `Kill ${suffix}`)).id, title: "Blocked approval" })).status).toBe(403);
    expect((await S.manager.get("/api/approvals")).status).toBe(403);

    // The engine is a no-op while the flag is off: no tags, no runs.
    const ticket = await createTicket(S.owner, `AUTO-WF-A while off ${suffix}`);
    expect((await getTicket(S.owner, ticket.id)).tags).not.toContain("wf-a");

    const on = await S.owner.patch("/api/settings", { features: { workflowBuilder: true } });
    expect(on.status).toBe(200);
    const ticket2 = await createTicket(S.owner, `AUTO-WF-A while on ${suffix}`);
    expect((await getTicket(S.owner, ticket2.id)).tags).toContain("wf-a");
  });
});