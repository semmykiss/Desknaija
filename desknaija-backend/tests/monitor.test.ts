import { describe, expect, it } from "vitest";
import {
  DASHBOARD_ENTRY_PERMISSIONS,
  PERMISSIONS,
  ROLE_DEFS,
  type PermissionCode,
  type ScopeType,
} from "@/lib/authz/permissions";
import { buildActor } from "@/lib/authz/actor";
import {
  canMonitorTicket,
  canSeeTicket,
  canUseSupervisorMonitor,
  hasPermission,
  type Actor,
  type Assignment,
} from "@/lib/authz/policy";
import {
  ACCESS_MODULES,
  MODULE_PRESETS,
  deriveModuleSelectionFromPermissions,
  permissionsForSelection,
} from "@/lib/authz/modules";
import {
  monitorChatScopeAllowsConversation,
  monitorConversationEventAllowed,
  monitorInboxEventRelevant,
} from "@/lib/monitor-stream";

const TENANT = "tenant-a";
const USER = "user-supervisor";
const AGENT = "user-agent";
const OTHER_AGENT = "user-other";
const DEPT_OPS = "dept-ops";
const DEPT_HR = "dept-hr";
const GROUP_OPS = "group-ops";
const GROUP_OPS_2 = "group-ops-2";

function assignment(
  permissions: PermissionCode[],
  scopeType: ScopeType,
  scopeId: string | null = null,
): Assignment {
  return {
    id: `a-${scopeType}-${scopeId ?? "null"}`,
    roleId: "r-custom",
    roleKey: "group_supervisor",
    roleName: "Group supervisor",
    scopeType,
    scopeId,
    permissions,
  };
}

function actor(overrides: Partial<Actor> & { assignments?: Assignment[] } = {}): Actor {
  return buildActor({
    userId: overrides.userId ?? USER,
    tenantId: overrides.tenantId ?? TENANT,
    name: "Supervisor",
    email: "supervisor@example.test",
    legacyRole: overrides.legacyRole ?? "agent",
    rbacV2: overrides.rbacV2 ?? true,
    assignments: overrides.assignments ?? [],
    departmentIds: overrides.departmentIds ?? [],
    groupIds: overrides.groupIds ?? [],
    groupDepartments: overrides.groupDepartments ?? {
      [GROUP_OPS]: DEPT_OPS,
      [GROUP_OPS_2]: DEPT_OPS,
    },
  });
}

describe("supervisor monitor permission and module catalogue", () => {
  it("registers monitor.view and monitor.note and grants them to group_supervisor (and tenant_admin)", () => {
    expect(PERMISSIONS["monitor.view"]).toBeTruthy();
    expect(PERMISSIONS["monitor.view"].category).toBe("monitor");
    expect(PERMISSIONS["monitor.note"]).toBeTruthy();
    expect(PERMISSIONS["monitor.note"].category).toBe("monitor");
    expect(ROLE_DEFS.group_supervisor.permissions).toContain("monitor.view");
    expect(ROLE_DEFS.group_supervisor.permissions).toContain("monitor.note");
    expect(ROLE_DEFS.tenant_admin.permissions).toContain("monitor.view");
    expect(ROLE_DEFS.tenant_admin.permissions).toContain("monitor.note");
    expect(ROLE_DEFS.agent.permissions).not.toContain("monitor.view");
    expect(ROLE_DEFS.agent.permissions).not.toContain("monitor.note");
    expect(ROLE_DEFS.requester.permissions).not.toContain("monitor.view");
    expect(ROLE_DEFS.requester.permissions).not.toContain("monitor.note");
    expect(DASHBOARD_ENTRY_PERMISSIONS).toContain("monitor.view");
  });

  it("restricts Supervisor Monitor to supervisor and admin roles only", () => {
    const byRole = (roleKey: string, permission: PermissionCode) =>
      actor({
        assignments: [
          { ...assignment([permission], "tenant"), roleKey },
        ],
      });
    expect(canUseSupervisorMonitor(byRole("group_supervisor", "monitor.view"))).toBe(true);
    expect(canUseSupervisorMonitor(byRole("tenant_admin", "monitor.view"))).toBe(true);
    // An agent or custom role that is granted monitor.view must still not see it.
    expect(canUseSupervisorMonitor(byRole("agent", "monitor.view"))).toBe(false);
    expect(canUseSupervisorMonitor(byRole("custom_qa", "monitor.view"))).toBe(false);
    // A supervisor without the permission also cannot use it.
    expect(canUseSupervisorMonitor(byRole("group_supervisor", "chat.view"))).toBe(false);
  });

  it("exposes a Supervisor Monitor module with note-only manage permission and includes it in supervisor presets", () => {
    const mod = ACCESS_MODULES.find((m) => m.key === "supervisor_monitor");
    expect(mod).toBeTruthy();
    expect(mod?.view).toEqual(["monitor.view"]);
    expect(mod?.manage).toEqual(["monitor.note"]);
    expect(permissionsForSelection([{ key: "supervisor_monitor", level: "view" }])).toEqual([
      "monitor.view",
    ]);
    expect(permissionsForSelection([{ key: "supervisor_monitor", level: "manage" }])).toEqual([
      "monitor.view",
      "monitor.note",
    ]);
    const teamLead = MODULE_PRESETS.find((p) => p.key === "team_lead");
    expect(teamLead?.modules.find((m) => m.key === "supervisor_monitor")?.level).toBe("manage");
    expect(deriveModuleSelectionFromPermissions(["monitor.view"]).map((m) => m.key)).toContain(
      "supervisor_monitor",
    );
    expect(
      deriveModuleSelectionFromPermissions(["monitor.view", "monitor.note"]).find(
        (m) => m.key === "supervisor_monitor",
      )?.level,
    ).toBe("manage");
  });
});

describe("monitor ticket policy", () => {
  const opsTicket = { departmentId: DEPT_OPS, groupId: GROUP_OPS, assigneeId: AGENT };
  const opsTicket2 = { departmentId: DEPT_OPS, groupId: GROUP_OPS_2, assigneeId: AGENT };
  const hrTicket = { departmentId: DEPT_HR, groupId: null, assigneeId: OTHER_AGENT };

  it("monitor.view alone does not grant normal ticket.view, and vice versa", () => {
    const monitorOnly = actor({
      assignments: [assignment(["monitor.view"], "group", GROUP_OPS)],
    });
    expect(hasPermission(monitorOnly, "monitor.view")).toBe(true);
    expect(canMonitorTicket(monitorOnly, opsTicket, false)).toBe(true);
    expect(canSeeTicket(monitorOnly, opsTicket, false)).toBe(false);

    const viewOnly = actor({
      assignments: [assignment(["ticket.view"], "group", GROUP_OPS)],
    });
    expect(canSeeTicket(viewOnly, opsTicket, false)).toBe(true);
    expect(canMonitorTicket(viewOnly, opsTicket, false)).toBe(false);
  });

  it("group scope monitors only tickets in the assigned group, tenant scope sees all", () => {
    const supervisor = actor({
      assignments: [assignment(["monitor.view"], "group", GROUP_OPS)],
    });
    expect(canMonitorTicket(supervisor, opsTicket, false)).toBe(true);
    expect(canMonitorTicket(supervisor, opsTicket2, false)).toBe(false);
    expect(canMonitorTicket(supervisor, hrTicket, false)).toBe(false);

    const admin = actor({
      assignments: [assignment(["monitor.view"], "tenant")],
    });
    expect(canMonitorTicket(admin, opsTicket, false)).toBe(true);
    expect(canMonitorTicket(admin, opsTicket2, false)).toBe(true);
    expect(canMonitorTicket(admin, hrTicket, false)).toBe(true);
  });

  it("department scope and restricted-department membership are enforced", () => {
    const hrSupervisor = actor({
      assignments: [assignment(["monitor.view"], "department", DEPT_HR)],
    });
    expect(canMonitorTicket(hrSupervisor, hrTicket, true)).toBe(false);
    const memberSupervisor = actor({
      assignments: [assignment(["monitor.view"], "department", DEPT_HR)],
      departmentIds: [DEPT_HR],
    });
    expect(canMonitorTicket(memberSupervisor, hrTicket, true)).toBe(true);
    expect(canMonitorTicket(memberSupervisor, opsTicket, false)).toBe(false);

    const opsGroupSupervisor = actor({
      assignments: [assignment(["monitor.view"], "group", GROUP_OPS)],
      departmentIds: [],
    });
    const restrictedOpsTicket = { ...opsTicket };
    expect(canMonitorTicket(opsGroupSupervisor, restrictedOpsTicket, true)).toBe(false);
    const opsMember = actor({
      assignments: [assignment(["monitor.view"], "group", GROUP_OPS)],
      departmentIds: [DEPT_OPS],
    });
    expect(canMonitorTicket(opsMember, restrictedOpsTicket, true)).toBe(true);
  });
});

describe("monitor live-chat stream filtering and scope", () => {
  const scoped = { all: false, assigneeIds: [AGENT] };

  it("only forwards relevant scoped events and never typing/availability", () => {
    expect(monitorInboxEventRelevant(scoped, "message", { assigneeId: AGENT })).toBe(true);
    expect(monitorInboxEventRelevant(scoped, "conversation.created", { assigneeId: AGENT })).toBe(true);
    expect(monitorInboxEventRelevant(scoped, "message", { assigneeId: OTHER_AGENT })).toBe(false);
    expect(monitorInboxEventRelevant(scoped, "message", { assigneeId: null })).toBe(false);
    expect(monitorInboxEventRelevant(scoped, "message", {})).toBe(false);
    expect(monitorInboxEventRelevant(scoped, "typing", { assigneeId: AGENT })).toBe(false);
    expect(monitorInboxEventRelevant(scoped, "agent.updated", { assigneeId: AGENT })).toBe(false);

    const tenantScope = { all: true, assigneeIds: [] };
    expect(monitorInboxEventRelevant(tenantScope, "message", { assigneeId: OTHER_AGENT })).toBe(true);
    expect(monitorInboxEventRelevant(tenantScope, "conversation.created", {})).toBe(true);
    expect(monitorInboxEventRelevant(tenantScope, "typing", { assigneeId: AGENT })).toBe(false);
    expect(monitorInboxEventRelevant(tenantScope, "agent.updated", {})).toBe(false);
  });

  it("conversation stream excludes typing and scope checks assignees", () => {
    expect(monitorConversationEventAllowed("message")).toBe(true);
    expect(monitorConversationEventAllowed("conversation")).toBe(true);
    expect(monitorConversationEventAllowed("typing")).toBe(false);
    expect(monitorConversationEventAllowed("call")).toBe(false);

    expect(monitorChatScopeAllowsConversation(scoped, { assigneeId: AGENT })).toBe(true);
    expect(monitorChatScopeAllowsConversation(scoped, { assigneeId: OTHER_AGENT })).toBe(false);
    expect(monitorChatScopeAllowsConversation(scoped, { assigneeId: null })).toBe(false);
    const tenantScope = { all: true, assigneeIds: [] };
    expect(monitorChatScopeAllowsConversation(tenantScope, { assigneeId: null })).toBe(true);
    expect(monitorChatScopeAllowsConversation(tenantScope, { assigneeId: OTHER_AGENT })).toBe(true);
  });
});
