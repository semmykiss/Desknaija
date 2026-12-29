import { describe, expect, it } from "vitest";
import {
  buildPrincipal,
  canJoinTicket,
  isUuid,
  resolveRbacV2,
  roomForEmitTarget,
  roomsForPrincipal,
} from "../src/access.js";
import type { TicketRef } from "../src/types.js";

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ADMIN_A = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function principal(
  overrides: Partial<Parameters<typeof buildPrincipal>[0]> = {},
) {
  return buildPrincipal({
    userId: USER_A,
    tenantId: TENANT_A,
    name: "Agent A",
    email: "agent-a@example.test",
    legacyRole: "agent",
    roleKeys: [],
    rbacV2: false,
    ...overrides,
  });
}

describe("principal resolution", () => {
  it("maps legacy roles: owner/admin are supervisors, agents are staff, customers are not", () => {
    const owner = principal({ legacyRole: "owner" });
    expect(owner).toMatchObject({ isAdmin: true, isSupervisor: true });

    const admin = principal({ legacyRole: "admin" });
    expect(admin).toMatchObject({ isAdmin: true, isSupervisor: true });

    const agent = principal({ legacyRole: "agent" });
    expect(agent).toMatchObject({ isAdmin: false, isSupervisor: false });

    expect(principal({ legacyRole: "customer" })).toBeNull();
    expect(principal({ legacyRole: "unknown" })).toBeNull();
  });

  it("uses active role keys when RBAC v2 is enabled", () => {
    const supervisor = principal({
      legacyRole: "agent",
      roleKeys: ["group_supervisor"],
      rbacV2: true,
    });
    expect(supervisor).toMatchObject({
      isAdmin: false,
      isSupervisor: true,
    });

    const tenantAdmin = principal({
      legacyRole: "customer",
      roleKeys: ["tenant_admin"],
      rbacV2: true,
    });
    expect(tenantAdmin).toMatchObject({ isAdmin: true, isSupervisor: true });

    expect(
      principal({
        legacyRole: "admin",
        roleKeys: [],
        rbacV2: true,
      }),
    ).toBeNull();
    expect(
      principal({
        legacyRole: "agent",
        roleKeys: ["platform_admin", "auditor", "requester"],
        rbacV2: true,
      }),
    ).toBeNull();
  });

  it("rejects malformed ids", () => {
    expect(principal({ userId: "not-a-uuid" })).toBeNull();
    expect(isUuid(USER_A)).toBe(true);
    expect(isUuid("nope")).toBe(false);
  });

  it("honours the env override before tenant settings for rbacV2", () => {
    const enabledSettings = { features: { rbacV2: true } };
    expect(resolveRbacV2(enabledSettings, {})).toBe(true);
    expect(resolveRbacV2({}, { FEATURE_RBAC_V2: "1" })).toBe(true);
    expect(resolveRbacV2(enabledSettings, { FEATURE_RBAC_V2: "0" })).toBe(
      false,
    );
    expect(resolveRbacV2(null, { FEATURE_RBAC_V2: "on" })).toBe(true);
    expect(resolveRbacV2({}, {})).toBe(false);
  });
});

describe("tenant-scoped rooms", () => {
  it("assigns every room a tenant prefix and only adds monitor for supervisors", () => {
    const agent = principal()!;
    const admin = principal({ userId: ADMIN_A, legacyRole: "admin" })!;

    const agentRooms = roomsForPrincipal(agent);
    expect(agentRooms).toEqual([
      `tenant:${TENANT_A}:user:${USER_A}`,
      `tenant:${TENANT_A}:staff`,
      `tenant:${TENANT_A}:queue`,
    ]);
    expect(agentRooms.every((room) => room.startsWith(`tenant:${TENANT_A}:`))).toBe(
      true,
    );

    const adminRooms = roomsForPrincipal(admin);
    expect(adminRooms).toContain(`tenant:${TENANT_A}:monitor`);
    expect(adminRooms).not.toContain(`tenant:${TENANT_B}:monitor`);
  });

  it("builds emit room names from the target's tenant only", () => {
    expect(
      roomForEmitTarget({ type: "tenant", tenantId: TENANT_A }),
    ).toBe(`tenant:${TENANT_A}:staff`);
    expect(
      roomForEmitTarget({ type: "queue", tenantId: TENANT_A }),
    ).toBe(`tenant:${TENANT_A}:queue`);
    expect(
      roomForEmitTarget({ type: "monitor", tenantId: TENANT_A }),
    ).toBe(`tenant:${TENANT_A}:monitor`);
    expect(
      roomForEmitTarget({
        type: "ticket",
        tenantId: TENANT_A,
        ticketId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      }),
    ).toBe(
      `tenant:${TENANT_A}:ticket:dddddddd-dddd-4ddd-8ddd-dddddddddddd`,
    );
    expect(
      roomForEmitTarget({ type: "user", tenantId: TENANT_A, userId: USER_A }),
    ).toBe(`tenant:${TENANT_A}:user:${USER_A}`);
  });
});

describe("ticket room access", () => {
  const baseTicket: TicketRef = {
    id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    tenantId: TENANT_A,
    assigneeId: null,
    status: "open",
  };

  it("lets agents follow unassigned or own tickets only", () => {
    const agent = principal()!;
    expect(canJoinTicket(agent, baseTicket)).toBe(true);
    expect(
      canJoinTicket(agent, { ...baseTicket, assigneeId: USER_A }),
    ).toBe(true);
    expect(
      canJoinTicket(agent, { ...baseTicket, assigneeId: USER_B }),
    ).toBe(false);
  });

  it("lets supervisors follow any ticket in their own tenant", () => {
    const admin = principal({ userId: ADMIN_A, legacyRole: "admin" })!;
    expect(
      canJoinTicket(admin, { ...baseTicket, assigneeId: USER_B }),
    ).toBe(true);
    expect(
      canJoinTicket(admin, { ...baseTicket, tenantId: TENANT_B }),
    ).toBe(false);
  });

  it("never allows a ticket from another tenant", () => {
    const agentA = principal()!;
    expect(
      canJoinTicket(agentA, {
        ...baseTicket,
        tenantId: TENANT_B,
        assigneeId: USER_A,
      }),
    ).toBe(false);
  });
});
