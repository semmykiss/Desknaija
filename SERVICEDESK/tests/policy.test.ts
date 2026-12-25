import { describe, expect, it } from "vitest";
import {
  ROLE_DEFS,
  PERMISSION_CODES,
  SYSTEM_ROLE_KEYS,
  type PermissionCode,
  type ScopeType,
} from "@/lib/authz/permissions";
import {
  canAccessTicket,
  canForGroup,
  canInDepartment,
  canManageScoped,
  canSeeTicket,
  canViewScoped,
  coveredDepartments,
  hasPermission,
  hasTenantScope,
  type Actor,
  type Assignment,
} from "@/lib/authz/policy";
import { buildActor, canEnterDashboard, legacyAssignmentsFor } from "@/lib/authz/actor";

const TENANT_A = "tenant-a";
const USER = "user-1";
const OTHER = "user-2";
const DEPT_OPS = "dept-ops";
const DEPT_HR = "dept-hr";
const GROUP_OPS = "group-ops";
const GROUP_OPS_2 = "group-ops-2";

function roleAssignment(
  roleKey: keyof typeof ROLE_DEFS,
  scopeType: ScopeType,
  scopeId: string | null = null,
  overridePermissions?: PermissionCode[]
): Assignment {
  const def = ROLE_DEFS[roleKey];
  return {
    id: `a-${roleKey}-${scopeType}-${scopeId ?? "null"}`,
    roleId: `r-${roleKey}`,
    roleKey,
    roleName: def.name,
    scopeType,
    scopeId,
    permissions: overridePermissions ?? ([...def.permissions] as PermissionCode[]),
  };
}

function makeActor(overrides: Partial<Actor> & { assignments?: Assignment[] } = {}): Actor {
  const assignments = overrides.assignments ?? [];
  return buildActor({
    userId: overrides.userId ?? USER,
    tenantId: overrides.tenantId ?? TENANT_A,
    name: "Test User",
    email: "test@example.test",
    legacyRole: overrides.legacyRole ?? "agent",
    rbacV2: overrides.rbacV2 ?? true,
    assignments,
    departmentIds: overrides.departmentIds ?? [],
    groupIds: overrides.groupIds ?? [],
    groupDepartments: overrides.groupDepartments ?? { [GROUP_OPS]: DEPT_OPS, [GROUP_OPS_2]: DEPT_OPS },
  });
}

type Ticket = { departmentId: string | null; groupId: string | null; assigneeId: string | null };
const ticketOps = (extra: Partial<Ticket> = {}): Ticket => ({ departmentId: DEPT_OPS, groupId: GROUP_OPS, assigneeId: OTHER, ...extra });
const ticketHr = (extra: Partial<Ticket> = {}): Ticket => ({ departmentId: DEPT_HR, groupId: null, assigneeId: OTHER, ...extra });

describe("permission catalogue and default roles", () => {
  it("platform admin has no ticket content by default", () => {
    expect(ROLE_DEFS.platform_admin.permissions).toEqual(["platform.operate"]);
    const actor = makeActor({ assignments: [roleAssignment("platform_admin", "tenant")] });
    expect(hasPermission(actor, "platform.operate")).toBe(true);
    for (const p of ["ticket.view", "ticket.update", "customer.view", "audit.view"] as PermissionCode[]) {
      expect(hasPermission(actor, p)).toBe(false);
      expect(canSeeTicket(actor, ticketOps(), false)).toBe(false);
    }
    expect(canEnterDashboard(actor)).toBe(false);
  });

  it("requester has no dashboard permissions", () => {
    expect(ROLE_DEFS.requester.permissions).toEqual([]);
    const actor = makeActor({ assignments: [roleAssignment("requester", "own")] });
    expect(actor.permissions.size).toBe(0);
    expect(canEnterDashboard(actor)).toBe(false);
    expect(canSeeTicket(actor, { departmentId: DEPT_OPS, groupId: null, assigneeId: USER }, false)).toBe(false);
  });

  it("auditor is read-only: can view but cannot mutate", () => {
    const actor = makeActor({ assignments: [roleAssignment("auditor", "tenant")] });
    expect(hasTenantScope(actor, "audit.view")).toBe(true);
    for (const p of [
      "ticket.create", "ticket.update", "ticket.assign", "ticket.close", "ticket.transfer", "ticket.reply", "ticket.note",
      "user.manage", "role.manage", "department.manage", "group.manage", "settings.manage",
      "sla.manage", "canned.manage", "automation.manage", "category.manage", "tag.manage", "kb.manage",
    ] as PermissionCode[]) {
      expect(hasPermission(actor, p), p).toBe(false);
    }
    for (const p of ["ticket.view", "report.view", "audit.view", "customer.view", "settings.view"] as PermissionCode[]) {
      expect(hasPermission(actor, p), p).toBe(true);
    }
    expect(canEnterDashboard(actor)).toBe(true);
  });

  it("deny by default: no assignments means no permissions at all", () => {
    const actor = makeActor();
    expect(actor.permissions.size).toBe(0);
    for (const p of PERMISSION_CODES) expect(hasPermission(actor, p), p).toBe(false);
    expect(canSeeTicket(actor, ticketOps({ assigneeId: USER }), false)).toBe(false);
    expect(canEnterDashboard(actor)).toBe(false);
    expect(coveredDepartments(actor, "ticket.view")).toEqual({ all: false, ids: [] });
  });

  it("every system role only bundles real permission codes", () => {
    for (const key of SYSTEM_ROLE_KEYS) {
      for (const p of ROLE_DEFS[key].permissions) {
        expect(PERMISSION_CODES, `${key}.${p}`).toContain(p);
      }
    }
  });
});

describe("role × scope × action matrix", () => {
  const cases: {
    name: string;
    role: keyof typeof ROLE_DEFS;
    scope: ScopeType;
    scopeId: string | null;
    deptIds?: string[];
    groupIds?: string[];
    allowed: [Ticket, boolean, PermissionCode][];
    refused: [Ticket, boolean, PermissionCode][];
  }[] = [
    {
      name: "tenant_admin @ tenant",
      role: "tenant_admin",
      scope: "tenant",
      scopeId: null,
      allowed: [
        [ticketOps(), false, "ticket.update"],
        [ticketHr(), false, "ticket.update"],
        [ticketOps({ assigneeId: OTHER }), false, "ticket.close"],
        [ticketHr(), false, "ticket.transfer"],
      ],
      refused: [[ticketHr(), true, "ticket.transfer"]], // restricted dept requires membership even for tenant admins
    },
    {
      name: "agent @ department (ops)",
      role: "agent",
      scope: "department",
      scopeId: DEPT_OPS,
      deptIds: [DEPT_OPS],
      allowed: [
        [ticketOps({ assigneeId: OTHER }), false, "ticket.view"],
        [ticketOps({ assigneeId: OTHER }), false, "ticket.update"],
        [ticketOps({ assigneeId: USER, groupId: null }), false, "ticket.close"],
        [ticketOps(), false, "ticket.transfer"],
      ],
      refused: [
        [ticketHr(), false, "ticket.view"],
        [ticketHr(), false, "ticket.update"],
        [ticketHr(), false, "ticket.close"],
        [ticketOps(), false, "ticket.merge"], // reserved, not granted
        [ticketOps(), false, "user.manage"],
        [ticketOps(), false, "role.manage"],
        [ticketOps(), false, "audit.view"],
      ],
    },
    {
      name: "agent @ group (ops group)",
      role: "agent",
      scope: "group",
      scopeId: GROUP_OPS,
      deptIds: [DEPT_OPS],
      groupIds: [GROUP_OPS],
      allowed: [
        [ticketOps(), false, "ticket.view"],
        [ticketOps({ assigneeId: OTHER }), false, "ticket.reply"],
      ],
      refused: [
        [ticketOps({ groupId: GROUP_OPS_2 }), false, "ticket.view"],
        [ticketOps({ groupId: null }), false, "ticket.view"],
        [ticketHr(), false, "ticket.view"],
        [ticketOps({ groupId: GROUP_OPS_2 }), false, "ticket.update"],
      ],
    },
    {
      name: "agent @ own",
      role: "agent",
      scope: "own",
      scopeId: null,
      allowed: [
        [ticketOps({ assigneeId: USER }), false, "ticket.view"],
        [ticketHr({ assigneeId: USER }), false, "ticket.reply"],
        [{ departmentId: null, groupId: null, assigneeId: USER }, false, "ticket.update"],
      ],
      refused: [
        [ticketOps({ assigneeId: OTHER }), false, "ticket.view"],
        [ticketOps({ assigneeId: OTHER }), false, "ticket.reply"],
        [{ departmentId: null, groupId: null, assigneeId: OTHER }, false, "ticket.view"],
      ],
    },
    {
      name: "department_manager @ department (ops)",
      role: "department_manager",
      scope: "department",
      scopeId: DEPT_OPS,
      deptIds: [DEPT_OPS],
      allowed: [
        [ticketOps({ assigneeId: OTHER }), false, "ticket.assign"],
        [ticketOps({ assigneeId: OTHER }), false, "ticket.close"],
        [ticketOps(), false, "ticket.transfer"],
        [ticketOps(), false, "sla.manage"],
        [ticketOps(), false, "canned.manage"],
        [ticketOps(), false, "automation.manage"],
      ],
      refused: [
        [ticketHr(), false, "ticket.view"],
        [ticketOps(), false, "user.manage"],
        [ticketOps(), false, "role.manage"],
        [ticketOps(), false, "settings.manage"],
        [ticketOps(), false, "department.manage"],
        [ticketOps(), false, "audit.view"],
      ],
    },
    {
      name: "group_supervisor @ group (ops group)",
      role: "group_supervisor",
      scope: "group",
      scopeId: GROUP_OPS,
      deptIds: [DEPT_OPS],
      groupIds: [GROUP_OPS],
      allowed: [
        [ticketOps({ assigneeId: OTHER }), false, "ticket.assign"],
        [ticketOps(), false, "ticket.close"],
        [ticketOps(), false, "canned.manage"],
        [ticketOps(), false, "macro.manage"],
      ],
      refused: [
        [ticketOps({ groupId: GROUP_OPS_2 }), false, "ticket.view"],
        [ticketHr(), false, "ticket.assign"],
        [ticketOps(), false, "sla.manage"],
        [ticketOps(), false, "automation.manage"],
        [ticketOps(), false, "group.manage"],
        [ticketOps(), false, "user.manage"],
        [ticketOps(), false, "kb.manage"],
      ],
    },
  ];

  for (const c of cases) {
    describe(c.name, () => {
      const actor = makeActor({
        assignments: [roleAssignment(c.role, c.scope, c.scopeId)],
        departmentIds: c.deptIds ?? [],
        groupIds: c.groupIds ?? [],
      });
      for (const [ticket, restricted, permission] of c.allowed) {
        it(`allows ${permission} on ${ticket.departmentId}/${ticket.groupId}/${ticket.assigneeId === USER ? "self" : "other"}`, () => {
          expect(canAccessTicket(actor, ticket, restricted, permission)).toBe(true);
        });
      }
      for (const [ticket, restricted, permission] of c.refused) {
        it(`refuses ${permission} on ${ticket.departmentId ?? "none"}/${ticket.groupId ?? "none"}/${ticket.assigneeId === USER ? "self" : "other"}${restricted ? " (restricted)" : ""}`, () => {
          expect(canAccessTicket(actor, ticket, restricted, permission)).toBe(false);
        });
      }
    });
  }
});

describe("restricted departments", () => {
  it("tenant_admin who is not a member cannot see or act on restricted department tickets", () => {
    const actor = makeActor({ assignments: [roleAssignment("tenant_admin", "tenant")], departmentIds: [DEPT_OPS] });
    expect(canSeeTicket(actor, ticketHr(), true)).toBe(false);
    expect(canAccessTicket(actor, ticketHr(), true, "ticket.update")).toBe(false);
    // Unrestricted departments are unaffected.
    expect(canSeeTicket(actor, ticketOps(), false)).toBe(true);
  });

  it("auditor at tenant scope cannot read restricted department tickets without membership", () => {
    const auditor = makeActor({ assignments: [roleAssignment("auditor", "tenant")], departmentIds: [] });
    expect(canSeeTicket(auditor, ticketHr(), true)).toBe(false);
    expect(canSeeTicket(auditor, ticketOps(), false)).toBe(true);
  });

  it("an active member of the restricted department with a covering assignment can see and act", () => {
    const hrAgent = makeActor({
      assignments: [roleAssignment("agent", "department", DEPT_HR)],
      departmentIds: [DEPT_HR],
    });
    expect(canSeeTicket(hrAgent, ticketHr(), true)).toBe(true);
    expect(canAccessTicket(hrAgent, ticketHr(), true, "ticket.update")).toBe(true);
    expect(canAccessTicket(hrAgent, ticketHr(), true, "ticket.assign")).toBe(true);
    // Membership alone without a covering permission is not enough.
    expect(canAccessTicket(hrAgent, ticketHr(), true, "user.manage")).toBe(false);
  });

  it("a member whose department membership was removed loses access even with a tenant role", () => {
    const admin = makeActor({ assignments: [roleAssignment("tenant_admin", "tenant")], departmentIds: [] });
    expect(canSeeTicket(admin, ticketHr(), true)).toBe(false);
    expect(canSeeTicket(admin, ticketHr(), false)).toBe(true);
  });
});

describe("scope helpers", () => {
  it("coveredDepartments expands groups and department/tenant scopes", () => {
    const groupActor = makeActor({
      assignments: [roleAssignment("agent", "group", GROUP_OPS_2)],
      departmentIds: [DEPT_OPS],
      groupIds: [GROUP_OPS_2],
    });
    expect(coveredDepartments(groupActor, "ticket.view")).toEqual({ all: false, ids: [DEPT_OPS] });
    expect(coveredDepartments(groupActor, "ticket.close")).toEqual({ all: false, ids: [DEPT_OPS] });
    expect(canInDepartment(groupActor, "ticket.view", DEPT_OPS)).toBe(true);
    expect(canInDepartment(groupActor, "ticket.view", DEPT_HR)).toBe(false);
    expect(canInDepartment(groupActor, "ticket.view", null)).toBe(false);

    const tenantActor = makeActor({ assignments: [roleAssignment("tenant_admin", "tenant")] });
    expect(coveredDepartments(tenantActor, "ticket.view")).toEqual({ all: true, ids: [] });
    expect(canInDepartment(tenantActor, "ticket.view", DEPT_HR)).toBe(true);
    expect(canInDepartment(tenantActor, "ticket.view", null)).toBe(true);
  });

  it("canForGroup: tenant covers all groups, department covers its groups, group only itself", () => {
    const tenantAdmin = makeActor({ assignments: [roleAssignment("tenant_admin", "tenant")] });
    expect(canForGroup(tenantAdmin, "group.manage", GROUP_OPS, DEPT_OPS)).toBe(true);

    const deptMgr = makeActor({
      assignments: [roleAssignment("department_manager", "department", DEPT_OPS)],
      departmentIds: [DEPT_OPS],
    });
    expect(canForGroup(deptMgr, "group.manage", GROUP_OPS, DEPT_OPS)).toBe(true);
    expect(canForGroup(deptMgr, "group.manage", GROUP_OPS, DEPT_HR)).toBe(false);

    const sup = makeActor({
      assignments: [roleAssignment("group_supervisor", "group", GROUP_OPS)],
      departmentIds: [DEPT_OPS],
      groupIds: [GROUP_OPS],
    });
    expect(canForGroup(sup, "group.manage", GROUP_OPS, DEPT_OPS)).toBe(false); // role lacks group.manage
    expect(canForGroup(sup, "ticket.assign", GROUP_OPS, DEPT_OPS)).toBe(true);
    expect(canForGroup(sup, "ticket.assign", GROUP_OPS_2, DEPT_OPS)).toBe(false);
  });

  it("canViewScoped / canManageScoped handle tenant-wide, department and group scopes", () => {
    const tenantAdmin = makeActor({ assignments: [roleAssignment("tenant_admin", "tenant")] });
    expect(canViewScoped(tenantAdmin, "sla.view", { departmentId: null })).toBe(true);
    expect(canManageScoped(tenantAdmin, "sla.manage", { departmentId: DEPT_HR })).toBe(true);

    const deptMgr = makeActor({
      assignments: [roleAssignment("department_manager", "department", DEPT_OPS)],
      departmentIds: [DEPT_OPS],
    });
    // Tenant-wide rows: visible but not manageable by a non-tenant scope.
    expect(canViewScoped(deptMgr, "sla.view", { departmentId: null })).toBe(true);
    expect(canManageScoped(deptMgr, "sla.manage", { departmentId: null })).toBe(false);
    expect(canManageScoped(deptMgr, "sla.manage", { departmentId: DEPT_OPS, groupId: GROUP_OPS })).toBe(true);
    expect(canManageScoped(deptMgr, "sla.manage", { departmentId: DEPT_HR })).toBe(false);
    expect(canViewScoped(deptMgr, "audit.view", { departmentId: DEPT_OPS })).toBe(false); // lacks audit.view

    const sup = makeActor({
      assignments: [roleAssignment("group_supervisor", "group", GROUP_OPS)],
      departmentIds: [DEPT_OPS],
      groupIds: [GROUP_OPS],
    });
    expect(canManageScoped(sup, "canned.manage", { departmentId: DEPT_OPS, groupId: GROUP_OPS })).toBe(true);
    expect(canManageScoped(sup, "canned.manage", { departmentId: DEPT_OPS, groupId: GROUP_OPS_2 })).toBe(false);
    expect(canManageScoped(sup, "canned.manage", { departmentId: null })).toBe(false);
    expect(canManageScoped(sup, "canned.manage", { departmentId: DEPT_HR })).toBe(false);
    // A group supervisor can view department rows in their group's department.
    expect(canViewScoped(sup, "canned.view", { departmentId: DEPT_OPS })).toBe(true);
    expect(canViewScoped(sup, "canned.view", { departmentId: DEPT_HR })).toBe(false);
  });

  it("tenant scope requires the exact permission on a tenant-scoped assignment", () => {
    const agent = makeActor({
      assignments: [roleAssignment("agent", "department", DEPT_OPS)],
      departmentIds: [DEPT_OPS],
    });
    expect(hasTenantScope(agent, "ticket.view")).toBe(false);

    const mixed = makeActor({
      assignments: [
        roleAssignment("agent", "department", DEPT_OPS),
        roleAssignment("auditor", "tenant"),
      ],
    });
    expect(hasTenantScope(mixed, "ticket.view")).toBe(true);
    expect(hasTenantScope(mixed, "ticket.update")).toBe(false); // agent assignment is only department-scoped
    expect(hasPermission(mixed, "ticket.update")).toBe(true);
  });

  it("multiple assignments combine: union of permissions, each with its own scope", () => {
    const actor = makeActor({
      assignments: [
        roleAssignment("agent", "group", GROUP_OPS),
        roleAssignment("auditor", "department", DEPT_HR),
      ],
      departmentIds: [DEPT_OPS, DEPT_HR],
      groupIds: [GROUP_OPS],
    });
    expect(canSeeTicket(actor, ticketOps(), false)).toBe(true);
    expect(canAccessTicket(actor, ticketOps(), false, "ticket.update")).toBe(true);
    expect(canSeeTicket(actor, ticketHr(), false)).toBe(true);
    expect(canAccessTicket(actor, ticketHr(), false, "ticket.update")).toBe(false); // auditor grant is read-only
    expect(canAccessTicket(actor, ticketHr(), false, "ticket.view")).toBe(true);
  });
});

describe("legacy fallback while rbacV2 is off", () => {
  it("synthesizes assignments from legacy roles", () => {
    expect(legacyAssignmentsFor("admin")[0]).toMatchObject({ roleKey: "tenant_admin", scopeType: "tenant" });
    expect(legacyAssignmentsFor("owner")[0]).toMatchObject({ roleKey: "tenant_admin", scopeType: "tenant" });
    expect(legacyAssignmentsFor("agent")[0]).toMatchObject({ roleKey: "agent", scopeType: "tenant" });
    expect(legacyAssignmentsFor("customer")[0]).toMatchObject({ roleKey: "requester", scopeType: "own" });
    expect(legacyAssignmentsFor("unknown")).toEqual([]);
  });

  it("flag off ignores stored assignments and uses the legacy role", () => {
    const actor = buildActor({
      userId: USER,
      tenantId: TENANT_A,
      name: "Legacy Admin",
      email: "legacy@example.test",
      legacyRole: "admin",
      rbacV2: false,
      assignments: [], // stored assignments are ignored
      departmentIds: [DEPT_OPS],
    });
    expect(actor.rbacV2).toBe(false);
    expect(hasPermission(actor, "ticket.view")).toBe(true);
    expect(canSeeTicket(actor, ticketOps(), false)).toBe(true);

    const legacyCustomer = buildActor({
      userId: USER,
      tenantId: TENANT_A,
      name: "Legacy Customer",
      email: "customer@example.test",
      legacyRole: "customer",
      rbacV2: false,
    });
    expect(canEnterDashboard(legacyCustomer)).toBe(false);
    expect(canSeeTicket(legacyCustomer, ticketOps({ assigneeId: USER }), false)).toBe(false);
  });
});
