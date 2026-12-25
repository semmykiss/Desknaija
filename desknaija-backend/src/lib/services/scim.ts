/**
 * SCIM 2.0 user/group provisioning service.
 *
 * SCIM Users map to workspace members (`users`) and SCIM Groups map to support
 * groups (`teams`, physical table). Everything is tenant-scoped by the bearer
 * token, soft-deactivates instead of hard-deleting, and reuses the
 * RBAC service functions so audit, last-admin and membership invariants hold.
 */
import { and, asc, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  roleAssignments,
  roles,
  scimTokens,
  teamMembers,
  teams,
  tenants,
  userDepartments,
  users,
} from "@/lib/db/schema";
import { isFeatureEnabled } from "@/lib/features";
import { parseScimToken, verifyScimTokenSecret } from "@/lib/scim/token";
import {
  SCIM_SCHEMAS,
  isScimEmail,
  scimListResponse,
  scimMeta,
  type ScimPagination,
} from "@/lib/scim/protocol";
import { compileScimFilter, ScimFilterError } from "@/lib/scim/filter";
import {
  applyGroupPatch,
  applyUserPatch,
  parseScimGroupInput,
  parseScimPatchRequest,
  parseScimUserInput,
  ScimPatchError,
  type ScimGroupState,
  type ScimUserState,
} from "@/lib/scim/patch";
import { isUuid } from "@/lib/authz/actor";
import type { Actor } from "@/lib/authz/policy";
import type { PermissionCode } from "@/lib/authz/permissions";
import { writeAudit } from "@/lib/audit";
import {
  createGroup,
  deactivateUser,
  getDefaultDepartment,
  reactivateUser,
  setGroupMembers,
  updateGroup,
} from "./rbac";
import { ServiceError } from "./errors";

type ScimTokenRow = typeof scimTokens.$inferSelect;
type UserRow = typeof users.$inferSelect;
type TeamRow = typeof teams.$inferSelect;

// ---------------------------------------------------------------------------
// Token authentication
// ---------------------------------------------------------------------------

export type ScimAuthFailure = {
  ok: false;
  status: 401 | 403;
  code: string;
  message: string;
};

export type ScimAuthSuccess = {
  ok: true;
  token: ScimTokenRow;
  tenantId: string;
};

export async function authenticateScimToken(
  rawToken: string,
  now: Date = new Date(),
): Promise<ScimAuthSuccess | ScimAuthFailure> {
  const parsed = parseScimToken(rawToken);
  if (!parsed) {
    return {
      ok: false,
      status: 401,
      code: "invalid_token",
      message: "Invalid SCIM token",
    };
  }
  const [token] = await db
    .select()
    .from(scimTokens)
    .where(eq(scimTokens.tokenId, parsed.tokenId))
    .limit(1);
  if (
    !token ||
    !verifyScimTokenSecret(parsed.tokenId, parsed.secret, token.secretHash)
  ) {
    return {
      ok: false,
      status: 401,
      code: "invalid_token",
      message: "Invalid SCIM token",
    };
  }
  if (
    token.status !== "active" ||
    token.revokedAt ||
    (token.expiresAt && new Date(token.expiresAt).getTime() <= now.getTime())
  ) {
    return {
      ok: false,
      status: 401,
      code: "token_inactive",
      message: "SCIM token is revoked or expired",
    };
  }

  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, token.tenantId))
    .limit(1);
  if (!tenant) {
    return {
      ok: false,
      status: 401,
      code: "invalid_token",
      message: "Invalid SCIM token",
    };
  }
  if (!isFeatureEnabled("scim", tenant.settings)) {
    return {
      ok: false,
      status: 403,
      code: "feature_disabled",
      message: "SCIM provisioning is not enabled for this workspace",
    };
  }
  return { ok: true, token, tenantId: token.tenantId };
}

/** Update `last_used_at` at most every 15 seconds to avoid a write per call. */
export async function touchScimTokenLastUsed(
  tokenId: string,
  now: Date,
): Promise<void> {
  await db
    .update(scimTokens)
    .set({ lastUsedAt: now })
    .where(
      and(
        eq(scimTokens.id, tokenId),
        or(
          isNull(scimTokens.lastUsedAt),
          lt(scimTokens.lastUsedAt, new Date(now.getTime() - 15_000)),
        ),
      ),
    );
}

/**
 * Synthetic tenant-scoped actor for the RBAC service calls SCIM makes. The
 * token itself is the actor identity (`userId = token.id`), so audit entries
 * are attributable to the SCIM credential without impersonating a person.
 */
export function scimActor(token: ScimTokenRow): Actor {
  const permissions: PermissionCode[] = [
    "user.view",
    "user.manage",
    "group.view",
    "group.manage",
    "role.view",
    "role.manage",
    "department.view",
    "department.manage",
  ];
  return {
    userId: token.id,
    tenantId: token.tenantId,
    name: `SCIM: ${token.name}`,
    email: "scim@desknaija.local",
    legacyRole: "admin",
    rbacV2: true,
    assignments: [
      {
        id: `scim:${token.id}`,
        roleId: `scim:${token.id}`,
        roleKey: "tenant_admin",
        roleName: "SCIM provisioning",
        scopeType: "tenant",
        scopeId: null,
        permissions,
      },
    ],
    permissions: new Set(permissions),
    departmentIds: [],
    groupIds: [],
    groupDepartments: {},
  };
}

function scimAudit(
  token: ScimTokenRow,
  action: string,
  entityType: string,
  entityId: string | null,
  details: Record<string, unknown>,
) {
  return writeAudit({
    tenantId: token.tenantId,
    actorId: token.id,
    actorName: `SCIM: ${token.name}`,
    action,
    entityType,
    entityId,
    details,
  });
}

function patchError(error: unknown): never {
  if (error instanceof ScimPatchError)
    throw new ServiceError(400, error.message, "invalidValue");
  throw error;
}

function filterError(error: unknown): never {
  if (error instanceof ScimFilterError)
    throw new ServiceError(400, error.message, "invalidFilter");
  throw error;
}

// ---------------------------------------------------------------------------
// Resource serializers
// ---------------------------------------------------------------------------

function splitName(name: string): { givenName: string; familyName: string } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { givenName: parts[0] ?? "", familyName: "" };
  return { givenName: parts[0], familyName: parts.slice(1).join(" ") };
}

export function serializeScimUser(row: UserRow, baseUrl: string) {
  const parts = splitName(row.name);
  return {
    schemas: [SCIM_SCHEMAS.user],
    id: row.id,
    ...(row.scimExternalId ? { externalId: row.scimExternalId } : {}),
    userName: row.email,
    name: {
      formatted: row.name,
      givenName: parts.givenName,
      familyName: parts.familyName,
    },
    displayName: row.name,
    emails: [{ value: row.email, type: "work", primary: true }],
    active: row.isActive,
    ...(row.title ? { title: row.title } : {}),
    meta: scimMeta({
      resourceType: "User",
      id: row.id,
      created: row.createdAt,
      lastModified: row.updatedAt,
      location: `${baseUrl}/Users/${row.id}`,
    }),
  };
}

export type ScimGroupMemberView = { value: string; display: string };

export function serializeScimGroup(
  row: TeamRow,
  members: ScimGroupMemberView[],
  baseUrl: string,
) {
  return {
    schemas: [SCIM_SCHEMAS.group],
    id: row.id,
    ...(row.scimExternalId ? { externalId: row.scimExternalId } : {}),
    displayName: row.name,
    members: members.map((m) => ({
      value: m.value,
      display: m.display,
      $ref: `${baseUrl}/Users/${m.value}`,
    })),
    meta: scimMeta({
      resourceType: "Group",
      id: row.id,
      created: row.createdAt,
      lastModified: row.updatedAt,
      location: `${baseUrl}/Groups/${row.id}`,
    }),
  };
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

const USER_FILTER_ATTRS = [
  "id",
  "username",
  "externalid",
  "displayname",
  "name.formatted",
  "name.givenname",
  "name.familyname",
  "title",
  "active",
  "emails.value",
  "emails",
];

function userFilterResolver(row: UserRow) {
  const parts = splitName(row.name);
  return (attribute: string): unknown => {
    switch (attribute) {
      case "id":
        return row.id;
      case "username":
      case "emails.value":
      case "emails":
        return row.email;
      case "externalid":
        return row.scimExternalId;
      case "displayname":
      case "name.formatted":
        return row.name;
      case "name.givenname":
        return parts.givenName;
      case "name.familyname":
        return parts.familyName;
      case "title":
        return row.title;
      case "active":
        return row.isActive;
      default:
        return null;
    }
  };
}

function userSortValue(row: UserRow, key: string): string | number | boolean {
  switch (key) {
    case "userName":
      return row.email.toLowerCase();
    case "displayName":
      return row.name.toLowerCase();
    case "title":
      return (row.title ?? "").toLowerCase();
    case "externalId":
      return (row.scimExternalId ?? "").toLowerCase();
    case "active":
      return row.isActive;
    case "id":
      return row.id;
    default:
      return row.email.toLowerCase();
  }
}

export async function listScimUsers(
  token: ScimTokenRow,
  params: {
    filter?: string | null;
    pagination: ScimPagination;
    sortBy?: string | null;
    sortOrder?: "ascending" | "descending";
    baseUrl: string;
  },
) {
  let predicate: ((resolve: (attribute: string) => unknown) => boolean) | null;
  try {
    predicate = compileScimFilter(params.filter, USER_FILTER_ATTRS);
  } catch (e) {
    filterError(e);
  }

  const rows = await db
    .select()
    .from(users)
    .where(eq(users.tenantId, token.tenantId))
    .orderBy(asc(users.createdAt), asc(users.id));

  const filtered = predicate
    ? rows.filter((row) => predicate!(userFilterResolver(row)))
    : rows;

  const sortBy = params.sortBy ?? "userName";
  const direction = params.sortOrder === "descending" ? -1 : 1;
  const sorted = [...filtered].sort((a, b) => {
    const av = userSortValue(a, sortBy);
    const bv = userSortValue(b, sortBy);
    if (typeof av === "number" && typeof bv === "number")
      return (av - bv) * direction;
    if (typeof av === "boolean" && typeof bv === "boolean")
      return (Number(av) - Number(bv)) * direction;
    return String(av).localeCompare(String(bv)) * direction;
  });

  const start = params.pagination.startIndex - 1;
  const page = sorted.slice(start, start + params.pagination.count);
  return scimListResponse(
    page.map((row) => serializeScimUser(row, params.baseUrl)),
    sorted.length,
    params.pagination.startIndex,
  );
}

export async function getScimUser(
  token: ScimTokenRow,
  id: string,
  baseUrl: string,
) {
  if (!isUuid(id)) throw new ServiceError(404, "User not found", "notFound");
  const [row] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, id), eq(users.tenantId, token.tenantId)))
    .limit(1);
  if (!row) throw new ServiceError(404, "User not found", "notFound");
  return serializeScimUser(row, baseUrl);
}

function assertValidUserState(state: ScimUserState) {
  if (!isScimEmail(state.userName)) {
    throw new ServiceError(
      400,
      "userName must be a valid email address",
      "invalidValue",
    );
  }
  if (!state.displayName || state.displayName.length > 200) {
    throw new ServiceError(
      400,
      "displayName must be 1-200 characters",
      "invalidValue",
    );
  }
}

async function assertUniqueUser(
  tenantId: string,
  state: ScimUserState,
  excludeUserId?: string,
): Promise<string> {
  assertValidUserState(state);
  const email = state.userName.trim().toLowerCase();
  const dupEmail = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        sql`lower(${users.email}) = ${email}`,
        excludeUserId ? ne(users.id, excludeUserId) : sql`true`,
      ),
    )
    .limit(1);
  if (dupEmail.length) {
    throw new ServiceError(
      409,
      `A user with userName '${email}' already exists`,
      "uniqueness",
    );
  }
  if (state.externalId) {
    const dupExternal = await db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.tenantId, tenantId),
          eq(users.scimExternalId, state.externalId),
          excludeUserId ? ne(users.id, excludeUserId) : sql`true`,
        ),
      )
      .limit(1);
    if (dupExternal.length) {
      throw new ServiceError(
        409,
        `A user with externalId '${state.externalId}' already exists`,
        "uniqueness",
      );
    }
  }
  return email;
}

async function provisionScimUserDefaults(tenantId: string, userId: string) {
  const dept = await getDefaultDepartment(tenantId);
  if (dept) {
    await db
      .insert(userDepartments)
      .values({ departmentId: dept.id, userId, tenantId, isActive: true })
      .onConflictDoNothing();
  }
  const [agentRole] = await db
    .select({ id: roles.id })
    .from(roles)
    .where(and(eq(roles.tenantId, tenantId), eq(roles.key, "agent")))
    .limit(1);
  if (agentRole) {
    await db.insert(roleAssignments).values({
      tenantId,
      userId,
      roleId: agentRole.id,
      scopeType: "own",
      scopeId: null,
    });
  }
}

export async function createScimUser(
  token: ScimTokenRow,
  body: unknown,
  baseUrl: string,
) {
  let state: ScimUserState;
  try {
    state = parseScimUserInput(body);
  } catch (e) {
    patchError(e);
  }
  const email = await assertUniqueUser(token.tenantId, state);

  const now = new Date();
  const [row] = await db
    .insert(users)
    .values({
      tenantId: token.tenantId,
      name: state.displayName,
      email,
      role: "agent",
      title: state.title,
      scimExternalId: state.externalId,
      isActive: state.active,
      deactivatedAt: state.active ? null : now,
    })
    .returning();

  await provisionScimUserDefaults(token.tenantId, row.id);
  await scimAudit(token, "scim.user.created", "user", row.id, {
    email: row.email,
    name: row.name,
    active: row.isActive,
    externalId: row.scimExternalId,
  });
  return serializeScimUser(row, baseUrl);
}

async function findScimUserRow(
  token: ScimTokenRow,
  id: string,
): Promise<UserRow> {
  if (!isUuid(id)) throw new ServiceError(404, "User not found", "notFound");
  const [row] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, id), eq(users.tenantId, token.tenantId)))
    .limit(1);
  if (!row) throw new ServiceError(404, "User not found", "notFound");
  return row;
}

function userStateFromRow(row: UserRow): ScimUserState {
  return {
    userName: row.email,
    displayName: row.name,
    title: row.title,
    externalId: row.scimExternalId,
    active: row.isActive,
  };
}

async function updateScimUserFromState(
  token: ScimTokenRow,
  existing: UserRow,
  next: ScimUserState,
  baseUrl: string,
  action: string,
) {
  const email = await assertUniqueUser(token.tenantId, next, existing.id);
  const actor = scimActor(token);

  let activeChanged = false;
  if (next.active !== existing.isActive) {
    if (next.active) await reactivateUser(actor, existing.id);
    else await deactivateUser(actor, existing.id);
    activeChanged = true;
  }

  const fieldsChanged =
    next.displayName !== existing.name ||
    email !== existing.email ||
    (next.title ?? null) !== (existing.title ?? null) ||
    (next.externalId ?? null) !== (existing.scimExternalId ?? null);

  if (fieldsChanged) {
    await db
      .update(users)
      .set({
        name: next.displayName,
        email,
        title: next.title,
        scimExternalId: next.externalId,
        updatedAt: new Date(),
      })
      .where(
        and(eq(users.id, existing.id), eq(users.tenantId, token.tenantId)),
      );
  }

  if (fieldsChanged || activeChanged) {
    await scimAudit(token, action, "user", existing.id, {
      fields: [
        ...(next.displayName !== existing.name ? ["displayName"] : []),
        ...(email !== existing.email ? ["userName"] : []),
        ...((next.title ?? null) !== (existing.title ?? null) ? ["title"] : []),
        ...((next.externalId ?? null) !== (existing.scimExternalId ?? null)
          ? ["externalId"]
          : []),
        ...(activeChanged ? ["active"] : []),
      ],
    });
  }

  const updated = await findScimUserRow(token, existing.id);
  return serializeScimUser(updated, baseUrl);
}

export async function patchScimUser(
  token: ScimTokenRow,
  id: string,
  body: unknown,
  baseUrl: string,
) {
  const existing = await findScimUserRow(token, id);
  let next: ScimUserState;
  try {
    const ops = parseScimPatchRequest(body);
    next = applyUserPatch(userStateFromRow(existing), ops).state;
  } catch (e) {
    patchError(e);
  }
  return updateScimUserFromState(
    token,
    existing,
    next,
    baseUrl,
    "scim.user.updated",
  );
}

export async function replaceScimUser(
  token: ScimTokenRow,
  id: string,
  body: unknown,
  baseUrl: string,
) {
  const existing = await findScimUserRow(token, id);
  let next: ScimUserState;
  try {
    next = parseScimUserInput(body);
  } catch (e) {
    patchError(e);
  }
  return updateScimUserFromState(
    token,
    existing,
    next,
    baseUrl,
    "scim.user.updated",
  );
}

export async function deleteScimUser(
  token: ScimTokenRow,
  id: string,
): Promise<void> {
  const existing = await findScimUserRow(token, id);
  if (!existing.isActive) return;
  await deactivateUser(scimActor(token), existing.id);
}

// ---------------------------------------------------------------------------
// Groups
// ---------------------------------------------------------------------------

const GROUP_FILTER_ATTRS = ["id", "displayname", "externalid"];

function groupFilterResolver(row: TeamRow) {
  return (attribute: string): unknown => {
    switch (attribute) {
      case "id":
        return row.id;
      case "displayname":
        return row.name;
      case "externalid":
        return row.scimExternalId;
      default:
        return null;
    }
  };
}

async function activeMembersByGroup(
  tenantId: string,
  groupIds?: string[],
): Promise<Map<string, ScimGroupMemberView[]>> {
  const where = groupIds
    ? and(
        eq(teams.tenantId, tenantId),
        eq(teamMembers.isActive, true),
        eq(users.isActive, true),
        inArray(teamMembers.teamId, groupIds),
      )
    : and(
        eq(teams.tenantId, tenantId),
        eq(teamMembers.isActive, true),
        eq(users.isActive, true),
      );
  const rows = await db
    .select({ teamId: teamMembers.teamId, userId: users.id, name: users.name })
    .from(teamMembers)
    .innerJoin(teams, eq(teams.id, teamMembers.teamId))
    .innerJoin(users, eq(users.id, teamMembers.userId))
    .where(where)
    .orderBy(asc(users.name));
  const map = new Map<string, ScimGroupMemberView[]>();
  for (const r of rows) {
    const list = map.get(r.teamId) ?? [];
    list.push({ value: r.userId, display: r.name });
    map.set(r.teamId, list);
  }
  return map;
}

async function membersForGroup(
  tenantId: string,
  groupId: string,
): Promise<ScimGroupMemberView[]> {
  const map = await activeMembersByGroup(tenantId, [groupId]);
  return map.get(groupId) ?? [];
}

export async function listScimGroups(
  token: ScimTokenRow,
  params: {
    filter?: string | null;
    pagination: ScimPagination;
    sortBy?: string | null;
    sortOrder?: "ascending" | "descending";
    baseUrl: string;
  },
) {
  let predicate: ((resolve: (attribute: string) => unknown) => boolean) | null;
  try {
    predicate = compileScimFilter(params.filter, GROUP_FILTER_ATTRS);
  } catch (e) {
    filterError(e);
  }

  const rows = await db
    .select()
    .from(teams)
    .where(and(eq(teams.tenantId, token.tenantId), eq(teams.isActive, true)))
    .orderBy(asc(teams.createdAt), asc(teams.id));

  const filtered = predicate
    ? rows.filter((row) => predicate!(groupFilterResolver(row)))
    : rows;
  const sortBy = params.sortBy ?? "displayName";
  const direction = params.sortOrder === "descending" ? -1 : 1;
  const valueOf = (row: TeamRow): string => {
    if (sortBy === "id") return row.id;
    if (sortBy === "externalId")
      return (row.scimExternalId ?? "").toLowerCase();
    return row.name.toLowerCase();
  };
  const sorted = [...filtered].sort(
    (a, b) => valueOf(a).localeCompare(valueOf(b)) * direction,
  );

  const start = params.pagination.startIndex - 1;
  const page = sorted.slice(start, start + params.pagination.count);
  const memberMap = await activeMembersByGroup(
    token.tenantId,
    page.map((r) => r.id),
  );
  return scimListResponse(
    page.map((row) =>
      serializeScimGroup(row, memberMap.get(row.id) ?? [], params.baseUrl),
    ),
    sorted.length,
    params.pagination.startIndex,
  );
}

async function findScimGroupRow(
  token: ScimTokenRow,
  id: string,
  includeInactive = false,
): Promise<TeamRow> {
  if (!isUuid(id)) throw new ServiceError(404, "Group not found", "notFound");
  const conditions = [eq(teams.id, id), eq(teams.tenantId, token.tenantId)];
  if (!includeInactive) conditions.push(eq(teams.isActive, true));
  const [row] = await db
    .select()
    .from(teams)
    .where(and(...conditions))
    .limit(1);
  if (!row) throw new ServiceError(404, "Group not found", "notFound");
  return row;
}

export async function getScimGroup(
  token: ScimTokenRow,
  id: string,
  baseUrl: string,
) {
  const row = await findScimGroupRow(token, id);
  const members = await membersForGroup(token.tenantId, row.id);
  return serializeScimGroup(row, members, baseUrl);
}

async function assertUniqueGroup(
  tenantId: string,
  state: ScimGroupState,
  excludeGroupId?: string,
) {
  if (!state.displayName || state.displayName.length > 200) {
    throw new ServiceError(
      400,
      "displayName must be 1-200 characters",
      "invalidValue",
    );
  }
  const dupName = await db
    .select({ id: teams.id })
    .from(teams)
    .where(
      and(
        eq(teams.tenantId, tenantId),
        eq(teams.isActive, true),
        sql`lower(${teams.name}) = ${state.displayName.toLowerCase()}`,
        excludeGroupId ? ne(teams.id, excludeGroupId) : sql`true`,
      ),
    )
    .limit(1);
  if (dupName.length) {
    throw new ServiceError(
      409,
      `A group with displayName '${state.displayName}' already exists`,
      "uniqueness",
    );
  }
  if (state.externalId) {
    const dupExternal = await db
      .select({ id: teams.id })
      .from(teams)
      .where(
        and(
          eq(teams.tenantId, tenantId),
          eq(teams.scimExternalId, state.externalId),
          excludeGroupId ? ne(teams.id, excludeGroupId) : sql`true`,
        ),
      )
      .limit(1);
    if (dupExternal.length) {
      throw new ServiceError(
        409,
        `A group with externalId '${state.externalId}' already exists`,
        "uniqueness",
      );
    }
  }
}

export async function createScimGroup(
  token: ScimTokenRow,
  body: unknown,
  baseUrl: string,
) {
  let state: ScimGroupState;
  try {
    state = parseScimGroupInput(body);
  } catch (e) {
    patchError(e);
  }
  await assertUniqueGroup(token.tenantId, state);

  const dept = await getDefaultDepartment(token.tenantId);
  if (!dept)
    throw new ServiceError(
      400,
      "No active department is available for SCIM groups",
      "invalidValue",
    );

  const actor = scimActor(token);
  let group: TeamRow;
  try {
    group = await createGroup(actor, {
      name: state.displayName,
      departmentId: dept.id,
      memberIds: state.memberIds,
    });
  } catch (e) {
    if (e instanceof ServiceError && e.status === 409) {
      throw new ServiceError(409, e.message, "uniqueness");
    }
    throw e;
  }

  if (state.externalId !== group.scimExternalId) {
    const [updated] = await db
      .update(teams)
      .set({ scimExternalId: state.externalId, updatedAt: new Date() })
      .where(and(eq(teams.id, group.id), eq(teams.tenantId, token.tenantId)))
      .returning();
    group = updated;
  }

  await scimAudit(token, "scim.group.created", "group", group.id, {
    name: group.name,
    externalId: group.scimExternalId,
    memberIds: state.memberIds,
  });
  const members = await membersForGroup(token.tenantId, group.id);
  return serializeScimGroup(group, members, baseUrl);
}

async function applyGroupState(
  token: ScimTokenRow,
  existing: TeamRow,
  next: ScimGroupState,
  baseUrl: string,
): Promise<ReturnType<typeof serializeScimGroup>> {
  await assertUniqueGroup(token.tenantId, next, existing.id);
  const actor = scimActor(token);
  const currentMembers = (
    await membersForGroup(token.tenantId, existing.id)
  ).map((m) => m.value);

  if (next.displayName !== existing.name) {
    await updateGroup(actor, existing.id, { name: next.displayName });
  }

  const externalChanged =
    (next.externalId ?? null) !== (existing.scimExternalId ?? null);
  if (externalChanged) {
    await db
      .update(teams)
      .set({ scimExternalId: next.externalId, updatedAt: new Date() })
      .where(
        and(eq(teams.id, existing.id), eq(teams.tenantId, token.tenantId)),
      );
  }

  const nextMembers = [...new Set(next.memberIds)];
  const membersChanged =
    nextMembers.length !== currentMembers.length ||
    nextMembers.some((id) => !currentMembers.includes(id));
  if (membersChanged) {
    await setGroupMembers(actor, existing.id, nextMembers);
  }

  if (externalChanged || next.displayName !== existing.name) {
    await scimAudit(token, "scim.group.updated", "group", existing.id, {
      fields: [
        ...(next.displayName !== existing.name ? ["displayName"] : []),
        ...(externalChanged ? ["externalId"] : []),
        ...(membersChanged ? ["members"] : []),
      ],
    });
  }

  const updated = await findScimGroupRow(token, existing.id);
  const members = await membersForGroup(token.tenantId, updated.id);
  return serializeScimGroup(updated, members, baseUrl);
}

export async function patchScimGroup(
  token: ScimTokenRow,
  id: string,
  body: unknown,
  baseUrl: string,
) {
  const existing = await findScimGroupRow(token, id);
  let next: ScimGroupState;
  try {
    const ops = parseScimPatchRequest(body);
    const currentMembers = (
      await membersForGroup(token.tenantId, existing.id)
    ).map((m) => m.value);
    next = applyGroupPatch(
      {
        displayName: existing.name,
        externalId: existing.scimExternalId,
        memberIds: currentMembers,
      },
      ops,
    ).state;
  } catch (e) {
    patchError(e);
  }
  return applyGroupState(token, existing, next, baseUrl);
}

export async function replaceScimGroup(
  token: ScimTokenRow,
  id: string,
  body: unknown,
  baseUrl: string,
) {
  const existing = await findScimGroupRow(token, id);
  let next: ScimGroupState;
  try {
    next = parseScimGroupInput(body);
  } catch (e) {
    patchError(e);
  }
  return applyGroupState(token, existing, next, baseUrl);
}

/** SCIM DELETE Group: soft-deactivate (never hard-delete; ticket history stays intact). */
export async function deleteScimGroup(
  token: ScimTokenRow,
  id: string,
): Promise<void> {
  const existing = await findScimGroupRow(token, id, true);
  if (!existing.isActive) return;
  await updateGroup(scimActor(token), existing.id, { isActive: false });
}
