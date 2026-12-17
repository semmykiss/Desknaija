import { db } from "@/lib/db";
import {
  slaPolicies,
  automationRules,
  cannedReplies,
  macros,
  tags,
  teams,
  teamMembers,
  kbArticles,
  savedViews,
  users,
} from "@/lib/db/schema";
import { and, eq, inArray, ne } from "drizzle-orm";

export const STAFF = ["owner", "admin", "agent"];
export const ADMINS = ["owner", "admin"];

type ResourceDef = {
  table: any;
  roles: string[];
  fields: string[];
  numbers?: string[];
  booleans?: string[];
  required?: string[];
  hasUpdatedAt?: boolean;
};

export const RESOURCES: Record<string, ResourceDef> = {
  "sla-policies": {
    table: slaPolicies,
    roles: ADMINS,
    fields: ["name", "description", "firstResponseMinutes", "resolutionMinutes", "targets", "businessHoursOnly", "pauseOnPending", "isDefault"],
    numbers: ["firstResponseMinutes", "resolutionMinutes"],
    booleans: ["businessHoursOnly", "pauseOnPending", "isDefault"],
    required: ["name"],
  },
  "automation-rules": {
    table: automationRules,
    roles: ADMINS,
    fields: ["name", "description", "event", "conditions", "actions", "active", "position"],
    booleans: ["active"],
    numbers: ["position"],
    required: ["name", "actions"],
    hasUpdatedAt: true,
  },
  "canned-replies": {
    table: cannedReplies,
    roles: STAFF,
    fields: ["title", "shortcut", "category", "body"],
    required: ["title", "body"],
    hasUpdatedAt: true,
  },
  macros: {
    table: macros,
    roles: STAFF,
    fields: ["name", "description", "body", "actions"],
    required: ["name"],
    hasUpdatedAt: true,
  },
  tags: {
    table: tags,
    roles: STAFF,
    fields: ["name", "color"],
    required: ["name"],
  },
  teams: {
    table: teams,
    roles: ADMINS,
    fields: ["name", "description"],
    required: ["name"],
  },
  "kb-articles": {
    table: kbArticles,
    roles: STAFF,
    fields: ["title", "slug", "body", "category", "published"],
    booleans: ["published"],
    required: ["title", "body"],
    hasUpdatedAt: true,
  },
  "saved-views": {
    table: savedViews,
    roles: STAFF,
    fields: ["name", "filters"],
    required: ["name"],
  },
};

function pickFields(def: ResourceDef, body: Record<string, unknown>): Record<string, unknown> {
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
    out[f] = v;
  }
  return out;
}

function slugify(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 80) || "article";
}

export async function createResource(
  resource: string,
  body: Record<string, unknown>,
  session: { userId: string; tenantId: string }
): Promise<{ ok: true; row: any } | { ok: false; error: string; status: number }> {
  const def = RESOURCES[resource];
  if (!def) return { ok: false, error: "Unknown resource", status: 404 };

  const data = pickFields(def, body);
  for (const req of def.required ?? []) {
    if (data[req] === undefined || data[req] === null || data[req] === "") {
      return { ok: false, error: `“${req}” is required`, status: 400 };
    }
  }

  data.tenantId = session.tenantId;

  try {
    if (resource === "sla-policies") {
      if (data.isDefault) await db.update(slaPolicies).set({ isDefault: false }).where(eq(slaPolicies.tenantId, session.tenantId));
      data.firstResponseMinutes ??= 60;
      data.resolutionMinutes ??= 1440;
      data.targets ??= {};
    }
    if (resource === "automation-rules") {
      data.createdBy = session.userId;
      data.event ??= "ticket.created";
      data.active ??= true;
    }
    if (resource === "canned-replies") data.createdBy = session.userId;
    if (resource === "macros") {
      data.createdBy = session.userId;
      data.actions ??= [];
      data.body ??= "";
    }
    if (resource === "tags") data.color ??= "#6366f1";
    if (resource === "kb-articles") {
      data.authorId = session.userId;
      if (!data.slug) data.slug = `${slugify(String(data.title))}-${Math.random().toString(36).slice(2, 6)}`;
    }
    if (resource === "saved-views") data.userId = session.userId;

    const [row] = await db.insert(def.table).values(data).returning();

    if (resource === "teams") {
      const memberIds = Array.isArray(body.memberIds) ? (body.memberIds as string[]) : [];
      if (memberIds.length) await setTeamMembers(row.id, session.tenantId, memberIds);
    }

    return { ok: true, row };
  } catch (e) {
    console.error(`Create ${resource} failed`, e);
    return { ok: false, error: "Could not save. Check that the name is unique.", status: 400 };
  }
}

export async function updateResource(
  resource: string,
  id: string,
  body: Record<string, unknown>,
  session: { userId: string; tenantId: string }
): Promise<{ ok: true; row: any } | { ok: false; error: string; status: number }> {
  const def = RESOURCES[resource];
  if (!def) return { ok: false, error: "Unknown resource", status: 404 };

  const [existing] = await db
    .select()
    .from(def.table)
    .where(and(eq(def.table.id, id), eq(def.table.tenantId, session.tenantId)))
    .limit(1);
  if (!existing) return { ok: false, error: "Not found", status: 404 };
  if (resource === "saved-views" && existing.userId !== session.userId) return { ok: false, error: "Not found", status: 404 };

  const data = pickFields(def, body);
  if (def.hasUpdatedAt) data.updatedAt = new Date();

  try {
    if (resource === "sla-policies" && data.isDefault) {
      await db.update(slaPolicies).set({ isDefault: false }).where(and(eq(slaPolicies.tenantId, session.tenantId), ne(slaPolicies.id, id)));
    }
    if (resource === "kb-articles" && data.slug && data.slug !== existing.slug) {
      data.slug = `${slugify(String(data.slug))}-${Math.random().toString(36).slice(2, 6)}`;
    }

    const [row] = await db.update(def.table).set(data).where(eq(def.table.id, id)).returning();

    if (resource === "teams" && Array.isArray(body.memberIds)) {
      await setTeamMembers(id, session.tenantId, body.memberIds as string[]);
    }
    return { ok: true, row };
  } catch (e) {
    console.error(`Update ${resource} failed`, e);
    return { ok: false, error: "Could not update. Check your input.", status: 400 };
  }
}

export async function deleteResource(
  resource: string,
  id: string,
  session: { userId: string; tenantId: string }
): Promise<{ ok: boolean; status: number; error?: string }> {
  const def = RESOURCES[resource];
  if (!def) return { ok: false, status: 404, error: "Unknown resource" };

  const [existing] = await db
    .select()
    .from(def.table)
    .where(and(eq(def.table.id, id), eq(def.table.tenantId, session.tenantId)))
    .limit(1);
  if (!existing) return { ok: false, status: 404, error: "Not found" };
  if (resource === "saved-views" && existing.userId !== session.userId) return { ok: false, status: 404, error: "Not found" };

  await db.delete(def.table).where(eq(def.table.id, id));
  return { ok: true, status: 200 };
}

async function setTeamMembers(teamId: string, tenantId: string, memberIds: string[]) {
  await db.delete(teamMembers).where(eq(teamMembers.teamId, teamId));
  const unique = [...new Set(memberIds)];
  if (!unique.length) return;
  const valid = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), inArray(users.id, unique)));
  if (!valid.length) return;
  await db.insert(teamMembers).values(valid.map((u) => ({ teamId, userId: u.id })));
}
