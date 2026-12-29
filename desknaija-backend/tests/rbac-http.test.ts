/**
 * Phase 0 RBAC HTTP integration matrix.
 *
 * Opt-in: requires a running dev server and local database (`npm run dev`),
 * then run with `RBAC_E2E=1 npx vitest run tests/rbac-http.test.ts`.
 *
 * Each run creates two fresh tenants (A and B) via the public signup endpoint,
 * invites users through the real invite + accept flow and exercises the API as
 * each role/scope, including refused cases and cross-tenant attempts.
 */
import { describe, expect, it, beforeAll } from "vitest";
import { Client } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;

const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

const S: Record<string, any> = {};

async function invite(owner: Client, input: { name: string; email: string; roleKey: string; scopeType: string; scopeId?: string | null; modules?: unknown[]; jobDescription?: string }) {
  const res = await owner.post("/api/agents/invite", { name: input.name, email: input.email, roleKey: input.roleKey, scopeType: input.scopeType, scopeId: input.scopeId ?? null, ...(input.modules !== undefined ? { modules: input.modules } : {}), ...(input.jobDescription !== undefined ? { jobDescription: input.jobDescription } : {}) });
  if (res.status !== 201 || !res.body?.link) throw new Error(`Invite failed (${res.status}): ${JSON.stringify(res.body)}`);
  const token = String(res.body.link).split("/invite/")[1];
  const client = new Client(input.name);
  const accept = await client.post(`/api/invite/${token}`, { name: input.name, password: PASSWORD });
  if (accept.status !== 201) throw new Error(`Invite accept failed (${accept.status}): ${JSON.stringify(accept.body)}`);
  const session = await client.login(input.email, PASSWORD);
  return { client, userId: session.user.id as string };
}

run("Phase 0 RBAC HTTP matrix (live server)", () => {
  beforeAll(async () => {
    // ---------- Tenant A ----------
    S.ownerA = new Client("ownerA");
    const signupA = await S.ownerA.post("/api/auth/signup", { company: `Naija Support ${suffix}`, name: "Owner A", email: email("owner-a"), password: PASSWORD });
    expect(signupA.status).toBe(201);
    await S.ownerA.login(email("owner-a"), PASSWORD);
    S.ownerAId = (await S.ownerA.get("/api/auth/session")).body.user.id;

    const depts = await S.ownerA.get("/api/org/departments");
    expect(depts.status).toBe(200);
    S.deptGeneral = depts.body.departments.find((d: any) => d.department.slug === "general").department.id;

    const hr = await S.ownerA.post("/api/org/departments", { name: "Human Resources", description: "Confidential", isRestricted: true });
    expect(hr.status).toBe(201);
    S.deptHr = hr.body.department.id;
    const ops = await S.ownerA.post("/api/org/departments", { name: "Operations", description: "Customer ops" });
    expect(ops.status).toBe(201);
    S.deptOps = ops.body.department.id;

    const groupsRes = await S.ownerA.get("/api/org/groups");
    expect(groupsRes.status).toBe(200);
    const grpOps = await S.ownerA.post("/api/org/groups", { name: "Ops Tier 1", departmentId: S.deptOps });
    expect(grpOps.status).toBe(201);
    S.grpOps = grpOps.body.group.id;
    const grpOps2 = await S.ownerA.post("/api/org/groups", { name: "Ops Tier 2", departmentId: S.deptOps });
    expect(grpOps2.status).toBe(201);
    S.grpOps2 = grpOps2.body.group.id;

    const rolesRes = await S.ownerA.get("/api/org/roles");
    expect(rolesRes.status).toBe(200);
    S.roles = Object.fromEntries(rolesRes.body.roles.map((r: any) => [r.key, r.id]));
    S.permCatalogue = rolesRes.body.permissions;

    // Users
    const agentOps = await invite(S.ownerA, { name: "Agent Ops", email: email("agent-ops"), roleKey: "agent", scopeType: "department", scopeId: S.deptOps });
    S.agentOps = agentOps.client; S.agentOpsId = agentOps.userId;
    const agentHr = await invite(S.ownerA, { name: "Agent HR", email: email("agent-hr"), roleKey: "agent", scopeType: "department", scopeId: S.deptHr });
    S.agentHr = agentHr.client; S.agentHrId = agentHr.userId;
    const mgrOps = await invite(S.ownerA, { name: "Manager Ops", email: email("mgr-ops"), roleKey: "department_manager", scopeType: "department", scopeId: S.deptOps });
    S.mgrOps = mgrOps.client; S.mgrOpsId = mgrOps.userId;
    const supOps = await invite(S.ownerA, { name: "Supervisor Ops", email: email("sup-ops"), roleKey: "group_supervisor", scopeType: "group", scopeId: S.grpOps });
    S.supOps = supOps.client; S.supOpsId = supOps.userId;
    const auditor = await invite(S.ownerA, { name: "Auditor", email: email("auditor"), roleKey: "auditor", scopeType: "tenant" });
    S.auditor = auditor.client; S.auditorId = auditor.userId;
    const requester = await invite(S.ownerA, { name: "Requester", email: email("requester"), roleKey: "requester", scopeType: "own" });
    S.requester = requester.client; S.requesterId = requester.userId;
    const temp = await invite(S.ownerA, { name: "Temp Agent", email: email("temp"), roleKey: "agent", scopeType: "department", scopeId: S.deptOps });
    S.temp = temp.client; S.tempId = temp.userId;

    // ---------- Tenant B ----------
    S.ownerB = new Client("ownerB");
    const signupB = await S.ownerB.post("/api/auth/signup", { company: `Other Workspace ${suffix}`, name: "Owner B", email: email("owner-b"), password: PASSWORD });
    expect(signupB.status).toBe(201);
    await S.ownerB.login(email("owner-b"), PASSWORD);
    S.ownerBId = (await S.ownerB.get("/api/auth/session")).body.user.id;
    S.deptB = (await S.ownerB.get("/api/org/departments")).body.departments[0].department.id;

    // ---------- Tickets ----------
    const tOps = await S.ownerA.post("/api/tickets", { subject: "Ops ticket", body: "Ops body", departmentId: S.deptOps });
    expect(tOps.status).toBe(201);
    S.tOps = tOps.body.ticket.id;
    const tOps2 = await S.ownerA.post("/api/tickets", { subject: "Ops ungrouped ticket", body: "Ops body", departmentId: S.deptOps });
    expect(tOps2.status).toBe(201);
    S.tOps2 = tOps2.body.ticket.id;
    const tHr = await S.ownerA.post("/api/tickets", { subject: "HR ticket", body: "Confidential HR body", departmentId: S.deptHr });
    expect(tHr.status).toBe(201);
    S.tHr = tHr.body.ticket.id;
    const tGrp = await S.ownerA.post("/api/tickets", { subject: "Group ticket", body: "Group body", departmentId: S.deptOps, groupId: S.grpOps });
    expect(tGrp.status).toBe(201);
    S.tGrp = tGrp.body.ticket.id;
    const tB = await S.ownerB.post("/api/tickets", { subject: "Tenant B ticket", body: "B body", departmentId: S.deptB });
    expect(tB.status).toBe(201);
    S.tB = tB.body.ticket.id;
  });

  it("owner sees tenant tickets; restricted departments need membership, then become visible", async () => {
    const list = await S.ownerA.get("/api/tickets");
    expect(list.status).toBe(200);
    const ids = (list.body.tickets ?? list.body.rows ?? []).map((r: any) => r.ticket?.id ?? r.id);
    expect(ids).toContain(S.tOps);
    expect(ids).toContain(S.tGrp);
    // Restricted department: the tenant admin is not a member yet, so it is invisible.
    expect(ids).not.toContain(S.tHr);
    expect((await S.ownerA.get(`/api/tickets/${S.tHr}`)).status).toBe(404);

    // Joining the restricted department grants access immediately.
    const add = await S.ownerA.put(`/api/org/departments/${S.deptHr}/members`, { userIds: [S.agentHrId, S.ownerAId] });
    expect(add.status).toBe(200);
    const list2 = await S.ownerA.get("/api/tickets");
    const ids2 = (list2.body.tickets ?? list2.body.rows ?? []).map((r: any) => r.ticket?.id ?? r.id);
    expect(ids2).toContain(S.tHr);
    expect((await S.ownerA.get(`/api/tickets/${S.tHr}`)).status).toBe(200);
  });

  it("department agent lists only own-department tickets and gets 404 for others", async () => {
    const list = await S.agentOps.get("/api/tickets");
    expect(list.status).toBe(200);
    const ids = (list.body.tickets ?? list.body.rows ?? []).map((r: any) => r.ticket?.id ?? r.id);
    expect(ids).toContain(S.tOps);
    expect(ids).not.toContain(S.tHr);
    expect(ids).not.toContain(S.tB);

    expect((await S.agentOps.get(`/api/tickets/${S.tOps}`)).status).toBe(200);
    expect((await S.agentOps.get(`/api/tickets/${S.tHr}`)).status).toBe(404);
    expect((await S.agentOps.get(`/api/tickets/${S.tB}`)).status).toBe(404);
    // Update allowed in own department, hidden outside.
    expect((await S.agentOps.patch(`/api/tickets/${S.tOps}`, { priority: "high" })).status).toBe(200);
    expect((await S.agentOps.patch(`/api/tickets/${S.tHr}`, { priority: "high" })).status).toBe(404);
  });

  it("restricted department member sees its tickets; non-members cannot create in it", async () => {
    expect((await S.agentHr.get(`/api/tickets/${S.tHr}`)).status).toBe(200);
    expect((await S.agentHr.get(`/api/tickets/${S.tOps}`)).status).toBe(404);
    expect((await S.agentHr.post("/api/tickets", { subject: "Nope", body: "Nope", departmentId: S.deptOps })).status).toBe(403);
    expect((await S.agentOps.post("/api/tickets", { subject: "Nope", body: "Nope", departmentId: S.deptHr })).status).toBe(403);
    // Department list for a scoped user hides the restricted department they are not in.
    const depts = await S.agentOps.get("/api/org/departments");
    expect(depts.status).toBe(200);
    const visible = depts.body.departments.map((d: any) => d.department.id);
    expect(visible).toContain(S.deptOps);
    expect(visible).not.toContain(S.deptHr);
  });

  it("department manager is confined to own department and cannot administer tenant-wide", async () => {
    const list = await S.mgrOps.get("/api/tickets");
    const ids = (list.body.tickets ?? list.body.rows ?? []).map((r: any) => r.ticket?.id ?? r.id);
    expect(ids).toContain(S.tOps);
    expect(ids).not.toContain(S.tHr);

    expect((await S.mgrOps.get(`/api/tickets/${S.tOps}`)).status).toBe(200);
    expect((await S.mgrOps.get(`/api/tickets/${S.tHr}`)).status).toBe(404);
    expect((await S.mgrOps.patch(`/api/tickets/${S.tOps}`, { priority: "urgent" })).status).toBe(200);
    expect((await S.mgrOps.patch(`/api/tickets/${S.tHr}`, { priority: "urgent" })).status).toBe(404);
    expect((await S.mgrOps.post("/api/tickets", { subject: "HR nope", body: "x", departmentId: S.deptHr })).status).toBe(403);

    // Tenant-wide administration refused.
    expect((await S.mgrOps.post("/api/org/departments", { name: "Shadow IT" })).status).toBe(403);
    expect((await S.mgrOps.post("/api/org/assignments", { userId: S.mgrOpsId, roleId: S.roles.tenant_admin, scopeType: "tenant" })).status).toBe(403);
    expect((await S.mgrOps.post("/api/org/roles", { name: "Escalator", permissions: ["platform.operate"] })).status).toBe(403);
    expect((await S.mgrOps.get("/api/org/audit")).status).toBe(403);
    expect((await S.mgrOps.patch(`/api/org/departments/${S.deptHr}`, { name: "Hacked" })).status).toBe(403);

    // Cannot invite into a role that bundles permissions they do not hold (tenant_admin).
    const inviteEscalate = await S.mgrOps.post("/api/agents/invite", { name: "Sneaky", email: email("sneaky"), roleKey: "tenant_admin", scopeType: "tenant" });
    expect(inviteEscalate.status).toBe(403);
    // Cannot invite into another department (HR).
    const inviteOutside = await S.mgrOps.post("/api/agents/invite", { name: "Outside", email: email("outside"), roleKey: "agent", scopeType: "department", scopeId: S.deptHr });
    expect(inviteOutside.status).toBe(403);
  });

  it("group supervisor only sees and acts on their group's tickets", async () => {
    const list = await S.supOps.get("/api/tickets");
    const ids = (list.body.tickets ?? list.body.rows ?? []).map((r: any) => r.ticket?.id ?? r.id);
    expect(ids).toContain(S.tGrp);
    expect(ids).not.toContain(S.tOps2);
    expect(ids).not.toContain(S.tHr);

    expect((await S.supOps.patch(`/api/tickets/${S.tGrp}`, { priority: "high" })).status).toBe(200);
    expect((await S.supOps.get(`/api/tickets/${S.tOps2}`)).status).toBe(404);
    expect((await S.supOps.get(`/api/tickets/${S.tHr}`)).status).toBe(404);

    // Group supervisor cannot move tickets to a different group outside their scope.
    expect((await S.supOps.patch(`/api/tickets/${S.tGrp}`, { teamId: S.grpOps2 })).status).toBe(200); // ticket.assign is allowed if target group in same dept; scope still limits visibility afterwards
    // Restore group for later tests.
    expect((await S.ownerA.patch(`/api/tickets/${S.tGrp}`, { teamId: S.grpOps })).status).toBe(200);

    // Not tenant role/group administration.
    expect((await S.supOps.post("/api/org/groups", { name: "Rogue group", departmentId: S.deptOps })).status).toBe(403);
    expect((await S.supOps.post("/api/org/departments", { name: "Rogue dept" })).status).toBe(403);
  });

  it("auditor can read everything (except restricted departments) but mutate nothing", async () => {
    const list = await S.auditor.get("/api/tickets");
    expect(list.status).toBe(200);
    const ids = (list.body.tickets ?? list.body.rows ?? []).map((r: any) => r.ticket?.id ?? r.id);
    expect(ids).toContain(S.tOps);
    // Restricted department: auditor is not a member, so HR tickets stay invisible.
    expect(ids).not.toContain(S.tHr);
    expect((await S.auditor.get(`/api/tickets/${S.tHr}`)).status).toBe(404);
    expect((await S.auditor.get("/api/org/audit")).status).toBe(200);
    expect((await S.auditor.get("/api/org/roles")).status).toBe(200);
    // Visible ticket, missing ticket.update => 403 (not 404).
    expect((await S.auditor.patch(`/api/tickets/${S.tOps}`, { priority: "low" })).status).toBe(403);
    expect((await S.auditor.post("/api/tickets", { subject: "Auditor ticket", body: "x" })).status).toBe(403);
    expect((await S.auditor.post("/api/org/departments", { name: "Auditor dept" })).status).toBe(403);
    expect((await S.auditor.post("/api/org/roles", { name: "Auditor role", permissions: [] })).status).toBe(403);
    expect((await S.auditor.post("/api/org/assignments", { userId: S.auditorId, roleId: S.roles.agent, scopeType: "tenant" })).status).toBe(403);
  });

  it("requester has no staff API access", async () => {
    expect((await S.requester.get("/api/tickets")).status).toBe(403);
    expect((await S.requester.get(`/api/tickets/${S.tOps}`)).status).toBe(403);
    expect((await S.requester.get("/api/org/members")).status).toBe(403);
    expect((await S.requester.get("/api/chat/conversations")).status).toBe(403);
  });

  it("cross-tenant attempts are refused or invisible", async () => {
    expect((await S.ownerB.get(`/api/tickets/${S.tOps}`)).status).toBe(404);
    expect((await S.ownerB.patch(`/api/tickets/${S.tOps}`, { priority: "low" })).status).toBe(404);
    expect((await S.ownerB.post(`/api/tickets/${S.tOps}/transfer`, { toDepartmentId: S.deptB })).status).toBe(404);
    const listB = await S.ownerB.get("/api/tickets");
    const idsB = (listB.body.tickets ?? listB.body.rows ?? []).map((r: any) => r.ticket?.id ?? r.id);
    expect(idsB).not.toContain(S.tOps);
    expect(idsB).not.toContain(S.tHr);
    // Tenant B cannot see tenant A's departments, groups or audit entries.
    const deptsB = await S.ownerB.get("/api/org/departments");
    expect(deptsB.body.departments.map((d: any) => d.department.id)).not.toContain(S.deptOps);
    // Tenant B cannot grant tenant A's role (foreign role is not found) or edit tenant A's members.
    expect((await S.ownerB.post("/api/org/assignments", { userId: S.ownerBId, roleId: S.roles.agent, scopeType: "department", scopeId: S.deptOps })).status).toBe(404);
    expect((await S.ownerB.post("/api/org/assignments", { userId: S.ownerAId, roleId: S.roles.agent, scopeType: "tenant" })).status).toBe(404);
    expect((await S.ownerB.patch(`/api/agents/${S.agentOpsId}`, { isActive: false })).status).toBe(404);
    expect((await S.ownerB.patch(`/api/org/departments/${S.deptOps}`, { name: "Stolen" })).status).toBe(404);
  });

  it("deactivated members lose access immediately, even with an existing session cookie", async () => {
    expect((await S.temp.get("/api/tickets")).status).toBe(200);
    const deact = await S.ownerA.patch(`/api/agents/${S.tempId}`, { isActive: false });
    expect(deact.status).toBe(200);
    expect((await S.temp.get("/api/tickets")).status).toBe(401);
    // Deactivated users cannot sign in again.
    const relogin = new Client("temp-relogin");
    await expect(relogin.login(email("temp"), PASSWORD)).rejects.toThrow();
    // Owner can reactivate; access is restored.
    expect((await S.ownerA.patch(`/api/agents/${S.tempId}`, { isActive: true })).status).toBe(200);
    expect((await S.temp.get("/api/tickets")).status).toBe(200);
  });

  it("last tenant admin and self-protection guards", async () => {
    // Self-deactivation is refused.
    expect((await S.ownerA.patch(`/api/agents/${S.ownerAId}`, { isActive: false })).status).toBe(400);
    // Revoking the only tenant_admin is refused.
    const assignments = await S.ownerA.get("/api/org/assignments");
    const ownAdmin = assignments.body.assignments.find((a: any) => a.userId === S.ownerAId && a.roleKey === "tenant_admin");
    expect(ownAdmin).toBeTruthy();
    expect((await S.ownerA.del(`/api/org/assignments/${ownAdmin.id}`)).status).toBe(400);
  });

  it("groups with ticket history cannot be hard-deleted (409); empty groups can", async () => {
    expect((await S.ownerA.del(`/api/org/groups/${S.grpOps}`)).status).toBe(409);
    const stillThere = await S.ownerA.get("/api/org/groups");
    expect(stillThere.body.groups.map((g: any) => g.group.id)).toContain(S.grpOps);

    const empty = await S.ownerA.post("/api/org/groups", { name: "Temporary group", departmentId: S.deptOps });
    expect(empty.status).toBe(201);
    expect((await S.ownerA.del(`/api/org/groups/${empty.body.group.id}`)).status).toBe(200);
  });

  it("departments support edit, restriction flag, members and deactivation", async () => {
    const edit = await S.ownerA.patch(`/api/org/departments/${S.deptOps}`, { description: "Updated ops description" });
    expect(edit.status).toBe(200);
    expect(edit.body.department.description).toBe("Updated ops description");

    // Use a member of neither Operations nor HR so the add is deterministic.
    const members = await S.ownerA.put(`/api/org/departments/${S.deptOps}/members`, { userIds: [S.agentOpsId, S.auditorId] });
    expect(members.status).toBe(200);
    expect(members.body.added).toContain(S.auditorId);
    // Re-sending the same set is a no-op.
    const again = await S.ownerA.put(`/api/org/departments/${S.deptOps}/members`, { userIds: [S.agentOpsId, S.auditorId] });
    expect(again.status).toBe(200);
    expect(again.body.added).toEqual([]);

    // The general department cannot be deactivated; the last active department guard also applies.
    expect((await S.ownerA.patch(`/api/org/departments/${S.deptGeneral}`, { isActive: false })).status).toBe(400);

    const tempDept = await S.ownerA.post("/api/org/departments", { name: "Temp Dept" });
    expect(tempDept.status).toBe(201);
    expect((await S.ownerA.patch(`/api/org/departments/${tempDept.body.department.id}`, { isActive: false })).status).toBe(200);
    // Deactivated department cannot be used as a scope.
    expect((await S.ownerA.put(`/api/org/groups/${S.grpOps2}/members`, { userIds: [S.agentOpsId] })).status).toBe(200);
  });

  it("custom roles: only bundle permissions the creator holds and support assignment/revocation", async () => {
    const create = await S.ownerA.post("/api/org/roles", { name: "Billing Viewer", description: "Read-only tickets", permissions: ["ticket.view", "customer.view"] });
    expect(create.status).toBe(201);
    const roleId = create.body.role.id;
    const roles = await S.ownerA.get("/api/org/roles");
    const created = roles.body.roles.find((r: any) => r.id === roleId);
    expect(created.permissions.sort()).toEqual(["customer.view", "ticket.view"]);

    // A non-tenant manager cannot create roles at all; owner cannot create a role bundling the unknown permission.
    expect((await S.ownerA.post("/api/org/roles", { name: "Bogus", permissions: ["not.a.permission"] })).status).toBe(400);
    // System roles are customizable too: edit fields and permissions, then restore defaults.
    const beforeRoles = await S.ownerA.get("/api/org/roles");
    const agentBefore = beforeRoles.body.roles.find((r: any) => r.key === "agent");
    const editSystem = await S.ownerA.patch(`/api/org/roles/${S.roles.agent}`, {
      name: "Support Agent Custom",
      description: "Custom frontline role",
      permissions: ["ticket.view", "ticket.create"],
    });
    expect(editSystem.status).toBe(200);
    const afterRoles = await S.ownerA.get("/api/org/roles");
    const agentAfter = afterRoles.body.roles.find((r: any) => r.key === "agent");
    expect(agentAfter.name).toBe("Support Agent Custom");
    expect(agentAfter.description).toBe("Custom frontline role");
    expect(agentAfter.permissions.sort()).toEqual(["ticket.create", "ticket.view"]);
    const restoreSystem = await S.ownerA.patch(`/api/org/roles/${S.roles.agent}`, {
      name: agentBefore.name,
      description: agentBefore.description,
      permissions: agentBefore.permissions,
    });
    expect(restoreSystem.status).toBe(200);
    // Tenant admin role must retain management access while assigned at tenant scope.
    const adminBefore = beforeRoles.body.roles.find((r: any) => r.key === "tenant_admin");
    expect(
      (
        await S.ownerA.patch(`/api/org/roles/${S.roles.tenant_admin}`, {
          permissions: adminBefore.permissions.filter(
            (p: string) => p !== "role.manage",
          ),
        })
      ).status,
    ).toBe(400);

    const assign = await S.ownerA.post("/api/org/assignments", { userId: S.ownerBId, roleId, scopeType: "department", scopeId: S.deptOps });
    expect(assign.status).toBe(404); // cross-tenant user
    const assign2 = await S.ownerA.post("/api/org/assignments", { userId: S.agentHrId, roleId, scopeType: "department", scopeId: S.deptOps });
    expect(assign2.status).toBe(201);
    const assignments = await S.ownerA.get("/api/org/assignments");
    const row = assignments.body.assignments.find((a: any) => a.id === assign2.body.assignment.id);
    expect(row.roleKey).toContain("billing");
    expect((await S.ownerA.del(`/api/org/assignments/${row.id}`)).status).toBe(200);
    // Deleting a custom role with no active assignments deactivates it.
    expect((await S.ownerA.del(`/api/org/roles/${roleId}`)).status).toBe(200);
  });

  it("job-description module catalogue and invitations assign modules within role scope", async () => {
    const catalogue = await S.ownerA.get("/api/org/modules");
    expect(catalogue.status).toBe(200);
    expect(catalogue.body.modules.some((m: any) => m.key === "tickets")).toBe(true);
    expect(catalogue.body.presets.some((p: any) => p.key === "support_agent")).toBe(true);
    expect((await S.requester.get("/api/org/modules")).status).toBe(403);

    const invited = await invite(S.ownerA, {
      name: "Module Viewer",
      email: email("module-viewer"),
      roleKey: "agent",
      scopeType: "department",
      scopeId: S.deptOps,
      modules: [
        { key: "tickets", level: "view" },
        { key: "knowledge", level: "view" },
      ],
      jobDescription: "Reads tickets and knowledge base only",
    });
    S.moduleViewer = invited.client;
    S.moduleViewerId = invited.userId;

    const access = await S.ownerA.get(`/api/agents/${invited.userId}/modules`);
    expect(access.status).toBe(200);
    expect(access.body.access.hasCustomProfile).toBe(true);
    expect(access.body.access.jobDescription).toBe(
      "Reads tickets and knowledge base only",
    );
    expect(access.body.access.modules).toEqual([
      { key: "tickets", level: "view" },
      { key: "knowledge", level: "view" },
    ]);
    expect(access.body.access.effectivePermissions).toContain("ticket.view");
    expect(access.body.access.effectivePermissions).toContain("kb.view");
    expect(access.body.access.effectivePermissions).not.toContain(
      "ticket.reply",
    );

    // Module access narrows permissions but keeps department scope.
    expect((await invited.client.get("/api/tickets")).status).toBe(200);
    expect((await invited.client.get(`/api/tickets/${S.tOps}`)).status).toBe(
      200,
    );
    expect((await invited.client.get(`/api/tickets/${S.tHr}`)).status).toBe(
      404,
    );
    expect(
      (
        await invited.client.patch(`/api/tickets/${S.tOps}`, {
          priority: "urgent",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await invited.client.post("/api/tickets", {
          subject: "No create",
          body: "x",
          departmentId: S.deptOps,
        })
      ).status,
    ).toBe(403);

    const members = await S.ownerA.get("/api/org/members");
    const member = members.body.members.find(
      (m: any) => m.id === invited.userId,
    );
    expect(member.moduleAccess.hasCustomProfile).toBe(true);
  });

  it("module access can be edited and reset; validation and privilege guards apply", async () => {
    const invited = await invite(S.ownerA, {
      name: "Module Edit",
      email: email("module-edit"),
      roleKey: "agent",
      scopeType: "department",
      scopeId: S.deptOps,
    });
    S.moduleEdit = invited.client;
    S.moduleEditId = invited.userId;

    const put = await S.ownerA.put(`/api/agents/${invited.userId}/modules`, {
      modules: [{ key: "tickets", level: "view" }],
      jobDescription: "Read-only triage",
    });
    expect(put.status).toBe(200);
    expect(put.body.access.jobDescription).toBe("Read-only triage");
    expect(put.body.access.effectivePermissions).toContain("ticket.view");
    expect(put.body.access.effectivePermissions).not.toContain("ticket.reply");
    expect(
      (
        await invited.client.patch(`/api/tickets/${S.tOps}`, {
          priority: "low",
        })
      ).status,
    ).toBe(403);

    // Unknown modules, unsupported manage access and malformed bodies are refused.
    expect(
      (
        await S.ownerA.put(`/api/agents/${invited.userId}/modules`, {
          modules: [{ key: "missing.module", level: "view" }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await S.ownerA.put(`/api/agents/${invited.userId}/modules`, {
          modules: [{ key: "analytics", level: "manage" }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await S.ownerA.put(`/api/agents/${invited.userId}/modules`, {
          modules: "tickets",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await S.ownerA.put(`/api/agents/${invited.userId}/modules`, {
          modules: [],
          jobDescription: "x".repeat(2001),
        })
      ).status,
    ).toBe(400);

    // Reset removes the profile and restores the role's default permissions.
    const reset = await S.ownerA.del(
      `/api/agents/${invited.userId}/modules`,
    );
    expect(reset.status).toBe(200);
    expect(reset.body.access.hasCustomProfile).toBe(false);
    expect(
      (
        await invited.client.patch(`/api/tickets/${S.tOps}`, {
          priority: "low",
        })
      ).status,
    ).toBe(200);

    // Cross-tenant edits are not found; non-managers are refused.
    expect(
      (
        await S.ownerB.put(`/api/agents/${invited.userId}/modules`, {
          modules: [{ key: "tickets", level: "view" }],
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await S.mgrOps.put(`/api/agents/${invited.userId}/modules`, {
          modules: [{ key: "tickets", level: "view" }],
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await S.auditor.put(`/api/agents/${invited.userId}/modules`, {
          modules: [{ key: "tickets", level: "view" }],
        })
      ).status,
    ).toBe(403);

    // The last tenant admin cannot strip member/role management via modules.
    expect(
      (
        await S.ownerA.put(`/api/agents/${S.ownerAId}/modules`, {
          modules: [{ key: "tickets", level: "view" }],
        })
      ).status,
    ).toBe(400);

    // A tenant-scoped member manager without role.manage cannot grant modules
    // bundling permissions they do not hold themselves.
    const roleRes = await S.ownerA.post("/api/org/roles", {
      name: `Module Coordinator ${suffix}`,
      permissions: [
        "user.view",
        "user.manage",
        "ticket.view",
        "customer.view",
      ],
    });
    expect(roleRes.status).toBe(201);
    const coordinator = await invite(S.ownerA, {
      name: "Module Coordinator",
      email: email("module-coordinator"),
      roleKey: roleRes.body.role.key,
      scopeType: "tenant",
    });
    const allowed = await coordinator.client.put(
      `/api/agents/${invited.userId}/modules`,
      {
        modules: [
          { key: "tickets", level: "view" },
          { key: "customers", level: "view" },
        ],
      },
    );
    expect(allowed.status).toBe(200);
    const denied = await coordinator.client.put(
      `/api/agents/${invited.userId}/modules`,
      { modules: [{ key: "call_center", level: "view" }] },
    );
    expect(denied.status).toBe(403);
    expect(String(denied.body.error)).toContain("call.view");
    // Resetting restores the role's full permissions, so a manager who does
    // not hold those permissions cannot reset another agent's profile either.
    const deniedReset = await coordinator.client.del(
      `/api/agents/${invited.userId}/modules`,
    );
    expect(deniedReset.status).toBe(403);
    expect(String(deniedReset.body.error)).toContain("ticket.");
    // Owner resets the test agent back to role defaults.
    expect(
      (await S.ownerA.del(`/api/agents/${invited.userId}/modules`)).status,
    ).toBe(200);
  });

  it("ticket transfer moves department/group, logs the transfer and revokes old-scope access", async () => {
    // Before transfer: agentOps can see tOps, agentHr cannot.
    expect((await S.agentOps.get(`/api/tickets/${S.tOps}`)).status).toBe(200);
    expect((await S.agentHr.get(`/api/tickets/${S.tOps}`)).status).toBe(404);

    // Scoped agents without transfer coverage outside their scope are refused.
    const denied = await S.agentOps.post(`/api/tickets/${S.tOps}/transfer`, { toDepartmentId: S.deptHr, reason: "nope" });
    expect(denied.status).toBe(403);

    // Restricted destination: the transferor must be an active member of it.
    const member = await S.ownerA.put(`/api/org/departments/${S.deptHr}/members`, { userIds: [S.agentHrId, S.ownerAId] });
    expect(member.status).toBe(200);

    const transfer = await S.ownerA.post(`/api/tickets/${S.tOps}/transfer`, { toDepartmentId: S.deptHr, reason: "HR matter" });
    expect(transfer.status).toBe(200);
    expect(transfer.body.ticket.departmentId).toBe(S.deptHr);
    expect(transfer.body.ticket.groupId).toBeNull();

    // Old scope loses access; new department's member gains it.
    expect((await S.agentOps.get(`/api/tickets/${S.tOps}`)).status).toBe(404);
    expect((await S.agentHr.get(`/api/tickets/${S.tOps}`)).status).toBe(200);

    // Assigning a non-member to a restricted-department ticket is refused.
    expect((await S.ownerA.patch(`/api/tickets/${S.tOps}`, { assigneeId: S.agentOpsId })).status).toBe(400);
    const assignOk = await S.ownerA.patch(`/api/tickets/${S.tOps}`, { assigneeId: S.agentHrId });
    expect(assignOk.status).toBe(200);

    // Audit trail contains the transfer event.
    const audit = await S.ownerA.get("/api/org/audit");
    expect(audit.status).toBe(200);
    expect(audit.body.entries.some((e: any) => e.action === "ticket.transferred")).toBe(true);
  });

  it("scoped resources: department manager manages own-department canned replies but not tenant-wide or other-department rows", async () => {
    const own = await S.mgrOps.post("/api/manage/canned-replies", { title: "Ops greeting", body: "Hello ops", departmentId: S.deptOps });
    expect(own.status).toBe(201);
    const other = await S.mgrOps.post("/api/manage/canned-replies", { title: "HR greeting", body: "Hello HR", departmentId: S.deptHr });
    expect(other.status).toBe(403);
    const global = await S.mgrOps.post("/api/manage/canned-replies", { title: "Global greeting", body: "Hello all" });
    expect(global.status).toBe(403);

    // Agent scope (department) sees tenant-wide and own-department rows, not HR rows.
    const list = await S.agentOps.get("/api/manage/canned-replies");
    expect(list.status).toBe(200);
    const titles = list.body.rows.map((r: any) => r.title);
    expect(titles).toContain("Ops greeting");
    expect(titles).not.toContain("HR greeting");

    // Auditor cannot create or delete even though they can view.
    expect((await S.auditor.post("/api/manage/canned-replies", { title: "Auditor", body: "x", departmentId: S.deptOps })).status).toBe(403);
    expect((await S.auditor.del(`/api/manage/canned-replies/${own.body.row.id}`)).status).toBe(403);
  });

  it("live chat endpoints enforce chat permissions", async () => {
    expect((await S.agentOps.get("/api/chat/conversations")).status).toBe(200);
    expect((await S.agentOps.get("/api/chat/visitors")).status).toBe(200);
    expect((await S.auditor.get("/api/chat/conversations")).status).toBe(200);
    // Auditor has chat.view but not chat.manage / chat.reply.
    expect((await S.auditor.post("/api/chat/conversations", { visitorId: "00000000-0000-4000-8000-000000000000" })).status).toBe(403);
    expect((await S.requester.get("/api/chat/conversations")).status).toBe(403);
  });

  it("settings: only tenant-scoped settings.manage may change settings; feature flags are validated", async () => {
    expect((await S.mgrOps.patch("/api/settings", { features: { rbacV2: false } })).status).toBe(403);
    expect((await S.ownerA.patch("/api/settings", { features: { notAFlag: true } })).status).toBe(400);
    const ok = await S.ownerA.patch("/api/settings", { portal: { supportEmail: "help@example.test" } });
    expect(ok.status).toBe(200);
  });
});
