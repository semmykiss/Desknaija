/**
 * REST API key management.
 *
 * Keys belong to one tenant. Only `apikey.view` / `apikey.manage` holders with
 * tenant scope may manage them; the full key is returned exactly once on
 * creation and only a SHA-256 hash is stored. Revocation is soft (`status =
 * revoked`, `revokedAt` set) so keys are never hard-deleted and audit history
 * stays attributable. Every mutation is audited.
 */
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { apiKeys, tenants } from "@/lib/db/schema";
import { writeAudit } from "@/lib/audit";
import { hasPermission, hasTenantScope, type Actor } from "@/lib/authz/policy";
import { isFeatureEnabled } from "@/lib/features";
import { generateApiKey } from "@/lib/api/keys";
import {
  API_SCOPE_CODES,
  normalizeApiScopes,
  type ApiScope,
} from "@/lib/api/scopes";
import { ServiceError } from "./errors";

type ApiKeyRow = typeof apiKeys.$inferSelect;

export type ApiKeyView = {
  id: string;
  name: string;
  description: string | null;
  prefix: string;
  scopes: string[];
  rateLimitPerMinute: number;
  status: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

const ISO_DATE = z.string().datetime({ offset: true });

export function serializeApiKey(row: ApiKeyRow): ApiKeyView {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? null,
    prefix: row.prefix,
    scopes: Array.isArray(row.scopes) ? (row.scopes as string[]) : [],
    rateLimitPerMinute: row.rateLimitPerMinute,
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

function requireApiKeyPermission(
  actor: Actor,
  permission: "apikey.view" | "apikey.manage",
) {
  if (!hasPermission(actor, permission)) {
    throw new ServiceError(403, `Missing permission: ${permission}`);
  }
  if (!hasTenantScope(actor, permission)) {
    throw new ServiceError(
      403,
      `API key configuration requires tenant scope (${permission})`,
    );
  }
}

export async function requireRestApiEnabled(tenantId: string): Promise<void> {
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) throw new ServiceError(404, "Workspace not found");
  if (!isFeatureEnabled("restApi", tenant.settings)) {
    throw new ServiceError(
      403,
      "The REST API is not enabled for this workspace",
    );
  }
}

async function findApiKey(actor: Actor, id: string): Promise<ApiKeyRow> {
  if (!isUuidLike(id)) throw new ServiceError(404, "API key not found");
  const [row] = await db
    .select()
    .from(apiKeys)
    .where(and(eq(apiKeys.id, id), eq(apiKeys.tenantId, actor.tenantId)))
    .limit(1);
  if (!row) throw new ServiceError(404, "API key not found");
  return row;
}

function invalidScopesError(): ServiceError {
  return new ServiceError(
    400,
    `scopes must be a non-empty list of: ${API_SCOPE_CODES.join(", ")}`,
  );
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

export async function listApiKeys(actor: Actor): Promise<ApiKeyView[]> {
  requireApiKeyPermission(actor, "apikey.view");
  const rows = await db
    .select()
    .from(apiKeys)
    .where(eq(apiKeys.tenantId, actor.tenantId))
    .orderBy(desc(apiKeys.createdAt));
  return rows.map(serializeApiKey);
}

export async function getApiKey(actor: Actor, id: string): Promise<ApiKeyView> {
  requireApiKeyPermission(actor, "apikey.view");
  return serializeApiKey(await findApiKey(actor, id));
}

const createSchema = z.object({
  name: z.string().trim().min(2).max(150),
  description: z.string().trim().max(500).nullable().optional(),
  scopes: z.unknown(),
  rateLimitPerMinute: z.number().int().min(1).max(6000).optional(),
  expiresAt: ISO_DATE.nullable().optional(),
});

export async function createApiKey(
  actor: Actor,
  body: unknown,
): Promise<{ row: ApiKeyView; key: string }> {
  requireApiKeyPermission(actor, "apikey.manage");
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    throw new ServiceError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid API key",
    );
  }
  const input = parsed.data;
  const scopes: ApiScope[] | null = normalizeApiScopes(input.scopes);
  if (!scopes) throw invalidScopesError();
  const now = new Date();
  const expiresAt = input.expiresAt ? parseExpiry(input.expiresAt, now) : null;
  const rateLimitPerMinute = input.rateLimitPerMinute ?? 60;

  await requireRestApiEnabled(actor.tenantId);

  const generated = generateApiKey();
  const [row] = await db
    .insert(apiKeys)
    .values({
      tenantId: actor.tenantId,
      name: input.name,
      description: input.description?.trim() || null,
      keyId: generated.keyId,
      prefix: generated.prefix,
      secretHash: generated.secretHash,
      scopes,
      rateLimitPerMinute,
      status: "active",
      expiresAt,
      createdBy: actor.userId,
    })
    .returning();

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "api_key.created",
    entityType: "api_key",
    entityId: row.id,
    details: {
      name: row.name,
      prefix: row.prefix,
      scopes,
      rateLimitPerMinute,
      expiresAt: expiresAt?.toISOString() ?? null,
    },
  });
  return { row: serializeApiKey(row), key: generated.key };
}

const updateSchema = z.object({
  name: z.string().trim().min(2).max(150).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  scopes: z.unknown().optional(),
  rateLimitPerMinute: z.number().int().min(1).max(6000).optional(),
  expiresAt: ISO_DATE.nullable().optional(),
});

export async function updateApiKey(
  actor: Actor,
  id: string,
  body: unknown,
): Promise<ApiKeyView> {
  requireApiKeyPermission(actor, "apikey.manage");
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    throw new ServiceError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid API key",
    );
  }
  const input = parsed.data;
  const existing = await findApiKey(actor, id);
  if (existing.status === "revoked") {
    throw new ServiceError(409, "Revoked API keys cannot be modified");
  }
  await requireRestApiEnabled(actor.tenantId);

  const now = new Date();
  const patch: Partial<typeof apiKeys.$inferInsert> = {};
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
  if (input.scopes !== undefined) {
    const scopes = normalizeApiScopes(input.scopes);
    if (!scopes) throw invalidScopesError();
    if (JSON.stringify(scopes) !== JSON.stringify(existing.scopes ?? [])) {
      patch.scopes = scopes;
      changed.push("scopes");
    }
  }
  if (
    input.rateLimitPerMinute !== undefined &&
    input.rateLimitPerMinute !== existing.rateLimitPerMinute
  ) {
    patch.rateLimitPerMinute = input.rateLimitPerMinute;
    changed.push("rateLimitPerMinute");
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

  if (!changed.length) return serializeApiKey(existing);

  patch.updatedAt = now;
  const [row] = await db
    .update(apiKeys)
    .set(patch)
    .where(and(eq(apiKeys.id, id), eq(apiKeys.tenantId, actor.tenantId)))
    .returning();

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "api_key.updated",
    entityType: "api_key",
    entityId: id,
    details: { fields: changed },
  });
  return serializeApiKey(row);
}

/** Soft revoke - the key row and its audit trail remain; credentials stop working immediately. */
export async function revokeApiKey(
  actor: Actor,
  id: string,
): Promise<ApiKeyView> {
  requireApiKeyPermission(actor, "apikey.manage");
  const existing = await findApiKey(actor, id);
  if (existing.status === "revoked") return serializeApiKey(existing);

  const now = new Date();
  const [row] = await db
    .update(apiKeys)
    .set({ status: "revoked", revokedAt: now, updatedAt: now })
    .where(and(eq(apiKeys.id, id), eq(apiKeys.tenantId, actor.tenantId)))
    .returning();

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "api_key.revoked",
    entityType: "api_key",
    entityId: id,
    details: { name: row.name, prefix: row.prefix },
  });
  return serializeApiKey(row);
}
