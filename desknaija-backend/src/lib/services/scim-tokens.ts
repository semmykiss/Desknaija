/**
 * SCIM provisioning token management.
 *
 * Tokens belong to one tenant. Only `scim.view` / `scim.manage` holders with
 * tenant scope may manage them; the full token is returned exactly once on
 * creation and only a SHA-256 hash is stored. Revocation is soft (`status =
 * revoked`, `revokedAt` set) so audit history stays attributable.
 */
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { scimTokens, tenants } from "@/lib/db/schema";
import { writeAudit } from "@/lib/audit";
import { hasPermission, hasTenantScope, type Actor } from "@/lib/authz/policy";
import { isFeatureEnabled } from "@/lib/features";
import { generateScimToken } from "@/lib/scim/token";
import { ServiceError } from "./errors";

type ScimTokenRow = typeof scimTokens.$inferSelect;

export type ScimTokenView = {
  id: string;
  name: string;
  description: string | null;
  prefix: string;
  status: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

const ISO_DATE = z.string().datetime({ offset: true });

export function serializeScimToken(row: ScimTokenRow): ScimTokenView {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? null,
    prefix: row.prefix,
    status: row.status,
    expiresAt: row.expiresAt ? new Date(row.expiresAt).toISOString() : null,
    lastUsedAt: row.lastUsedAt ? new Date(row.lastUsedAt).toISOString() : null,
    revokedAt: row.revokedAt ? new Date(row.revokedAt).toISOString() : null,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

function isUuidLike(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value,
  );
}

function requireScimTokenPermission(
  actor: Actor,
  permission: "scim.view" | "scim.manage",
) {
  if (!hasPermission(actor, permission)) {
    throw new ServiceError(403, `Missing permission: ${permission}`);
  }
  if (!hasTenantScope(actor, permission)) {
    throw new ServiceError(
      403,
      `SCIM configuration requires tenant scope (${permission})`,
    );
  }
}

export async function requireScimEnabled(tenantId: string): Promise<void> {
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) throw new ServiceError(404, "Workspace not found");
  if (!isFeatureEnabled("scim", tenant.settings)) {
    throw new ServiceError(
      403,
      "SCIM provisioning is not enabled for this workspace",
    );
  }
}

async function findScimToken(actor: Actor, id: string): Promise<ScimTokenRow> {
  if (!isUuidLike(id)) throw new ServiceError(404, "SCIM token not found");
  const [row] = await db
    .select()
    .from(scimTokens)
    .where(and(eq(scimTokens.id, id), eq(scimTokens.tenantId, actor.tenantId)))
    .limit(1);
  if (!row) throw new ServiceError(404, "SCIM token not found");
  return row;
}

function parseExpiry(value: string, now: Date): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime()))
    throw new ServiceError(400, "expiresAt must be an ISO 8601 timestamp");
  if (date.getTime() <= now.getTime())
    throw new ServiceError(400, "expiresAt must be in the future");
  return date;
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

export async function listScimTokens(actor: Actor): Promise<ScimTokenView[]> {
  requireScimTokenPermission(actor, "scim.view");
  const rows = await db
    .select()
    .from(scimTokens)
    .where(eq(scimTokens.tenantId, actor.tenantId))
    .orderBy(desc(scimTokens.createdAt));
  return rows.map(serializeScimToken);
}

export async function getScimToken(
  actor: Actor,
  id: string,
): Promise<ScimTokenView> {
  requireScimTokenPermission(actor, "scim.view");
  return serializeScimToken(await findScimToken(actor, id));
}

const createSchema = z.object({
  name: z.string().trim().min(2).max(150),
  description: z.string().trim().max(500).nullable().optional(),
  expiresAt: ISO_DATE.nullable().optional(),
});

export async function createScimToken(
  actor: Actor,
  body: unknown,
): Promise<{ row: ScimTokenView; token: string }> {
  requireScimTokenPermission(actor, "scim.manage");
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    throw new ServiceError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid SCIM token",
    );
  }
  const input = parsed.data;
  const now = new Date();
  const expiresAt = input.expiresAt ? parseExpiry(input.expiresAt, now) : null;

  await requireScimEnabled(actor.tenantId);

  const generated = generateScimToken();
  const [row] = await db
    .insert(scimTokens)
    .values({
      tenantId: actor.tenantId,
      name: input.name,
      description: input.description?.trim() || null,
      tokenId: generated.tokenId,
      prefix: generated.prefix,
      secretHash: generated.secretHash,
      status: "active",
      expiresAt,
      createdBy: actor.userId,
    })
    .returning();

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "scim_token.created",
    entityType: "scim_token",
    entityId: row.id,
    details: {
      name: row.name,
      prefix: row.prefix,
      expiresAt: expiresAt?.toISOString() ?? null,
    },
  });
  return { row: serializeScimToken(row), token: generated.token };
}

const updateSchema = z.object({
  name: z.string().trim().min(2).max(150).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  expiresAt: ISO_DATE.nullable().optional(),
});

export async function updateScimToken(
  actor: Actor,
  id: string,
  body: unknown,
): Promise<ScimTokenView> {
  requireScimTokenPermission(actor, "scim.manage");
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    throw new ServiceError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid SCIM token",
    );
  }
  const input = parsed.data;
  const existing = await findScimToken(actor, id);
  if (existing.status === "revoked") {
    throw new ServiceError(409, "Revoked SCIM tokens cannot be modified");
  }
  await requireScimEnabled(actor.tenantId);

  const now = new Date();
  const patch: Partial<typeof scimTokens.$inferInsert> = {};
  const changed: string[] = [];

  if (input.name !== undefined && input.name !== existing.name) {
    patch.name = input.name;
    changed.push("name");
  }
  if (input.description !== undefined) {
    const next = input.description?.trim() || null;
    if (next !== (existing.description ?? null)) {
      patch.description = next;
      changed.push("description");
    }
  }
  if (input.expiresAt !== undefined) {
    const next = input.expiresAt ? parseExpiry(input.expiresAt, now) : null;
    const current = existing.expiresAt
      ? new Date(existing.expiresAt).getTime()
      : null;
    if ((next?.getTime() ?? null) !== current) {
      patch.expiresAt = next;
      changed.push("expiresAt");
    }
  }

  if (!changed.length) return serializeScimToken(existing);

  patch.updatedAt = now;
  const [row] = await db
    .update(scimTokens)
    .set(patch)
    .where(and(eq(scimTokens.id, id), eq(scimTokens.tenantId, actor.tenantId)))
    .returning();

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "scim_token.updated",
    entityType: "scim_token",
    entityId: id,
    details: { fields: changed },
  });
  return serializeScimToken(row);
}

/** Soft revoke - the row and its audit trail remain; the token stops working immediately. */
export async function revokeScimToken(
  actor: Actor,
  id: string,
): Promise<ScimTokenView> {
  requireScimTokenPermission(actor, "scim.manage");
  const existing = await findScimToken(actor, id);
  if (existing.status === "revoked") return serializeScimToken(existing);

  const now = new Date();
  const [row] = await db
    .update(scimTokens)
    .set({ status: "revoked", revokedAt: now, updatedAt: now })
    .where(and(eq(scimTokens.id, id), eq(scimTokens.tenantId, actor.tenantId)))
    .returning();

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "scim_token.revoked",
    entityType: "scim_token",
    entityId: id,
    details: { name: existing.name, prefix: existing.prefix },
  });
  return serializeScimToken(row);
}
