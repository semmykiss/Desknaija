/**
 * Profile API handler integration tests against a migrated database.
 *
 * Opt-in:
 *   WHATSAPP_DB_E2E=1 node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/profile-db.test.ts
 *
 * Exercises GET/PATCH /api/profile directly with a mocked session actor so the
 * validation, persistence, audit trail, password change and tenant isolation
 * are all checked without a running web server.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { auditLogs, tenants, users } from "@/lib/db/schema";
import { buildActor } from "@/lib/authz/actor";
import { hashPassword, verifyPassword } from "@/lib/auth/password";

const state = vi.hoisted(() => ({ actor: null as any }));

vi.mock("@/lib/authz/http", () => ({
  guardActor: async () =>
    state.actor
      ? { ok: true, actor: state.actor }
      : {
          ok: false,
          response: new Response(JSON.stringify({ error: "Unauthorized" }), {
            status: 401,
          }),
        },
  readJson: async (req: Request) => {
    const body = await req.json().catch(() => null);
    return body && typeof body === "object" && !Array.isArray(body)
      ? body
      : null;
  },
}));

const run = process.env.WHATSAPP_DB_E2E === "1" ? describe : describe.skip;
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

run("profile API (database)", () => {
  let tenantId = "";
  let userId = "";
  let otherUserId = "";
  let GET: typeof import("@/app/api/profile/route").GET;
  let PATCH: typeof import("@/app/api/profile/route").PATCH;

  function patchReq(body: unknown) {
    return new Request("http://localhost/api/profile", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  beforeAll(async () => {
    const mod = await import("@/app/api/profile/route");
    GET = mod.GET;
    PATCH = mod.PATCH;

    const [tenant] = await db
      .insert(tenants)
      .values({ name: `Profile Co ${suffix}`, slug: `profile-${suffix}` })
      .returning({ id: tenants.id });
    tenantId = tenant.id;

    const [me] = await db
      .insert(users)
      .values({
        tenantId,
        name: "Ada Obi",
        email: `ada.${suffix}@example.test`,
        passwordHash: await hashPassword("oldpassword123"),
        role: "agent",
      })
      .returning({ id: users.id });
    userId = me.id;

    const [other] = await db
      .insert(users)
      .values({
        tenantId,
        name: "Other Person",
        email: `other.${suffix}@example.test`,
        passwordHash: await hashPassword("otherpassword123"),
        role: "agent",
      })
      .returning({ id: users.id });
    otherUserId = other.id;

    state.actor = buildActor({
      userId,
      tenantId,
      name: "Ada Obi",
      email: `ada.${suffix}@example.test`,
      legacyRole: "agent",
      rbacV2: false,
    });
  });

  afterAll(async () => {
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`select set_config('app.audit_maintenance', 'on', true)`,
      );
      if (tenantId) await tx.delete(tenants).where(eq(tenants.id, tenantId));
    });
  });

  it("GET returns the signed-in user's own profile with safe defaults", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.profile.id).toBe(userId);
    expect(body.profile.name).toBe("Ada Obi");
    expect(body.profile.email).toBe(`ada.${suffix}@example.test`);
    expect(body.profile.role).toBe("agent");
    expect(body.profile.workspaceName).toBe(`Profile Co ${suffix}`);
    expect(body.profile.hasPassword).toBe(true);
    expect(body.profile.mfaEnabled).toBe(false);
    expect(body.profile.avatarUrl).toBeNull();
    expect(body.profile.profileColor).toBeNull();
    expect(body.profile.availability).toBe("online");
    expect(typeof body.mfaAvailable).toBe("boolean");
  });

  it("PATCH persists every editable profile field and writes an audit entry", async () => {
    const res = await PATCH(
      patchReq({
        name: "Adaeze Okafor",
        displayName: "Ada",
        title: "Support Lead",
        pronouns: "she/her",
        bio: "I help customers get unblocked quickly.",
        phone: "+234 801 234 5678",
        location: "Lagos, Nigeria",
        timezone: "Africa/Lagos",
        locale: "en-NG",
        profileColor: "#0F766E",
        signature: "Kind regards,\nAda\nSupport, Profile Co",
        avatarUrl: TINY_PNG,
        availability: "focus",
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.profile.name).toBe("Adaeze Okafor");
    expect(body.profile.displayName).toBe("Ada");
    expect(body.profile.title).toBe("Support Lead");
    expect(body.profile.pronouns).toBe("she/her");
    expect(body.profile.bio).toBe("I help customers get unblocked quickly.");
    expect(body.profile.phone).toBe("+234 801 234 5678");
    expect(body.profile.location).toBe("Lagos, Nigeria");
    expect(body.profile.timezone).toBe("Africa/Lagos");
    expect(body.profile.locale).toBe("en-NG");
    expect(body.profile.profileColor).toBe("#0f766e");
    expect(body.profile.signature).toBe("Kind regards,\nAda\nSupport, Profile Co");
    expect(body.profile.avatarUrl).toBe(TINY_PNG);
    expect(body.profile.availability).toBe("focus");

    const [row] = await db
      .select()
      .from(users)
      .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)));
    expect(row.displayName).toBe("Ada");
    expect(row.profileColor).toBe("#0f766e");

    const audits = await db
      .select({ action: auditLogs.action, details: auditLogs.details })
      .from(auditLogs)
      .where(
        and(eq(auditLogs.tenantId, tenantId), eq(auditLogs.entityId, userId)),
      );
    const audit = audits.find((a) => a.action === "profile.updated");
    expect(audit).toBeTruthy();
    expect((audit!.details as { fields?: string[] }).fields).toContain(
      "profileColor",
    );
    expect((audit!.details as { fields?: string[] }).fields).toContain(
      "signature",
    );
    // Secrets / raw avatar payloads are never written to the audit details.
    expect(JSON.stringify(audit!.details)).not.toContain("password");
    expect(JSON.stringify(audit!.details)).not.toContain("base64");
  });

  it("clears optional fields when sent null / blank", async () => {
    const res = await PATCH(
      patchReq({
        displayName: "  ",
        bio: "",
        phone: null,
        timezone: "",
        locale: null,
        avatarUrl: null,
        profileColor: null,
        signature: "",
        availability: "online",
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.profile.displayName).toBeNull();
    expect(body.profile.bio).toBeNull();
    expect(body.profile.phone).toBeNull();
    expect(body.profile.timezone).toBeNull();
    expect(body.profile.locale).toBeNull();
    expect(body.profile.avatarUrl).toBeNull();
    expect(body.profile.profileColor).toBeNull();
    expect(body.profile.signature).toBeNull();
    expect(body.profile.availability).toBe("online");
    // Fields not included in this PATCH are untouched.
    expect(body.profile.name).toBe("Adaeze Okafor");
    expect(body.profile.title).toBe("Support Lead");
  });

  it("rejects unsafe or invalid values without changing the row", async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ avatarUrl: "javascript:alert(1)" }, "image"],
      [{ avatarUrl: "data:image/svg+xml;base64,PHN2Zz4=" }, "image"],
      [{ profileColor: "navy" }, "colour"],
      [{ timezone: "Mars/Olympus" }, "time zone"],
      [{ phone: "call me maybe" }, "phone"],
      [{ locale: "xx-unknown" }, "language"],
      [{ name: "A" }, "name"],
      [{ newPassword: "short" }, "password"],
    ];
    for (const [payload, needle] of cases) {
      const res = await PATCH(patchReq(payload));
      expect(res.status, JSON.stringify(payload)).toBe(400);
      const body = await res.json();
      expect(String(body.error).toLowerCase()).toContain(needle);
    }
    const [row] = await db.select().from(users).where(eq(users.id, userId));
    expect(row.avatarUrl).toBeNull();
    expect(row.profileColor).toBeNull();
    expect(row.phone).toBeNull();
    expect(row.name).toBe("Adaeze Okafor");
  });

  it("changes password only with the correct current password", async () => {
    const bad = await PATCH(
      patchReq({
        currentPassword: "wrong-password",
        newPassword: "newpassword123",
      }),
    );
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatch(/current password/i);

    const [before] = await db.select().from(users).where(eq(users.id, userId));
    expect(await verifyPassword("oldpassword123", before.passwordHash!)).toBe(
      true,
    );

    const ok = await PATCH(
      patchReq({
        currentPassword: "oldpassword123",
        newPassword: "newpassword123",
      }),
    );
    expect(ok.status).toBe(200);
    const [after] = await db.select().from(users).where(eq(users.id, userId));
    expect(await verifyPassword("newpassword123", after.passwordHash!)).toBe(
      true,
    );
    expect(await verifyPassword("oldpassword123", after.passwordHash!)).toBe(
      false,
    );
    const audits = await db
      .select({ details: auditLogs.details })
      .from(auditLogs)
      .where(
        and(eq(auditLogs.tenantId, tenantId), eq(auditLogs.entityId, userId)),
      );
    expect(
      audits.some((a) =>
        ((a.details as { fields?: string[] }).fields ?? []).includes("password"),
      ),
    ).toBe(true);
  });

  it("never lets the actor edit another user", async () => {
    const res = await PATCH(patchReq({ name: "Hijacked Name" }));
    expect(res.status).toBe(200);
    const [other] = await db
      .select()
      .from(users)
      .where(eq(users.id, otherUserId));
    expect(other.name).toBe("Other Person");
  });
});
