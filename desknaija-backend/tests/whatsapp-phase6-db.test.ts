/**
 * Phase 6 durable database integration tests.
 *
 * Opt-in because they need a migrated database:
 *   WHATSAPP_DB_E2E=1 node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/whatsapp-phase6-db.test.ts
 *
 * Covers the Embedded Signup handshake against a fake Graph API: start
 * (config gating + state row), callback exchange (single asset auto-connect,
 * multi-asset selection), connection upsert with the encrypted token,
 * reconnect-without-duplicates, tenant isolation and invalid/expired states.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  auditLogs,
  channelConnections,
  socialOAuthStates,
  tenants,
  users,
} from "@/lib/db/schema";
import { decryptSecret, encryptSecret } from "@/lib/crypto/secrets";
import { buildActor } from "@/lib/authz/actor";
import {
  completeWhatsAppEmbeddedSignup,
  handleWhatsAppEmbeddedSignupCallback,
  startWhatsAppEmbeddedSignup,
  whatsAppEmbeddedSignupStatus,
} from "@/lib/services/whatsapp-signup";
import {
  getEmbeddedSignupConfig,
  hashSignupState,
  type FetchLike,
} from "@/lib/channels/whatsapp-signup";

const run = process.env.WHATSAPP_DB_E2E === "1" ? describe : describe.skip;
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

const SIGNUP_ENV = {
  META_APP_ID: "123456789",
  META_APP_SECRET: "phase6-app-secret",
  META_EMBEDDED_SIGNUP_CONFIG_ID: "987654321",
  GRAPH_API_BASE: "https://graph.facebook.com",
  WHATSAPP_GRAPH_API_VERSION: "v27.0",
};

function graphFetch(routes: {
  businesses?: unknown[];
  wabas?: unknown[];
  phones?: unknown[];
}): FetchLike {
  return vi.fn(async (url: string | URL) => {
    const value = String(url);
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    if (value.includes("grant_type=fb_exchange_token")) {
      return json({ access_token: "long-user-token" });
    }
    if (value.includes("/oauth/access_token")) {
      return json({ access_token: "short-user-token" });
    }
    if (value.includes("/me/businesses")) {
      return json({ data: routes.businesses ?? [] });
    }
    if (value.includes("/owned_whatsapp_business_accounts")) {
      return json({ data: routes.wabas ?? [] });
    }
    if (value.includes("/phone_numbers")) {
      return json({ data: routes.phones ?? [] });
    }
    return new Response("not found", { status: 404 });
  }) as unknown as FetchLike;
}

run("Phase 6 WhatsApp Embedded Signup", () => {
  let tenantA = "";
  let tenantB = "";
  let userA = "";
  let userB = "";
  const prevEnv: Record<string, string | undefined> = {};

  beforeAll(async () => {
    for (const key of [
      "META_APP_ID",
      "META_APP_SECRET",
      "META_EMBEDDED_SIGNUP_CONFIG_ID",
    ]) {
      prevEnv[key] = process.env[key];
    }
    process.env.META_APP_ID = SIGNUP_ENV.META_APP_ID;
    process.env.META_APP_SECRET = SIGNUP_ENV.META_APP_SECRET;
    process.env.META_EMBEDDED_SIGNUP_CONFIG_ID =
      SIGNUP_ENV.META_EMBEDDED_SIGNUP_CONFIG_ID;

    const [a] = await db
      .insert(tenants)
      .values({
        name: `Phase6 A ${suffix}`,
        slug: `p6a-${suffix}`,
        settings: { features: { whatsapp: true } },
      })
      .returning({ id: tenants.id });
    const [b] = await db
      .insert(tenants)
      .values({
        name: `Phase6 B ${suffix}`,
        slug: `p6b-${suffix}`,
        settings: { features: { whatsapp: true } },
      })
      .returning({ id: tenants.id });
    tenantA = a.id;
    tenantB = b.id;

    const [staffA] = await db
      .insert(users)
      .values({
        tenantId: tenantA,
        name: "Phase6 Admin",
        email: `p6-admin-${suffix}@example.test`,
        role: "admin",
      })
      .returning({ id: users.id });
    const [staffB] = await db
      .insert(users)
      .values({
        tenantId: tenantB,
        name: "Phase6 Other Admin",
        email: `p6-other-${suffix}@example.test`,
        role: "admin",
      })
      .returning({ id: users.id });
    userA = staffA.id;
    userB = staffB.id;
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(prevEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`select set_config('app.audit_maintenance', 'on', true)`,
      );
      if (tenantA) await tx.delete(tenants).where(eq(tenants.id, tenantA));
      if (tenantB) await tx.delete(tenants).where(eq(tenants.id, tenantB));
    });
  });

  function actorA() {
    return buildActor({
      userId: userA,
      tenantId: tenantA,
      name: "Phase6 Admin",
      email: "p6@example.test",
      legacyRole: "admin",
      rbacV2: false,
    });
  }

  async function insertPendingState(
    tenantId: string,
    userId: string,
    state: string,
    accounts: unknown[] = [],
  ): Promise<string> {
    const [row] = await db
      .insert(socialOAuthStates)
      .values({
        tenantId,
        userId,
        platform: "whatsapp",
        stateHash: hashSignupState(state),
        accounts,
        status: "awaiting_selection",
        expiresAt: new Date(Date.now() + 15 * 60_000),
      })
      .returning({ id: socialOAuthStates.id });
    return row.id;
  }

  it("reports configuration status and gates start", async () => {
    expect(whatsAppEmbeddedSignupStatus(SIGNUP_ENV).configured).toBe(true);
    expect(
      whatsAppEmbeddedSignupStatus({ ...SIGNUP_ENV, META_EMBEDDED_SIGNUP_CONFIG_ID: "" })
        .configured,
    ).toBe(false);
    expect(
      whatsAppEmbeddedSignupStatus({ ...SIGNUP_ENV, META_APP_ID: "placeholder" })
        .configured,
    ).toBe(false);

    // start() with the env configured creates a single-use pending state.
    const result = await startWhatsAppEmbeddedSignup(actorA());
    expect(result.authorizationUrl).toContain("config_id=987654321");
    expect(result.authorizationUrl).toContain("response_type=code");
    const [state] = await db
      .select()
      .from(socialOAuthStates)
      .where(
        and(
          eq(socialOAuthStates.tenantId, tenantA),
          eq(socialOAuthStates.platform, "whatsapp"),
          eq(socialOAuthStates.status, "pending"),
        ),
      )
      .orderBy(socialOAuthStates.createdAt);
    expect(state).toBeTruthy();
    expect(state.userId).toBe(userA);

    // Without the config id, start fails closed with a helpful reason.
    const saved = process.env.META_EMBEDDED_SIGNUP_CONFIG_ID;
    process.env.META_EMBEDDED_SIGNUP_CONFIG_ID = "";
    try {
      await expect(startWhatsAppEmbeddedSignup(actorA())).rejects.toMatchObject(
        { status: 503 },
      );
    } finally {
      process.env.META_EMBEDDED_SIGNUP_CONFIG_ID = saved;
    }
  });

  it("auto-connects a single phone number and encrypts the token", async () => {
    const rawState = `state-single-${suffix}`;
    await db.insert(socialOAuthStates).values({
      tenantId: tenantA,
      userId: userA,
      platform: "whatsapp",
      stateHash: hashSignupState(rawState),
      status: "pending",
      expiresAt: new Date(Date.now() + 10 * 60_000),
    });

    const fetchImpl = graphFetch({
      businesses: [{ id: "biz-single", name: "Single Biz" }],
      wabas: [{ id: "waba-single", name: "Main WABA" }],
      phones: [
        {
          id: "phone-single",
          display_phone_number: "2348000000111",
          verified_name: "Single Verified Biz",
        },
      ],
    });

    const result = await handleWhatsAppEmbeddedSignupCallback(
      actorA(),
      new URLSearchParams({ code: "code-single", state: rawState }),
      { fetchImpl, env: SIGNUP_ENV },
    );
    expect(result.kind).toBe("connected");
    if (result.kind !== "connected") return;

    const [connection] = await db
      .select()
      .from(channelConnections)
      .where(
        and(
          eq(channelConnections.tenantId, tenantA),
          eq(channelConnections.type, "whatsapp"),
          sql`${channelConnections.config}->>'phoneNumberId' = 'phone-single'`,
        ),
      )
      .limit(1);
    expect(connection).toBeTruthy();
    expect(connection.name).toBe("Single Verified Biz");
    expect(connection.address).toBe("+2348000000111");
    expect(connection.status).toBe("active");
    expect(connection.config).toMatchObject({
      phoneNumberId: "phone-single",
      businessAccountId: "waba-single",
      wabaId: "waba-single",
    });
    // Token stored encrypted, never plaintext.
    expect(connection.secret).not.toContain("long-user-token");
    expect(decryptSecret(connection.secret!, process.env)).toBe(
      "long-user-token",
    );

    const [stateRow] = await db
      .select({ status: socialOAuthStates.status })
      .from(socialOAuthStates)
      .where(eq(socialOAuthStates.stateHash, hashSignupState(rawState)));
    expect(stateRow.status).toBe("completed");

    const audits = await db
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.tenantId, tenantA),
          eq(auditLogs.action, "channel.whatsapp_signup_connected"),
        ),
      );
    expect(audits.length).toBeGreaterThanOrEqual(1);
  });

  it("parks multiple numbers for selection, completes one and isolates tenants", async () => {
    const rawState = `state-multi-${suffix}`;
    await db.insert(socialOAuthStates).values({
      tenantId: tenantA,
      userId: userA,
      platform: "whatsapp",
      stateHash: hashSignupState(rawState),
      status: "pending",
      expiresAt: new Date(Date.now() + 10 * 60_000),
    });
    const fetchImpl = graphFetch({
      businesses: [{ id: "biz-multi", name: "Multi Biz" }],
      wabas: [{ id: "waba-multi", name: "Multi WABA" }],
      phones: [
        { id: "phone-multi-1", display_phone_number: "2348000000222", verified_name: "Line One" },
        { id: "phone-multi-2", display_phone_number: "2348000000333", verified_name: "Line Two" },
      ],
    });

    const result = await handleWhatsAppEmbeddedSignupCallback(
      actorA(),
      new URLSearchParams({ code: "code-multi", state: rawState }),
      { fetchImpl, env: SIGNUP_ENV },
    );
    // The callback inserted its own pending row; find it via the hash.
    expect(result.kind).toBe("select");
    if (result.kind !== "select") return;
    expect(result.assets.map((a) => a.phoneNumberId).sort()).toEqual([
      "phone-multi-1",
      "phone-multi-2",
    ]);

    // Nothing connected yet.
    const before = await db
      .select({ id: channelConnections.id })
      .from(channelConnections)
      .where(
        and(
          eq(channelConnections.tenantId, tenantA),
          sql`${channelConnections.config}->>'phoneNumberId' like 'phone-multi-%'`,
        ),
      );
    expect(before).toHaveLength(0);

    // Another tenant cannot complete this session.
    const actorB = buildActor({
      userId: userB,
      tenantId: tenantB,
      name: "Phase6 Other Admin",
      email: "p6b@example.test",
      legacyRole: "admin",
      rbacV2: false,
    });
    await expect(
      completeWhatsAppEmbeddedSignup(actorB, result.pendingId, "phone-multi-1"),
    ).rejects.toMatchObject({ status: 400 });

    // Completing twice is rejected (single-use session).
    await completeWhatsAppEmbeddedSignup(
      actorA(),
      result.pendingId,
      "phone-multi-2",
    );
    await expect(
      completeWhatsAppEmbeddedSignup(
        actorA(),
        result.pendingId,
        "phone-multi-1",
      ),
    ).rejects.toMatchObject({ status: 400 });

    const [connection] = await db
      .select()
      .from(channelConnections)
      .where(
        and(
          eq(channelConnections.tenantId, tenantA),
          sql`${channelConnections.config}->>'phoneNumberId' = 'phone-multi-2'`,
        ),
      )
      .limit(1);
    expect(connection).toBeTruthy();
    expect(connection.name).toBe("Line Two");
  });

  it("reconnecting the same number refreshes the token without duplicates", async () => {
    const pendingId = await insertPendingState(tenantA, userA, `state-re-${suffix}`, [
      {
        wabaId: "waba-single",
        wabaName: "Main WABA",
        phoneNumberId: "phone-single",
        displayNumber: "2348000000111",
        verifiedName: "Single Verified Biz",
      },
    ]);
    // Stamp a fresh encrypted token on the pending row (as the callback would).
    await db
      .update(socialOAuthStates)
      .set({
        tokenSecret: encryptSecret("refreshed-token", process.env),
        status: "awaiting_selection",
      })
      .where(eq(socialOAuthStates.id, pendingId));

    const connection = await completeWhatsAppEmbeddedSignup(
      actorA(),
      pendingId,
      "phone-single",
    );
    expect(connection.hasSecret).toBe(true);

    const rows = await db
      .select({ id: channelConnections.id, secret: channelConnections.secret })
      .from(channelConnections)
      .where(
        and(
          eq(channelConnections.tenantId, tenantA),
          sql`${channelConnections.config}->>'phoneNumberId' = 'phone-single'`,
        ),
      );
    expect(rows).toHaveLength(1);
    expect(decryptSecret(rows[0].secret!, process.env)).toBe(
      "refreshed-token",
    );
  });

  it("rejects invalid, expired and foreign states", async () => {
    const actor = actorA();
    await expect(
      handleWhatsAppEmbeddedSignupCallback(
        actor,
        new URLSearchParams({ code: "c", state: "never-issued" }),
        { env: SIGNUP_ENV },
      ),
    ).rejects.toMatchObject({ status: 400 });

    // Expired pending state.
    const [expired] = await db
      .insert(socialOAuthStates)
      .values({
        tenantId: tenantA,
        userId: userA,
        platform: "whatsapp",
        stateHash: hashSignupState(`state-expired-${suffix}`),
        status: "pending",
        expiresAt: new Date(Date.now() - 1000),
      })
      .returning({ id: socialOAuthStates.id });
    await expect(
      handleWhatsAppEmbeddedSignupCallback(
        actor,
        new URLSearchParams({
          code: "c",
          state: `state-expired-${suffix}`,
        }),
        { env: SIGNUP_ENV },
      ),
    ).rejects.toMatchObject({ status: 400 });
    await db
      .delete(socialOAuthStates)
      .where(eq(socialOAuthStates.id, expired.id));

    // Provider denial surfaces as a 400.
    await expect(
      handleWhatsAppEmbeddedSignupCallback(
        actor,
        new URLSearchParams({ error: "access_denied", state: "x" }),
        { env: SIGNUP_ENV },
      ),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("keeps config parsing consistent with the service env", () => {
    const config = getEmbeddedSignupConfig(SIGNUP_ENV);
    expect(config.appId).toBe("123456789");
    expect(config.configId).toBe("987654321");
    expect(config.graphVersion).toBe("v27.0");
  });
});
