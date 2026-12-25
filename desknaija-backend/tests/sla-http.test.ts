/**
 * Phase 1a — SLA monitor HTTP integration test.
 *
 * Opt-in: requires a running dev server with `CRON_SECRET` set and the local
 * database. Run with `RBAC_E2E=1 npx vitest run tests/sla-http.test.ts`.
 *
 * The test creates a fresh tenant (signup enables `slaMonitor`), installs a
 * 1-minute/1-minute wall-clock SLA policy, and waits out the windows for real:
 *
 *   t≈45–60s → first-response and resolution at-risk warnings fire (75% gone)
 *   t>60s    → both windows breach, escalate to the manager tier and run the
 *              `sla.breached` automation (adds a tag)
 *   re-run   → nothing fires again (the sla_alerts ledger is idempotent)
 *
 * Using equal 1-minute windows means no later alert threshold exists after the
 * breach, so the idempotency re-run is insensitive to wall-clock timing.
 */
import { describe, expect, it, beforeAll } from "vitest";
import { Client, sleep } from "./http-client";

const PASSWORD = "password123!";
const CRON_SECRET = process.env.CRON_SECRET || "local-dev-cron-secret-9f2e41";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;

const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

run("Phase 1a SLA monitor (live server)", () => {
  const S: Record<string, any> = {};

  beforeAll(async () => {
    S.owner = new Client("sla-owner");
    const signup = await S.owner.post("/api/auth/signup", {
      company: `SLA Timing ${suffix}`,
      name: "SLA Owner",
      email: email("sla-owner"),
      password: PASSWORD,
    });
    expect(signup.status).toBe(201);
    const session = await S.owner.login(email("sla-owner"), PASSWORD);
    S.tenantId = session.user.tenantId as string;
    S.ownerId = session.user.id as string;

    // Wall-clock SLA: 1 minute to first response and resolution.
    // businessHoursOnly=false keeps the deadlines inside the test window
    // regardless of the time of day the suite runs.
    const policy = await S.owner.post("/api/manage/sla-policies", {
      name: "Flash 1min",
      firstResponseMinutes: 1,
      resolutionMinutes: 1,
      businessHoursOnly: false,
      pauseOnPending: false,
      isDefault: true,
    });
    expect(policy.status).toBe(201);

    // Automation: tag anything that breaches SLA (runs on sla.breached).
    const rule = await S.owner.post("/api/manage/automation-rules", {
      name: "Tag breaches",
      event: "sla.breached",
      conditions: [],
      actions: [{ type: "add_tag", value: "sla-breach" }],
      active: true,
    });
    expect(rule.status).toBe(201);

    const ticket = await S.owner.post("/api/tickets", {
      subject: "SLA timing probe",
      body: "This ticket exists to verify SLA warning and breach timing.",
      assigneeId: S.ownerId,
    });
    expect(ticket.status).toBe(201);
    S.ticketId = ticket.body.ticket.id;
    // Anchor every wait to the ticket's own creation time so response latency
    // and machine load cannot drift the probe out of the 45s-60s window.
    S.createdAtMs = Date.parse(ticket.body.ticket.createdAt);
    expect(Number.isFinite(S.createdAtMs)).toBe(true);

    // Warm the cron route (Next dev compiles it on first hit) so compilation
    // time cannot eat into the 12-second at-risk window below.
    const warm = await runCron();
    expect(warm.alertsFired).toBe(0);
  });

  async function runCron() {
    const res = await S.owner.raw("/api/cron/sla", { method: "POST", headers: { "x-cron-secret": CRON_SECRET } });
    expect(res.status).toBe(200);
    return res.body.results[S.tenantId];
  }

  /** Sleep until `offsetMs` after the ticket was created (polling, never overshoots much). */
  async function sleepUntil(offsetMs: number) {
    const target = S.createdAtMs + offsetMs;
    while (Date.now() < target) {
      await sleep(Math.min(1000, target - Date.now()));
    }
  }

  /** True once a notification whose title contains `needle` exists for the owner. */
  async function hasNotification(needle: string): Promise<boolean> {
    const notes = await S.owner.get("/api/notifications");
    return (notes.body.items ?? []).some((n: any) => String(n.title ?? "").includes(needle));
  }

  it("fires the at-risk warning once 75% of the first-response window is gone", async () => {
    // deadline = created + 60s; at-risk fires at 45s elapsed. Sweep the
    // 44s-58s window so a single slow or early cron cannot miss the warning
    // (and so we never drift into the 60s breach and mask it).
    await sleepUntil(44_000);
    await runCron();
    for (let attempt = 0; attempt < 7; attempt++) {
      if (await hasNotification("SLA at risk")) break;
      await sleep(2000);
      await runCron();
    }
    expect(await hasNotification("SLA at risk")).toBe(true);

    const t = await S.owner.get(`/api/tickets/${S.ticketId}`);
    expect(t.body.ticket.slaStatus).toBe("at_risk");
  });

  it("breaches, escalates to managers, runs the automation and stays idempotent", async () => {
    // Both deadlines passed at 60s; sweep from 62s so the breach alerts are
    // unambiguously due and still before any later threshold.
    await sleepUntil(62_000);
    await runCron();
    for (let attempt = 0; attempt < 5; attempt++) {
      if (await hasNotification("SLA breached")) break;
      await sleep(2000);
      await runCron();
    }
    const notes = await S.owner.get("/api/notifications");
    expect(notes.body.items.some((n: any) => n.title.includes("SLA breached"))).toBe(true);

    const t = await S.owner.get(`/api/tickets/${S.ticketId}`);
    expect(t.body.ticket.slaStatus).toBe("breached");
    // The sla.breached automation tagged the ticket.
    expect(t.body.ticket.tags).toContain("sla-breach");

    // Idempotency: an immediate re-run must not re-announce anything.
    const again = await runCron();
    expect(again.alertsFired).toBe(0);
    const notes2 = await S.owner.get("/api/notifications");
    const breachedCount = (body: any) => body.items.filter((n: any) => n.title.includes("SLA breached")).length;
    expect(breachedCount(notes2.body)).toBe(breachedCount(notes.body));
  });

  it("refuses the cron endpoint without the secret or a platform session", async () => {
    const anon = new Client("anon");
    const res = await anon.raw("/api/cron/sla", { method: "POST" });
    expect(res.status).toBe(401);
  });
});
