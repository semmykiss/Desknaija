/**
 * Phase 1h — systematic cross-tenant isolation matrix (live server).
 *
 * Opt-in: requires a running dev server and local database. Run with
 * `RBAC_E2E=1 npx vitest run tests/isolation-http.test.ts`.
 *
 * Creates a rich set of entities in tenant A, then has tenant B attempt to
 * read/modify/delete every one of them by id. Cross-tenant access must always
 * present as "not found" (404) — never as data leakage or as a successful
 * mutation. List endpoints must return only the caller's own tenant rows.
 */
import { describe, expect, it, beforeAll } from "vitest";
import { Client } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;

const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

run("Phase 1h tenant isolation (live server)", () => {
  const S: Record<string, any> = {};

  beforeAll(async () => {
    // ---- Tenant A: build a rich set of entities ----
    S.a = new Client("iso-a");
    const signupA = await S.a.post("/api/auth/signup", { company: `Iso A ${suffix}`, name: "Owner A", email: email("iso-a"), password: PASSWORD });
    expect(signupA.status).toBe(201);
    await S.a.login(email("iso-a"), PASSWORD);

    const dept = await S.a.post("/api/org/departments", { name: "A Dept" });
    S.aDept = dept.body.department.id;

    const ticket = await S.a.post("/api/tickets", { subject: "A ticket", body: "x", departmentId: S.aDept });
    S.aTicket = ticket.body.ticket.id;

    const service = await S.a.post("/api/manage/services", { name: "A service" });
    S.aService = service.body.row.id;

    const category = await S.a.post("/api/manage/kb-categories", { name: "A category" });
    S.aCategory = category.body.row.id;
    const article = await S.a.post("/api/manage/kb-articles", { title: "A article", body: "x", categoryId: S.aCategory, published: true });
    S.aArticle = article.body.row.id;

    const canned = await S.a.post("/api/manage/canned-replies", { title: "A canned", body: "x" });
    S.aCanned = canned.body.row.id;

    const queue = await S.a.post("/api/manage/queues", { name: "A queue", filters: { status: "open" } });
    S.aQueue = queue.body.row.id;

    const type = await S.a.post("/api/manage/ticket-types", { name: "A type" });
    S.aType = type.body.row.id;

    const field = await S.a.post("/api/manage/custom-fields", { name: "A field", fieldType: "text" });
    S.aField = field.body.row.id;

    const policy = await S.a.post("/api/manage/sla-policies", { name: "A policy", firstResponseMinutes: 30, resolutionMinutes: 120 });
    S.aPolicy = policy.body.row.id;

    const rule = await S.a.post("/api/manage/automation-rules", { name: "A rule", actions: [{ type: "add_tag", value: "a" }] });
    S.aRule = rule.body.row.id;

    const group = await S.a.post("/api/org/groups", { name: "A group", departmentId: S.aDept });
    S.aGroup = group.body.group.id;

    // ---- Tenant B ----
    S.b = new Client("iso-b");
    const signupB = await S.b.post("/api/auth/signup", { company: `Iso B ${suffix}`, name: "Owner B", email: email("iso-b"), password: PASSWORD });
    expect(signupB.status).toBe(201);
    await S.b.login(email("iso-b"), PASSWORD);
  });

  // Built inside the test: entity ids only exist after beforeAll has run.
  it("refuses every cross-tenant by-id access with 404", async () => {
    const attempts: Array<{ label: string; method: "GET" | "PATCH" | "DELETE" | "POST" | "PUT"; path: string; body?: unknown }> = [
      { label: "ticket read", method: "GET", path: `/api/tickets/${S.aTicket}` },
      { label: "ticket update", method: "PATCH", path: `/api/tickets/${S.aTicket}`, body: { priority: "urgent" } },
      { label: "ticket transfer", method: "POST", path: `/api/tickets/${S.aTicket}/transfer`, body: { toDepartmentId: "00000000-0000-4000-8000-000000000000" } },
      { label: "ticket merge", method: "POST", path: `/api/tickets/${S.aTicket}/merge`, body: { duplicateId: "00000000-0000-4000-8000-000000000001" } },
      { label: "ticket attachments list", method: "GET", path: `/api/tickets/${S.aTicket}/attachments` },
      { label: "department update", method: "PATCH", path: `/api/org/departments/${S.aDept}`, body: { name: "Hacked" } },
      { label: "department members", method: "PUT", path: `/api/org/departments/${S.aDept}/members`, body: { userIds: [] } },
      { label: "group update", method: "PATCH", path: `/api/org/groups/${S.aGroup}`, body: { name: "Hacked" } },
      { label: "group members", method: "PUT", path: `/api/org/groups/${S.aGroup}/members`, body: { userIds: [] } },
      { label: "service update", method: "PATCH", path: `/api/manage/services/${S.aService}`, body: { name: "Hacked" } },
      { label: "service delete", method: "DELETE", path: `/api/manage/services/${S.aService}` },
      { label: "kb category update", method: "PATCH", path: `/api/manage/kb-categories/${S.aCategory}`, body: { name: "Hacked" } },
      { label: "kb article update", method: "PATCH", path: `/api/manage/kb-articles/${S.aArticle}`, body: { title: "Hacked" } },
      { label: "kb article delete", method: "DELETE", path: `/api/manage/kb-articles/${S.aArticle}` },
      { label: "canned update", method: "PATCH", path: `/api/manage/canned-replies/${S.aCanned}`, body: { title: "Hacked" } },
      { label: "canned delete", method: "DELETE", path: `/api/manage/canned-replies/${S.aCanned}` },
      { label: "queue update", method: "PATCH", path: `/api/manage/queues/${S.aQueue}`, body: { name: "Hacked" } },
      { label: "queue delete", method: "DELETE", path: `/api/manage/queues/${S.aQueue}` },
      { label: "ticket type update", method: "PATCH", path: `/api/manage/ticket-types/${S.aType}`, body: { name: "Hacked" } },
      { label: "custom field update", method: "PATCH", path: `/api/manage/custom-fields/${S.aField}`, body: { name: "Hacked" } },
      { label: "sla policy update", method: "PATCH", path: `/api/manage/sla-policies/${S.aPolicy}`, body: { name: "Hacked" } },
      { label: "automation rule update", method: "PATCH", path: `/api/manage/automation-rules/${S.aRule}`, body: { name: "Hacked" } },
      { label: "automation rule delete", method: "DELETE", path: `/api/manage/automation-rules/${S.aRule}` },
    ];

    for (const attempt of attempts) {
      const res = await S.b.raw(attempt.path, { method: attempt.method, body: attempt.body });
      expect(res.status, `${attempt.label} should be 404 for tenant B`).toBe(404);
    }
  });

  it("never lists tenant A rows in tenant B", async () => {
    const checks: Array<{ path: string; id: string; label: string }> = [
      { path: "/api/manage/services", id: S.aService, label: "services" },
      { path: "/api/manage/kb-categories", id: S.aCategory, label: "kb-categories" },
      { path: "/api/manage/kb-articles", id: S.aArticle, label: "kb-articles" },
      { path: "/api/manage/canned-replies", id: S.aCanned, label: "canned-replies" },
      { path: "/api/manage/queues", id: S.aQueue, label: "queues" },
      { path: "/api/manage/ticket-types", id: S.aType, label: "ticket-types" },
      { path: "/api/manage/custom-fields", id: S.aField, label: "custom-fields" },
      { path: "/api/manage/sla-policies", id: S.aPolicy, label: "sla-policies" },
      { path: "/api/manage/automation-rules", id: S.aRule, label: "automation-rules" },
    ];
    for (const check of checks) {
      const res = await S.b.get(check.path);
      expect(res.status, `${check.label} list`).toBe(200);
      const rows = res.body.rows ?? [];
      expect(rows.map((r: any) => r.id), `tenant B must not see tenant A ${check.label}`).not.toContain(check.id);
    }

    // Ticket list and departments likewise.
    const tickets = await S.b.get("/api/tickets");
    const ids = (tickets.body.tickets ?? []).map((t: any) => t.ticket.id);
    expect(ids).not.toContain(S.aTicket);

    const depts = await S.b.get("/api/org/departments");
    expect(depts.body.departments.map((d: any) => d.department.id)).not.toContain(S.aDept);

    const groups = await S.b.get("/api/org/groups");
    expect(groups.body.groups.map((g: any) => g.group.id)).not.toContain(S.aGroup);
  });

  it("keeps tenant A's data intact after tenant B's attempts", async () => {
    // A can still read and modify everything it created.
    expect((await S.a.get(`/api/tickets/${S.aTicket}`)).status).toBe(200);
    const svc = await S.a.patch(`/api/manage/services/${S.aService}`, { name: "A service renamed" });
    expect(svc.status).toBe(200);
    expect(svc.body.row.name).toBe("A service renamed");
    const art = await S.a.get("/api/manage/kb-articles");
    expect(art.body.rows.map((r: any) => r.id)).toContain(S.aArticle);
  });

  it("does not leak cross-tenant links (parent, merge target, service, queue filter)", async () => {
    // B cannot link its ticket to A's ticket as parent.
    const bTicket = await S.b.post("/api/tickets", { subject: "B ticket", body: "x" });
    expect(bTicket.status).toBe(201);
    const link = await S.b.patch(`/api/tickets/${bTicket.body.ticket.id}`, { parentTicketId: S.aTicket });
    expect(link.status).toBe(404);

    // B cannot file a ticket against A's service.
    const filed = await S.b.post("/api/tickets", { subject: "B with A service", body: "x", serviceId: S.aService });
    expect(filed.status).toBe(400);

    // B cannot use A's queue as a filter.
    const queued = await S.b.get(`/api/tickets?queueId=${S.aQueue}`);
    expect(queued.status).toBe(404);

    // B cannot apply A's custom field / type to its tickets (validation is tenant-scoped).
    const typed = await S.b.post("/api/tickets", { subject: "B with A type", body: "x", type: "a-type" });
    expect(typed.status).toBe(400);
  });
});
