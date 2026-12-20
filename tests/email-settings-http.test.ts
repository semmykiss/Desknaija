/**
 * Workspace email settings (live server).
 *
 * Opt-in: requires a running dev server and local database. Run with
 * `RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001 npx vitest run tests/email-settings-http.test.ts`.
 *
 * Covers RBAC, validation, persistence, audit entries and the built-in test
 * email over the real API. Delivery gating and sender formatting are covered
 * by tests/email-settings.test.ts.
 */
import { describe, expect, it, beforeAll } from "vitest";
import { Client } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;
const BASE = (process.env.RBAC_BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

const DEFAULTS = { enabled: true, replies: true, acknowledgements: true, csat: true, agentNotifications: false };

async function invite(owner: Client, input: { name: string; email: string; roleKey: string; scopeType: string }) {
  const res = await owner.post("/api/agents/invite", {
    name: input.name,
    email: input.email,
    roleKey: input.roleKey,
    scopeType: input.scopeType,
  });
  if (res.status !== 201 || !res.body?.link) throw new Error(`Invite failed (${res.status}): ${JSON.stringify(res.body)}`);
  const token = String(res.body.link).split("/invite/")[1];
  const client = new Client(input.name, BASE);
  const accept = await client.post(`/api/invite/${token}`, { name: input.name, password: PASSWORD });
  if (accept.status !== 201) throw new Error(`Invite accept failed (${accept.status}): ${JSON.stringify(accept.body)}`);
  await client.login(input.email, PASSWORD);
  return client;
}

run("workspace email settings (live server)", () => {
  const S: Record<string, any> = {};

  beforeAll(async () => {
    S.owner = new Client("email-owner", BASE);
    const signup = await S.owner.post("/api/auth/signup", {
      company: `Email Settings ${suffix}`,
      name: "Email Owner",
      email: email("owner"),
      password: PASSWORD,
    });
    expect(signup.status).toBe(201);
    await S.owner.login(email("owner"), PASSWORD);
    S.ownerEmail = email("owner");

    S.agent = await invite(S.owner, { name: "Email Agent", email: email("agent"), roleKey: "agent", scopeType: "tenant" });
    S.auditor = await invite(S.owner, { name: "Email Auditor", email: email("auditor"), roleKey: "auditor", scopeType: "tenant" });

    S.other = new Client("email-other", BASE);
    const signupB = await S.other.post("/api/auth/signup", {
      company: `Other Email ${suffix}`,
      name: "Other Owner",
      email: email("other"),
      password: PASSWORD,
    });
    expect(signupB.status).toBe(201);
    await S.other.login(email("other"), PASSWORD);
  });

  it("enforces permissions: only tenant-scoped settings.manage can change or test email", async () => {
    expect((await S.agent.get("/api/settings")).status).toBe(403);
    expect((await S.agent.patch("/api/settings", { email: { fromName: "Nope" } })).status).toBe(403);
    expect((await S.agent.post("/api/settings/test-email", {})).status).toBe(403);

    // Auditor can view workspace settings but cannot change or send.
    expect((await S.auditor.get("/api/settings")).status).toBe(200);
    expect((await S.auditor.patch("/api/settings", { email: { fromName: "Nope" } })).status).toBe(403);
    expect((await S.auditor.post("/api/settings/test-email", {})).status).toBe(403);
  });

  it("returns email defaults on a fresh workspace without leaking another tenant", async () => {
    const res = await S.owner.get("/api/settings");
    expect(res.status).toBe(200);
    expect(res.body.settings.email).toEqual({ notifications: DEFAULTS });
    expect(res.body.settings.portal?.supportEmail ?? "").toBe("");

    const other = await S.other.get("/api/settings");
    expect(other.status).toBe(200);
    expect(other.body.settings.email).toEqual({ notifications: DEFAULTS });
  });

  it("validates sender, support email and notification switches", async () => {
    expect((await S.owner.patch("/api/settings", { email: { fromEmail: "not-an-email" } })).status).toBe(400);
    expect((await S.owner.patch("/api/settings", { email: { fromName: "x".repeat(121) } })).status).toBe(400);
    expect(
      (await S.owner.patch("/api/settings", { email: { notifications: { replies: "yes" } } })).status
    ).toBe(400);
    expect((await S.owner.patch("/api/settings", { portal: { supportEmail: "nope" } })).status).toBe(400);
  });

  it("saves sender identity, support email and notification switches, normalised and audited", async () => {
    const saved = await S.owner.patch("/api/settings", {
      email: {
        fromName: "  Naija Help  ",
        fromEmail: " Help@Naija.NG ",
        notifications: { csat: false, agentNotifications: true },
      },
      portal: { supportEmail: "support@naija.ng" },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.ok).toBe(true);
    expect(saved.body.email).toEqual({
      fromName: "Naija Help",
      fromEmail: "help@naija.ng",
      notifications: { enabled: true, replies: true, acknowledgements: true, csat: false, agentNotifications: true },
    });

    const fetched = await S.owner.get("/api/settings");
    expect(fetched.status).toBe(200);
    expect(fetched.body.settings.email).toEqual(saved.body.email);
    expect(fetched.body.settings.portal.supportEmail).toBe("support@naija.ng");

    // Another tenant is unaffected.
    const other = await S.other.get("/api/settings");
    expect(other.body.settings.email).toEqual({ notifications: DEFAULTS });

    const audit = await S.owner.get("/api/org/audit?limit=50");
    expect(audit.status).toBe(200);
    const entry = (audit.body.entries ?? []).find((e: any) => e.action === "settings.email.updated");
    expect(entry).toBeTruthy();
    expect(entry.details?.email?.fromEmail).toBe("help@naija.ng");
    expect(entry.details?.email?.notifications?.csat).toBe(false);
  });

  it("merges partial notification updates and supports clearing sender fields and support email", async () => {
    const partial = await S.owner.patch("/api/settings", { email: { notifications: { enabled: false } } });
    expect(partial.status).toBe(200);
    expect(partial.body.email.fromName).toBe("Naija Help");
    expect(partial.body.email.fromEmail).toBe("help@naija.ng");
    expect(partial.body.email.notifications).toEqual({
      enabled: false,
      replies: true,
      acknowledgements: true,
      csat: false,
      agentNotifications: true,
    });

    const cleared = await S.owner.patch("/api/settings", {
      email: { fromName: "   ", fromEmail: "" },
      portal: { supportEmail: "" },
    });
    expect(cleared.status).toBe(200);
    expect(cleared.body.email.fromName).toBeUndefined();
    expect(cleared.body.email.fromEmail).toBeUndefined();
    expect(cleared.body.email.notifications.enabled).toBe(false);

    const fetched = await S.owner.get("/api/settings");
    expect(fetched.body.settings.portal.supportEmail).toBe("");
  });

  it("sends a test email to the signed-in admin even when notifications are off, and audits it", async () => {
    const res = await S.owner.post("/api/settings/test-email", {});
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.to).toBe(S.ownerEmail);
    expect(["stub", "sent"]).toContain(res.body.status);
    expect(res.body.provider).toBeTruthy();

    const audit = await S.owner.get("/api/org/audit?limit=50");
    const entry = (audit.body.entries ?? []).find((e: any) => e.action === "settings.email_tested");
    expect(entry).toBeTruthy();
    expect(entry.details?.to).toBe(S.ownerEmail);
    expect(entry.details?.status).toBe(res.body.status);
  });

  it("keeps transactional invite email working when notifications are off", async () => {
    // The workspace above has notifications.enabled = false; the invite route
    // still sends (kind "invite") and returns the link in stub mode.
    const invited = await S.owner.post("/api/agents/invite", {
      name: "New Teammate",
      email: email("teammate"),
      roleKey: "agent",
      scopeType: "tenant",
    });
    expect(invited.status).toBe(201);
    expect(invited.body.emailStatus).toBe("stub");
    expect(typeof invited.body.link).toBe("string");
  });
});
