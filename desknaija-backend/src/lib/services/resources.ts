import { db } from "@/lib/db";
import {
  slaPolicies,
  automationRules,
  cannedReplies,
  macros,
  tags,
  teams,
  kbArticles,
  savedViews,
  categories,
  departments,
  ticketTypes,
  customFields,
  ticketStatuses,
  queues,
  services,
  kbCategories,
  type CustomFieldType,
} from "@/lib/db/schema";
import { and, eq, ne } from "drizzle-orm";
import { FIELD_TYPES } from "./ticket-fields";
import type { Actor } from "@/lib/authz/policy";
import {
  canManageScoped,
  canViewScoped,
  hasPermission,
  hasTenantScope,
} from "@/lib/authz/policy";
import type { PermissionCode } from "@/lib/authz/permissions";
import { writeAudit } from "@/lib/audit";
import { deleteGroup } from "./rbac";

/** @deprecated Legacy role arrays kept only for reference; authorization now uses permissions. */
export const STAFF = ["owner", "admin", "agent"];
export const ADMINS = ["owner", "admin"];

type ResourceDef = {
  table: any;
  label: string;
  viewPermission: PermissionCode;
  managePermission: PermissionCode;
  fields: string[];
  numbers?: string[];
  booleans?: string[];
  required?: string[];
  hasUpdatedAt?: boolean;
  /** Whether rows can be scoped to a department / group. */
  scoped?: boolean;
  groupScoped?: boolean;
  /** Only the creator may see/modify the row (saved views). */
  perUser?: boolean;
};

export const RESOURCES: Record<string, ResourceDef> = {
  "sla-policies": {
    table: slaPolicies,
    label: "SLA policy",
    viewPermission: "sla.view",
    managePermission: "sla.manage",
    fields: [
      "name",
      "description",
      "firstResponseMinutes",
      "resolutionMinutes",
      "targets",
      "businessHoursOnly",
      "pauseOnPending",
      "isDefault",
      "departmentId",
      "groupId",
    ],
    numbers: ["firstResponseMinutes", "resolutionMinutes"],
    booleans: ["businessHoursOnly", "pauseOnPending", "isDefault"],
    required: ["name"],
    scoped: true,
    groupScoped: true,
  },
  "automation-rules": {
    table: automationRules,
    label: "Automation rule",
    viewPermission: "automation.view",
    managePermission: "automation.manage",
    fields: [
      "name",
      "description",
      "event",
      "conditions",
      "actions",
      "active",
      "position",
      "departmentId",
      "groupId",
    ],
    booleans: ["active"],
    numbers: ["position"],
    required: ["name", "actions"],
    hasUpdatedAt: true,
    scoped: true,
    groupScoped: true,
  },
  "canned-replies": {
    table: cannedReplies,
    label: "Canned reply",
    viewPermission: "canned.view",
    managePermission: "canned.manage",
    fields: [
      "title",
      "shortcut",
      "category",
      "body",
      "departmentId",
      "groupId",
    ],
    required: ["title", "body"],
    hasUpdatedAt: true,
    scoped: true,
    groupScoped: true,
  },
  macros: {
    table: macros,
    label: "Macro",
    viewPermission: "macro.view",
    managePermission: "macro.manage",
    fields: [
      "name",
      "description",
      "body",
      "actions",
      "departmentId",
      "groupId",
    ],
    required: ["name"],
    hasUpdatedAt: true,
    scoped: true,
    groupScoped: true,
  },
  tags: {
    table: tags,
    label: "Tag",
    viewPermission: "tag.manage",
    managePermission: "tag.manage",
    fields: ["name", "color", "departmentId"],
    required: ["name"],
    scoped: true,
    groupScoped: false,
  },
  teams: {
    table: teams,
    label: "Group",
    viewPermission: "group.view",
    managePermission: "group.manage",
    fields: ["name", "description"],
    required: ["name"],
  },
  "kb-articles": {
    table: kbArticles,
    label: "Knowledge base article",
    viewPermission: "kb.view",
    managePermission: "kb.manage",
    fields: ["title", "slug", "body", "category", "categoryId", "published"],
    booleans: ["published"],
    required: ["title", "body"],
    hasUpdatedAt: true,
  },
  services: {
    table: services,
    label: "Service",
    viewPermission: "kb.view",
    managePermission: "kb.manage",
    fields: ["name", "description", "isActive", "departmentId", "position"],
    booleans: ["isActive"],
    numbers: ["position"],
    required: ["name"],
    hasUpdatedAt: true,
    scoped: true,
    groupScoped: false,
  },
  "kb-categories": {
    table: kbCategories,
    label: "KB category",
    viewPermission: "kb.view",
    managePermission: "kb.manage",
    fields: ["name", "position"],
    numbers: ["position"],
    required: ["name"],
    hasUpdatedAt: true,
    scoped: false,
  },
  "saved-views": {
    table: savedViews,
    label: "Saved view",
    viewPermission: "ticket.view",
    managePermission: "ticket.view",
    fields: ["name", "filters"],
    required: ["name"],
    perUser: true,
  },
  categories: {
    table: categories,
    label: "Category",
    viewPermission: "ticket.view",
    managePermission: "category.manage",
    fields: ["name", "description", "departmentId", "groupId"],
    required: ["name"],
    hasUpdatedAt: true,
    scoped: true,
    groupScoped: true,
  },
  "ticket-types": {
    table: ticketTypes,
    label: "Ticket type",
    viewPermission: "ticket.view",
    managePermission: "category.manage",
    fields: [
      "name",
      "description",
      "color",
      "isActive",
      "departmentId",
      "position",
    ],
    booleans: ["isActive"],
    numbers: ["position"],
    required: ["name"],
    hasUpdatedAt: true,
    scoped: true,
    groupScoped: false,
  },
  "custom-fields": {
    table: customFields,
    label: "Custom field",
    viewPermission: "ticket.view",
    managePermission: "category.manage",
    fields: [
      "name",
      "fieldType",
      "options",
      "helpText",
      "isRequired",
      "isActive",
      "departmentId",
      "position",
    ],
    booleans: ["isRequired", "isActive"],
    numbers: ["position"],
    required: ["name", "fieldType"],
    hasUpdatedAt: true,
    scoped: true,
    groupScoped: false,
  },
  queues: {
    table: queues,
    label: "Queue",
    viewPermission: "ticket.view",
    managePermission: "ticket.view",
    fields: [
      "name",
      "description",
      "filters",
      "isActive",
      "departmentId",
      "groupId",
      "position",
    ],
    booleans: ["isActive"],
    numbers: ["position"],
    required: ["name"],
    hasUpdatedAt: true,
    scoped: true,
    groupScoped: true,
  },
};

export type ResourceName = keyof typeof RESOURCES;

function pickFields(
  def: ResourceDef,
  body: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of def.fields) {
    if (!(f in body)) continue;
    let v = body[f];
    if (def.numbers?.includes(f)) {
      const n = Number(v);
      if (!Number.isFinite(n)) continue;
      v = Math.max(0, Math.trunc(n));
    }
    if (def.booleans?.includes(f)) v = Boolean(v);
    if (
      ["departmentId", "groupId", "categoryId", "serviceId"].includes(f) &&
      (v === "" || v === undefined)
    )
      v = null;
    out[f] = v;
  }
  return out;
}

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "")
      .slice(0, 80) || "article"
  );
}

/** Build a tenant-unique slug, appending -2, -3, … on collision. */
async function uniqueSlug(
  table: any,
  tenantId: string,
  base: string,
  requested?: string,
): Promise<string> {
  const root = (requested ? slugify(requested) : base) || "field";
  let candidate = root;
  let n = 2;
  for (;;) {
    const [existing] = await db
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.tenantId, tenantId), eq(table.slug, candidate)))
      .limit(1);
    if (!existing) return candidate;
    candidate = `${root}-${n++}`;
  }
}

/** Validate and normalize a department/group scope for a scoped resource. */
async function resolveScope(
  actor: Actor,
  def: ResourceDef,
  data: Record<string, unknown>,
): Promise<
  | { ok: true; departmentId: string | null; groupId: string | null }
  | { ok: false; error: string; status: number }
> {
  if (!def.scoped) {
    delete data.departmentId;
    delete data.groupId;
    return { ok: true, departmentId: null, groupId: null };
  }
  const departmentId =
    typeof data.departmentId === "string" && data.departmentId
      ? data.departmentId
      : null;
  const groupId =
    def.groupScoped && typeof data.groupId === "string" && data.groupId
      ? data.groupId
      : null;
  if (groupId && !departmentId)
    return {
      ok: false,
      error: "Choose the group's department as well",
      status: 400,
    };

  let groupDeptId: string | null = null;
  if (groupId) {
    const [group] = await db
      .select({
        id: teams.id,
        departmentId: teams.departmentId,
        isActive: teams.isActive,
      })
      .from(teams)
      .where(and(eq(teams.id, groupId), eq(teams.tenantId, actor.tenantId)))
      .limit(1);
    if (!group || !group.isActive)
      return { ok: false, error: "Group not found", status: 400 };
    groupDeptId = group.departmentId;
    if (groupDeptId !== departmentId)
      return {
        ok: false,
        error: "Group does not belong to that department",
        status: 400,
      };
  }
  if (departmentId) {
    const [dept] = await db
      .select({ id: departments.id, isActive: departments.isActive })
      .from(departments)
      .where(
        and(
          eq(departments.id, departmentId),
          eq(departments.tenantId, actor.tenantId),
        ),
      )
      .limit(1);
    if (!dept || !dept.isActive)
      return { ok: false, error: "Department not found", status: 400 };
  }
  data.departmentId = departmentId;
  if (def.groupScoped) data.groupId = groupId;
  return { ok: true, departmentId, groupId };
}

/**
 * Resolve the visibility filter for list screens. Returns the rows the actor
 * may see. For per-user resources only the actor's own rows are returned.
 */
export async function listResources(resource: string, actor: Actor) {
  const def = RESOURCES[resource];
  if (!def) return [];
  if (!hasPermission(actor, def.viewPermission)) return [];
  const rows = await db
    .select()
    .from(def.table)
    .where(eq(def.table.tenantId, actor.tenantId));
  if (def.perUser) return rows.filter((r: any) => r.userId === actor.userId);
  if (!def.scoped) return rows;
  return rows.filter((r: any) =>
    canViewScoped(actor, def.viewPermission, {
      departmentId: r.departmentId ?? null,
      groupId: def.groupScoped ? (r.groupId ?? null) : null,
    }),
  );
}

export async function createResource(
  resource: string,
  body: Record<string, unknown>,
  actor: Actor,
): Promise<
  { ok: true; row: any } | { ok: false; error: string; status: number }
> {
  const def = RESOURCES[resource];
  if (!def) return { ok: false, error: "Unknown resource", status: 404 };
  // Groups are managed through the organisation service (department scope, audit, no hard deletes).
  if (resource === "teams")
    return {
      ok: false,
      error: "Groups must be managed via the organisation service",
      status: 400,
    };
  if (!hasPermission(actor, def.managePermission)) {
    return {
      ok: false,
      error: `Missing permission: ${def.managePermission}`,
      status: 403,
    };
  }

  const data = pickFields(def, body);
  for (const req of def.required ?? []) {
    if (data[req] === undefined || data[req] === null || data[req] === "") {
      return { ok: false, error: `“${req}” is required`, status: 400 };
    }
  }

  const scope = await resolveScope(actor, def, data);
  if (!scope.ok) return scope;
  if (def.scoped) {
    if (
      !canManageScoped(actor, def.managePermission, {
        departmentId: scope.departmentId,
        groupId: scope.groupId,
      })
    ) {
      return {
        ok: false,
        error: "You cannot create this resource at that scope",
        status: 403,
      };
    }
  }

  data.tenantId = actor.tenantId;

  try {
    if (resource === "sla-policies") {
      if (data.isDefault) {
        // Tenant-wide default only; scoped defaults are expressed by department/group match.
        await db
          .update(slaPolicies)
          .set({ isDefault: false })
          .where(eq(slaPolicies.tenantId, actor.tenantId));
      }
      data.firstResponseMinutes ??= 60;
      data.resolutionMinutes ??= 1440;
      data.targets ??= {};
    }
    if (resource === "automation-rules") {
      data.createdBy = actor.userId;
      data.event ??= "ticket.created";
      data.active ??= true;
    }
    if (resource === "canned-replies") data.createdBy = actor.userId;
    if (resource === "queues") {
      data.createdBy = actor.userId;
      data.filters ??= {};
    }
    if (resource === "macros") {
      data.createdBy = actor.userId;
      data.actions ??= [];
      data.body ??= "";
    }
    if (resource === "tags") data.color ??= "#4C1D95";
    if (resource === "kb-articles") {
      data.authorId = actor.userId;
      if (!data.slug)
        data.slug = `${slugify(String(data.title))}-${Math.random().toString(36).slice(2, 6)}`;
    }
    if (resource === "saved-views") {
      data.userId = actor.userId;
      // Saved views are personal; never carry a scope.
      data.departmentId = null;
      data.groupId = null;
    }
    if (resource === "ticket-types" || resource === "custom-fields") {
      if (resource === "custom-fields") {
        const ft = String(data.fieldType ?? "");
        if (!FIELD_TYPES.includes(ft as CustomFieldType)) {
          return {
            ok: false,
            error: `Unknown field type “${ft}”`,
            status: 400,
          };
        }
        data.options ??= [];
        if (!Array.isArray(data.options))
          return { ok: false, error: "Options must be a list", status: 400 };
      }
      data.color ??= "#4C1D95";
      data.slug = await uniqueSlug(
        def.table,
        actor.tenantId,
        slugify(String(data.name)),
        data.slug ? String(data.slug) : undefined,
      );
    }
    if (resource === "services" || resource === "kb-categories") {
      data.slug = await uniqueSlug(
        def.table,
        actor.tenantId,
        slugify(String(data.name)),
        data.slug ? String(data.slug) : undefined,
      );
    }

    const [row] = await db.insert(def.table).values(data).returning();

    await writeAudit({
      tenantId: actor.tenantId,
      actorId: actor.userId,
      actorName: actor.name,
      action: `${resource}.created`,
      entityType: resource,
      entityId: row.id,
      details: {
        name: row.name ?? row.title ?? null,
        departmentId: row.departmentId ?? null,
        groupId: row.groupId ?? null,
      },
    });

    return { ok: true, row };
  } catch (e) {
    console.error(`Create ${resource} failed`, e);
    return {
      ok: false,
      error: "Could not save. Check your input.",
      status: 400,
    };
  }
}

export async function updateResource(
  resource: string,
  id: string,
  body: Record<string, unknown>,
  actor: Actor,
): Promise<
  { ok: true; row: any } | { ok: false; error: string; status: number }
> {
  const def = RESOURCES[resource];
  if (!def) return { ok: false, error: "Unknown resource", status: 404 };
  // Groups are managed through the organisation service (department scope, audit, no hard deletes).
  if (resource === "teams")
    return {
      ok: false,
      error: "Groups must be managed via the organisation service",
      status: 400,
    };
  if (!hasPermission(actor, def.managePermission)) {
    return {
      ok: false,
      error: `Missing permission: ${def.managePermission}`,
      status: 403,
    };
  }

  const [existing] = await db
    .select()
    .from(def.table)
    .where(and(eq(def.table.id, id), eq(def.table.tenantId, actor.tenantId)))
    .limit(1);
  if (!existing) return { ok: false, error: "Not found", status: 404 };
  if (def.perUser && existing.userId !== actor.userId)
    return { ok: false, error: "Not found", status: 404 };
  if (
    def.scoped &&
    !canManageScoped(actor, def.managePermission, {
      departmentId: existing.departmentId ?? null,
      groupId: def.groupScoped ? (existing.groupId ?? null) : null,
    })
  ) {
    return {
      ok: false,
      error: "You cannot modify this resource outside your scope",
      status: 403,
    };
  }

  const data = pickFields(def, body);
  if (def.hasUpdatedAt) data.updatedAt = new Date();

  if (def.scoped) {
    const touchingScope = "departmentId" in data || "groupId" in data;
    if (touchingScope) {
      if (!("departmentId" in data))
        data.departmentId = existing.departmentId ?? null;
      if (def.groupScoped && !("groupId" in data))
        data.groupId = existing.groupId ?? null;
      const scope = await resolveScope(actor, def, data);
      if (!scope.ok) return scope;
      if (
        !canManageScoped(actor, def.managePermission, {
          departmentId: scope.departmentId,
          groupId: scope.groupId,
        })
      ) {
        return {
          ok: false,
          error: "You cannot move this resource to that scope",
          status: 403,
        };
      }
    } else if (resource !== "saved-views") {
      delete data.departmentId;
      delete data.groupId;
    }
  }
  if (resource === "saved-views") {
    delete data.departmentId;
    delete data.groupId;
  }

  try {
    if (resource === "sla-policies" && data.isDefault) {
      await db
        .update(slaPolicies)
        .set({ isDefault: false })
        .where(
          and(eq(slaPolicies.tenantId, actor.tenantId), ne(slaPolicies.id, id)),
        );
    }
    if (
      resource === "kb-articles" &&
      data.slug &&
      data.slug !== existing.slug
    ) {
      data.slug = `${slugify(String(data.slug))}-${Math.random().toString(36).slice(2, 6)}`;
    }

    const [row] = await db
      .update(def.table)
      .set(data)
      .where(eq(def.table.id, id))
      .returning();

    await writeAudit({
      tenantId: actor.tenantId,
      actorId: actor.userId,
      actorName: actor.name,
      action: `${resource}.updated`,
      entityType: resource,
      entityId: id,
      details: {
        name: row.name ?? row.title ?? null,
        departmentId: row.departmentId ?? null,
        groupId: row.groupId ?? null,
      },
    });
    return { ok: true, row };
  } catch (e) {
    console.error(`Update ${resource} failed`, e);
    return {
      ok: false,
      error: "Could not update. Check your input.",
      status: 400,
    };
  }
}

export async function deleteResource(
  resource: string,
  id: string,
  actor: Actor,
): Promise<{ ok: boolean; status: number; error?: string }> {
  const def = RESOURCES[resource];
  if (!def) return { ok: false, status: 404, error: "Unknown resource" };
  if (!hasPermission(actor, def.managePermission)) {
    return {
      ok: false,
      status: 403,
      error: `Missing permission: ${def.managePermission}`,
    };
  }

  const [existing] = await db
    .select()
    .from(def.table)
    .where(and(eq(def.table.id, id), eq(def.table.tenantId, actor.tenantId)))
    .limit(1);
  if (!existing) return { ok: false, status: 404, error: "Not found" };
  if (def.perUser && existing.userId !== actor.userId)
    return { ok: false, status: 404, error: "Not found" };
  if (
    def.scoped &&
    !canManageScoped(actor, def.managePermission, {
      departmentId: existing.departmentId ?? null,
      groupId: def.groupScoped ? (existing.groupId ?? null) : null,
    })
  ) {
    return {
      ok: false,
      status: 403,
      error: "You cannot delete this resource outside your scope",
    };
  }

  // Groups with any ticket history are never hard-deleted - deactivate instead.
  if (resource === "teams") {
    try {
      await deleteGroup(actor, id);
      return { ok: true, status: 200 };
    } catch (e: any) {
      return {
        ok: false,
        status: e.status ?? 400,
        error: e.message ?? "Could not delete group",
      };
    }
  }

  await db.delete(def.table).where(eq(def.table.id, id));
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: `${resource}.deleted`,
    entityType: resource,
    entityId: id,
    details: { name: existing.name ?? existing.title ?? null },
  });
  return { ok: true, status: 200 };
}
