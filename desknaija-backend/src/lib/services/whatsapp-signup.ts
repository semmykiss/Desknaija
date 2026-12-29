/**
 * WhatsApp Embedded Signup connection service (Phase 6).
 *
 * Mirrors the social OAuth handshake: an admin starts the flow, Meta's
 * Embedded Signup dialog returns an authorization code to the session-bound
 * callback, the app exchanges it for a long-lived token, enumerates the
 * WhatsApp Business Accounts / phone numbers the admin manages and connects
 * the chosen number as a `channel_connections` row with the token encrypted
 * at rest (AES-256-GCM). Single-use states expire quickly; nothing secret is
 * ever placed in a URL or logged.
 *
 * Handshake state reuses `social_oauth_states` with platform "whatsapp".
 */
import { createHash } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  channelConnections,
  socialOAuthStates,
  tenants,
} from "@/lib/db/schema";
import { writeAudit } from "@/lib/audit";
import { hasPermission, hasTenantScope, type Actor } from "@/lib/authz/policy";
import { isFeatureEnabled } from "@/lib/features";
import {
  decryptSecret,
  encryptSecret,
  encryptionConfigured,
  randomToken,
} from "@/lib/crypto/secrets";
import { ServiceError } from "@/lib/services/errors";
import { serializeConnection, type ConnectionView } from "./channels";
import {
  buildWhatsAppEmbeddedSignupUrl,
  embeddedSignupConfigured,
  exchangeWhatsAppSignupCode,
  getEmbeddedSignupConfig,
  hashSignupState,
  listWhatsAppSignupAssets,
  whatsappSignupRedirectUrl,
  type FetchLike,
  type WhatsAppSignupAsset,
} from "@/lib/channels/whatsapp-signup";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATE_TTL_MS = 10 * 60_000;
const SELECTION_TTL_MS = 15 * 60_000;

function requireChannelManage(actor: Actor): void {
  if (!hasPermission(actor, "channel.manage")) {
    throw new ServiceError(403, "Missing permission: channel.manage");
  }
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel configuration requires tenant scope");
  }
}

async function requireWhatsappFlag(tenantId: string): Promise<void> {
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) throw new ServiceError(404, "Workspace not found");
  if (!isFeatureEnabled("whatsapp", tenant.settings)) {
    throw new ServiceError(403, "whatsapp flag is off");
  }
}

export type WhatsAppEmbeddedSignupStatus = {
  configured: boolean;
  reason: string | null;
};

/** Deployment-level readiness hint for the settings UI. */
export function whatsAppEmbeddedSignupStatus(
  env: Record<string, string | undefined> = process.env,
): WhatsAppEmbeddedSignupStatus {
  const config = getEmbeddedSignupConfig(env);
  if (embeddedSignupConfigured(config)) {
    return { configured: true, reason: null };
  }
  if (!config.appId || !config.appSecret) {
    return {
      configured: false,
      reason: "Set META_APP_ID and META_APP_SECRET from the Meta app dashboard.",
    };
  }
  if (!config.configId) {
    return {
      configured: false,
      reason:
        "Set META_EMBEDDED_SIGNUP_CONFIG_ID from the Meta app dashboard (Embedded Signup configuration).",
    };
  }
  return {
    configured: false,
    reason:
      "META_APP_ID / META_EMBEDDED_SIGNUP_CONFIG_ID must be numeric ids from the Meta app dashboard.",
  };
}

export type StartWhatsAppEmbeddedSignupResult = {
  authorizationUrl: string;
  expiresAt: string;
};

export async function startWhatsAppEmbeddedSignup(
  actor: Actor,
): Promise<StartWhatsAppEmbeddedSignupResult> {
  requireChannelManage(actor);
  await requireWhatsappFlag(actor.tenantId);
  if (!encryptionConfigured()) {
    throw new ServiceError(
      503,
      "APP_ENCRYPTION_KEY is not configured, so channel credentials cannot be stored safely",
    );
  }
  const config = getEmbeddedSignupConfig();
  const status = whatsAppEmbeddedSignupStatus();
  if (!status.configured) {
    throw new ServiceError(503, status.reason ?? "Embedded Signup is not configured");
  }

  const state = randomToken(32);
  const authorizationUrl = buildWhatsAppEmbeddedSignupUrl({
    config,
    state,
    redirectUri: whatsappSignupRedirectUrl(),
  });

  const expiresAt = new Date(Date.now() + STATE_TTL_MS);
  const [row] = await db
    .insert(socialOAuthStates)
    .values({
      tenantId: actor.tenantId,
      userId: actor.userId,
      platform: "whatsapp",
      stateHash: hashSignupState(state),
      accounts: [],
      status: "pending",
      expiresAt,
    })
    .returning({
      id: socialOAuthStates.id,
      expiresAt: socialOAuthStates.expiresAt,
    });

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "channel.whatsapp_signup_started",
    entityType: "social_oauth_state",
    entityId: row.id,
    details: { expiresAt: expiresAt.toISOString() },
  });
  return {
    authorizationUrl,
    expiresAt: new Date(row.expiresAt).toISOString(),
  };
}

function parseSignupAssets(value: unknown): WhatsAppSignupAsset[] {
  if (!Array.isArray(value)) return [];
  const out: WhatsAppSignupAsset[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    const phoneNumberId =
      typeof raw.phoneNumberId === "string" ? raw.phoneNumberId : "";
    const wabaId = typeof raw.wabaId === "string" ? raw.wabaId : "";
    if (!phoneNumberId || !wabaId) continue;
    out.push({
      wabaId,
      wabaName: typeof raw.wabaName === "string" ? raw.wabaName : null,
      phoneNumberId,
      displayNumber:
        typeof raw.displayNumber === "string" ? raw.displayNumber : null,
      verifiedName:
        typeof raw.verifiedName === "string" ? raw.verifiedName : null,
    });
  }
  return out;
}

export type WhatsAppSignupCallbackResult =
  | { kind: "connected"; connections: ConnectionView[] }
  | {
      kind: "select";
      pendingId: string;
      assets: WhatsAppSignupAsset[];
      expiresAt: string;
    };

/**
 * Handle Meta's browser redirect. The session must belong to the admin who
 * started the handshake; the single-use state row binds the code to that
 * tenant. Exactly one phone number connects immediately; several park in
 * `awaiting_selection` for the admin to choose.
 */
export async function handleWhatsAppEmbeddedSignupCallback(
  actor: Actor,
  params: URLSearchParams,
  opts: { fetchImpl?: FetchLike; env?: Record<string, string | undefined> } = {},
): Promise<WhatsAppSignupCallbackResult> {
  requireChannelManage(actor);
  await requireWhatsappFlag(actor.tenantId);
  if (!encryptionConfigured()) {
    throw new ServiceError(
      503,
      "APP_ENCRYPTION_KEY is not configured, so channel credentials cannot be stored safely",
    );
  }

  const providerError = params.get("error");
  if (providerError) {
    throw new ServiceError(400, `Meta denied access: ${providerError}`);
  }
  const code = params.get("code")?.trim();
  const state = params.get("state")?.trim();
  if (!code || !state) {
    throw new ServiceError(400, "Missing Embedded Signup code or state");
  }

  const now = new Date();
  const [pending] = await db
    .update(socialOAuthStates)
    .set({ status: "exchanging", updatedAt: now })
    .where(
      and(
        eq(socialOAuthStates.stateHash, hashSignupState(state)),
        eq(socialOAuthStates.tenantId, actor.tenantId),
        eq(socialOAuthStates.userId, actor.userId),
        eq(socialOAuthStates.platform, "whatsapp"),
        eq(socialOAuthStates.status, "pending"),
        gt(socialOAuthStates.expiresAt, now),
      ),
    )
    .returning();
  if (!pending) {
    throw new ServiceError(
      400,
      "Embedded Signup session is invalid or expired. Start again.",
    );
  }

  try {
    const config = getEmbeddedSignupConfig(opts.env);
    const { accessToken } = await exchangeWhatsAppSignupCode({
      config,
      code,
      redirectUri: whatsappSignupRedirectUrl(opts.env),
      fetchImpl: opts.fetchImpl,
    });
    const assets = await listWhatsAppSignupAssets({
      config,
      accessToken,
      fetchImpl: opts.fetchImpl,
    });
    if (!assets.length) {
      await db
        .update(socialOAuthStates)
        .set({ status: "failed", updatedAt: new Date() })
        .where(eq(socialOAuthStates.id, pending.id));
      throw new ServiceError(
        400,
        "Meta returned no WhatsApp phone numbers for this account. Check business assets and app permissions.",
      );
    }

    const expiresAt = new Date(Date.now() + SELECTION_TTL_MS);
    await db
      .update(socialOAuthStates)
      .set({
        accounts: assets,
        tokenSecret: encryptSecret(accessToken),
        status: "awaiting_selection",
        expiresAt,
        updatedAt: new Date(),
      })
      .where(eq(socialOAuthStates.id, pending.id));

    if (assets.length === 1) {
      const connection = await completeWhatsAppEmbeddedSignup(
        actor,
        pending.id,
        assets[0].phoneNumberId,
      );
      return { kind: "connected", connections: [connection] };
    }
    return {
      kind: "select",
      pendingId: pending.id,
      assets,
      expiresAt: expiresAt.toISOString(),
    };
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    await db
      .update(socialOAuthStates)
      .set({ status: "failed", updatedAt: new Date() })
      .where(eq(socialOAuthStates.id, pending.id));
    throw new ServiceError(
      502,
      error instanceof Error ? error.message : "Embedded Signup exchange failed",
    );
  }
}

export type PendingWhatsAppSignupView = {
  id: string;
  assets: WhatsAppSignupAsset[];
  expiresAt: string;
};

export async function listPendingWhatsAppSignups(
  actor: Actor,
): Promise<PendingWhatsAppSignupView[]> {
  requireChannelManage(actor);
  const rows = await db
    .select()
    .from(socialOAuthStates)
    .where(
      and(
        eq(socialOAuthStates.tenantId, actor.tenantId),
        eq(socialOAuthStates.userId, actor.userId),
        eq(socialOAuthStates.platform, "whatsapp"),
        eq(socialOAuthStates.status, "awaiting_selection"),
        gt(socialOAuthStates.expiresAt, new Date()),
      ),
    )
    .orderBy(socialOAuthStates.createdAt);
  return rows.map((row) => ({
    id: row.id,
    assets: parseSignupAssets(row.accounts),
    expiresAt: new Date(row.expiresAt).toISOString(),
  }));
}

/**
 * Connect one selected phone number. Upserts the tenant's WhatsApp channel
 * connection keyed by `config.phoneNumberId` so reconnecting refreshes the
 * encrypted token instead of creating duplicates.
 */
export async function completeWhatsAppEmbeddedSignup(
  actor: Actor,
  pendingId: string,
  phoneNumberId: string,
): Promise<ConnectionView> {
  requireChannelManage(actor);
  await requireWhatsappFlag(actor.tenantId);
  if (!UUID_RE.test(pendingId)) {
    throw new ServiceError(400, "Invalid Embedded Signup session");
  }
  const wanted = phoneNumberId.trim();
  if (!wanted) {
    throw new ServiceError(400, "phoneNumberId is required");
  }

  const now = new Date();
  const [pending] = await db
    .update(socialOAuthStates)
    .set({ status: "completing", updatedAt: now })
    .where(
      and(
        eq(socialOAuthStates.id, pendingId),
        eq(socialOAuthStates.tenantId, actor.tenantId),
        eq(socialOAuthStates.userId, actor.userId),
        eq(socialOAuthStates.platform, "whatsapp"),
        eq(socialOAuthStates.status, "awaiting_selection"),
        gt(socialOAuthStates.expiresAt, now),
      ),
    )
    .returning();
  if (!pending) {
    throw new ServiceError(
      400,
      "Embedded Signup selection is invalid or expired. Start again.",
    );
  }

  try {
    if (!encryptionConfigured()) {
      throw new ServiceError(
        503,
        "APP_ENCRYPTION_KEY is not configured, so channel credentials cannot be stored safely",
      );
    }
    const assets = parseSignupAssets(pending.accounts);
    const asset = assets.find((item) => item.phoneNumberId === wanted);
    if (!asset) {
      throw new ServiceError(
        400,
        "Selected phone number is not part of this Embedded Signup session",
      );
    }
    let accessToken: string;
    try {
      accessToken = pending.tokenSecret
        ? decryptSecret(pending.tokenSecret)
        : "";
    } catch {
      throw new ServiceError(500, "Stored Embedded Signup token could not be read");
    }
    if (!accessToken) {
      throw new ServiceError(500, "Embedded Signup token is incomplete");
    }

    const config: Record<string, unknown> = {
      phoneNumberId: asset.phoneNumberId,
      businessAccountId: asset.wabaId,
      wabaId: asset.wabaId,
    };
    if (asset.wabaName) config.wabaName = asset.wabaName;
    const name =
      asset.verifiedName ??
      (asset.displayNumber ? `WhatsApp +${asset.displayNumber}` : null) ??
      `WhatsApp ${asset.phoneNumberId}`;
    const address = asset.displayNumber
      ? `+${asset.displayNumber.replace(/[^0-9+]/g, "")}`.slice(0, 50)
      : asset.phoneNumberId.slice(0, 50);

    const [existing] = await db
      .select({ id: channelConnections.id })
      .from(channelConnections)
      .where(
        and(
          eq(channelConnections.tenantId, actor.tenantId),
          eq(channelConnections.type, "whatsapp"),
          sql`${channelConnections.config}->>'phoneNumberId' = ${asset.phoneNumberId}`,
        ),
      )
      .limit(1);

    if (existing) {
      await db
        .update(channelConnections)
        .set({
          name,
          address,
          config,
          secret: encryptSecret(accessToken),
          status: "active",
          lastError: null,
          updatedAt: new Date(),
        })
        .where(eq(channelConnections.id, existing.id));
    } else {
      await db.insert(channelConnections).values({
        tenantId: actor.tenantId,
        type: "whatsapp",
        name,
        address,
        status: "active",
        config,
        secret: encryptSecret(accessToken),
        clientState: randomToken(),
        createdBy: actor.userId,
      });
    }

    await db
      .update(socialOAuthStates)
      .set({ status: "completed", updatedAt: new Date() })
      .where(eq(socialOAuthStates.id, pending.id));

    await writeAudit({
      tenantId: actor.tenantId,
      actorId: actor.userId,
      actorName: actor.name,
      action: "channel.whatsapp_signup_connected",
      entityType: "channel_connection",
      entityId: existing?.id ?? null,
      details: {
        phoneNumberId: asset.phoneNumberId,
        wabaId: asset.wabaId,
        updated: Boolean(existing),
      },
    });

    const [row] = await db
      .select()
      .from(channelConnections)
      .where(
        and(
          eq(channelConnections.tenantId, actor.tenantId),
          eq(channelConnections.type, "whatsapp"),
          sql`${channelConnections.config}->>'phoneNumberId' = ${asset.phoneNumberId}`,
        ),
      )
      .limit(1);
    if (!row) {
      throw new ServiceError(500, "WhatsApp connection could not be read back");
    }
    return serializeConnection(row);
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    await db
      .update(socialOAuthStates)
      .set({ status: "failed", updatedAt: new Date() })
      .where(eq(socialOAuthStates.id, pending.id));
    throw new ServiceError(
      502,
      error instanceof Error ? error.message : "Embedded Signup completion failed",
    );
  }
}

export { hashSignupState };
