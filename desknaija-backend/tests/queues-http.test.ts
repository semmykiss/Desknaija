/**
 * Phase 1e — shared queues (live server).
 *
 * Opt-in: requires a running dev server and local database. Run with
 * `RBAC_E2E=1 npx vitest run tests/queues-http.test.ts`.
 */
import { describe, expect, it, beforeAll } from "vitest";
import { Client } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;

const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

run("Phase 1e shared queues (live server)", () => {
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
    S.owner = new Client("queues-owner");
    const signup = await S.owner.post("/api/auth/signup", {
      company: `Queues ${suffix}`,
      name: "Queues Owner",
      email: email("queues-owner"),
      password: PASSWORD,
    });
    expect(signup.status).toBe(201);
    await S.owner.login(email("queues-owner"), PASSWORD);

    const ops = await S.owner.post("/api/org/departments", { name: "Ops" });
    expect(ops.status).toBe(201);
    S.deptOps = ops.body.department.id;
    const fin = await S.owner.post("/api/org/departments", { name: "Finance" });
    expect(fin.status).toBe(201);
    S.deptFin = fin.body.department.id;

    S.agentOps = await invite(S.owner, { name: "Agent Ops", email: email("agent-ops"), roleKey: "agent", scopeType: "department", scopeId: S.deptOps });

    // Tickets across departments/priorities/statuses.
    const mk = async (subject: string, departmentId: string, priority: string, status?: string) => {
      const t = await S.owner.post("/api/tickets", { subject, body: "x", departmentId, priority });
      expect(t.status).toBe(201);
      if (status && status !== "open") {
        await S.owner.patch(`/api/tickets/${t.body.ticket.id}`, { status });
      }
      return t.body.ticket.id;
    };
    S.opsUrgent = await mk("Ops urgent open", S.deptOps, "urgent");
    S.opsHigh = await mk("Ops high open", S.deptOps, "high");
    S.opsClosed = await mk("Ops closed urgent", S.deptOps, "urgent", "closed");
    S.finUrgent = await mk("Finance urgent open", S.deptFin, "urgent");
  });

  it("creates queues and applies their filters via the API", async () => {
    const q = await S.owner.post("/api/manage/queues", {
      name: "Ops urgent",
      description: "Urgent ops tickets",
      filters: { status: "open", priority: "urgent" },
      departmentId: S.deptOps,
    });
    expect(q.status).toBe(201);
    S.queueId = q.body.row.id;

    const list = await S.owner.get(`/api/tickets?queueId=${S.queueId}`);
    expect(list.status).toBe(200);
    const ids = list.body.tickets.map((t: any) => t.ticket.id);
    expect(ids).toContain(S.opsUrgent);
    expect(ids).not.toContain(S.opsHigh);      // priority filter
    expect(ids).not.toContain(S.opsClosed);    // status filter
    expect(ids).not.toContain(S.finUrgent);    // department scope

    // The queue is listed for the owner.
    const queues = await S.owner.get("/api/manage/queues");
    expect(queues.status).toBe(200);
    expect(queues.body.rows.map((r: any) => r.id)).toContain(S.queueId);
  });

  it("lets explicit params override queue filters", async () => {
    const list = await S.owner.get(`/api/tickets?queueId=${S.queueId}&priority=high`);
    expect(list.status).toBe(200);
    const ids = list.body.tickets.map((t: any) => t.ticket.id);
    expect(ids).toContain(S.opsHigh);
    expect(ids).not.toContain(S.opsUrgent);
  });

  it("404s unknown queues and hides queues outside the actor's scope", async () => {
    // Queues by scope, created by the owner.
    const wide = await S.owner.post("/api/manage/queues", { name: "All open", filters: { status: "open" } });
    expect(wide.status).toBe(201);
    const finQueue = await S.owner.post("/api/manage/queues", { name: "Finance open", filters: { status: "open" }, departmentId: S.deptFin });
    expect(finQueue.status).toBe(201);

    // Phase 0 visibility: a scoped actor sees tenant-wide + own-department rows,
    // but never other departments' rows.
    const asAgent = await S.agentOps.get("/api/manage/queues");
    expect(asAgent.status).toBe(200);
    const visible = asAgent.body.rows.map((r: any) => r.id);
    expect(visible).toContain(wide.body.row.id);
    expect(visible).not.toContain(finQueue.body.row.id);

    // Using another department's queue is refused (invisible → 404).
    const use = await S.agentOps.get(`/api/tickets?queueId=${finQueue.body.row.id}`);
    expect(use.status).toBe(404);

    const missing = await S.owner.get("/api/tickets?queueId=00000000-0000-4000-8000-000000000000");
    expect(missing.status).toBe(404);
  });

  it("enforces scope on queue creation", async () => {
    // The Ops agent can create a queue for their own department…
    const own = await S.agentOps.post("/api/manage/queues", { name: "Agent ops queue", departmentId: S.deptOps, filters: { status: "open" } });
    expect(own.status).toBe(201);

    // …but not tenant-wide or for another department.
    const wide = await S.agentOps.post("/api/manage/queues", { name: "Nope", filters: {} });
    expect(wide.status).toBe(403);
    const other = await S.agentOps.post("/api/manage/queues", { name: "Nope", departmentId: S.deptFin, filters: {} });
    expect(other.status).toBe(403);
  });

  it("deactivating a queue stops applying it", async () => {
    const q = await S.owner.post("/api/manage/queues", { name: "Temp queue", filters: { status: "open" }, departmentId: S.deptOps });
    expect(q.status).toBe(201);
    const off = await S.owner.patch(`/api/manage/queues/${q.body.row.id}`, { isActive: false });
    expect(off.status).toBe(200);

    const list = await S.owner.get(`/api/tickets?queueId=${q.body.row.id}`);
    expect(list.status).toBe(404);
  });
});
