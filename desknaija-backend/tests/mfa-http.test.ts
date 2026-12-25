/**
 * Phase 1f — TOTP MFA enrollment + login enforcement (live server).
 *
 * Opt-in: requires a running dev server started with FEATURE_TOTP_MFA=1.
 * Run with `RBAC_E2E=1 npx vitest run tests/mfa-http.test.ts`.
 */
import { describe, expect, it, beforeAll } from "vitest";
import { Client } from "./http-client";
import { totpCode } from "@/lib/auth/totp";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;

const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

run("Phase 1f TOTP MFA (live server)", () => {
  const S: Record<string, any> = {};
  const USER_EMAIL = email("mfa-user");

  beforeAll(async () => {
    S.owner = new Client("mfa-owner");
    const signup = await S.owner.post("/api/auth/signup", {
      company: `MFA ${suffix}`,
      name: "MFA Owner",
      email: USER_EMAIL,
      password: PASSWORD,
    });
    expect(signup.status).toBe(201);
    await S.owner.login(USER_EMAIL, PASSWORD);
  });

  it("reports MFA status and starts enrollment", async () => {
    const status = await S.owner.get("/api/auth/mfa/status");
    expect(status.status).toBe(200);
    expect(status.body.featureEnabled).toBe(true);
    expect(status.body.enabled).toBe(false);

    const setup = await S.owner.post("/api/auth/mfa/setup", {});
    expect(setup.status).toBe(200);
    expect(setup.body.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(setup.body.uri).toContain("otpauth://totp/");
    S.secret = setup.body.secret;
  });

  it("refuses a wrong confirmation code, then enables with the right one", async () => {
    // A code guaranteed to differ from the current one (avoids the 1e-6
    // chance that "000000" happens to be valid).
    const current = totpCode(S.secret);
    const wrongCode = String((Number(current) + 1) % 1_000_000).padStart(6, "0");
    const wrong = await S.owner.post("/api/auth/mfa/enable", { code: wrongCode });
    expect(wrong.status).toBe(400);

    const good = await S.owner.post("/api/auth/mfa/enable", { code: totpCode(S.secret) });
    expect(good.status).toBe(200);

    const status = await S.owner.get("/api/auth/mfa/status");
    expect(status.body.enabled).toBe(true);
  });

  it("enforces the code at login", async () => {
    // No code → refused.
    const noCode = new Client("mfa-nocode");
    await expect(noCode.login(USER_EMAIL, PASSWORD)).rejects.toThrow();

    // Wrong code → refused.
    const current = totpCode(S.secret);
    const wrongCode = String((Number(current) + 1) % 1_000_000).padStart(6, "0");
    const wrongClient = new Client("mfa-wrong");
    await expect(wrongClient.login(USER_EMAIL, PASSWORD, wrongCode)).rejects.toThrow();

    // Correct code → session established.
    const ok = new Client("mfa-ok");
    const session = await ok.login(USER_EMAIL, PASSWORD, totpCode(S.secret));
    expect(session.user.email).toBe(USER_EMAIL);
  });

  it("disables MFA only with the correct password", async () => {
    const badPw = await S.owner.post("/api/auth/mfa/disable", { password: "wrong-password" });
    expect(badPw.status).toBe(403);

    const good = await S.owner.post("/api/auth/mfa/disable", { password: PASSWORD });
    expect(good.status).toBe(200);

    const status = await S.owner.get("/api/auth/mfa/status");
    expect(status.body.enabled).toBe(false);

    // Password-only login works again.
    const again = new Client("mfa-again");
    const session = await again.login(USER_EMAIL, PASSWORD);
    expect(session.user.email).toBe(USER_EMAIL);
  });

  it("audits MFA enable/disable", async () => {
    const audit = await S.owner.get("/api/org/audit");
    expect(audit.status).toBe(200);
    const actions = audit.body.entries.map((e: any) => e.action);
    expect(actions).toContain("user.mfa_enabled");
    expect(actions).toContain("user.mfa_disabled");
  });
});
