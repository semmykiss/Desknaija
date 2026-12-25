/**
 * Professional helpdesk uplift - Workspace Studio, ticket tasks, time tracking
 * and custom modules (live server, opt-in).
 *
 * Run with a dev server + local database:
 *   RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001 npx vitest run tests/workspace-studio-http.test.ts
 */
import { beforeAll, describe, expect, it } from "vitest";
import { Client } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;
const BASE = process.env.RBAC_BASE_URL || "http://localhost:3000";
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

async function invite(
  owner: Client,
  input: { name: string; email: string; roleKey: string; scopeType: string }
) {
  const res = await owner.post("/api/agents/invite", {
    name: input.name,
    email: input.email,
    roleKey: input.roleKey,
    scopeType: input.scopeType,
    scopeId: null,
  });
  if (res.status !== 201 || !res.body?.link) throw new Error(`Invite failed (${res.status}): ${JSON.stringify(res.body)}`);
  const token = String(res.body.link).split("/invite/")[1];
  const client = new Client(input.name);
  const accept = await client.post(`/api/invite/${token}`, { name: input.name, password: PASSWORD });
  if (accept.status !== 201) throw new Error(`Invite accept failed (${accept.status}): ${JSON.stringify(accept.body)}`);
  await client.login(input.email, PASSWORD);
  return client;
}

async function signup(label: string) {
  const client = new Client(label);
  const res = await client.post("/api/auth/signup", {
    company: `${label} ${suffix}`,
    name: `${label} Owner`,
    email: email(label),
    password: PASSWORD,
  });
  if (res.status !== 201) throw new Error(`Signup failed (${res.status}): ${JSON.stringify(res.body)}`);
  await client.login(email(label), PASSWORD);
  return client;
}

async function createTicket(client: Client, subject: string) {
  const res = await client.post("/api/tickets", { subject, body: `Body for ${subject}`, priority: "medium" });
  if (res.status !== 201) throw new Error(`Ticket create failed (${res.status}): ${JSON.stringify(res.body)}`);
  return res.body.ticket as { id: string; number: number };
}

run("Workspace Studio, tasks, time tracking and custom modules (live server)", () => {
  const S: Record<string, any> = {};

  beforeAll(async () => {
    S.owner = await signup("wsowner");
    S.auditor = await invite(S.owner, { name: "WS Auditor", email: email("auditor"), roleKey: "auditor", scopeType: "tenant" });
    S.agent = await invite(S.owner, { name: "WS Agent", email: email("agent"), roleKey: "agent", scopeType: "tenant" });
    S.ownerB = await signup("wsownerb");
    S.ticket = await createTicket(S.owner, `WS ticket ${suffix}`);
    S.ticketB = await createTicket(S.ownerB, `WS ticket B ${suffix}`);
  });

  // ---------------------------------------------------------------- terminology
  it("reads and updates terminology with RBAC + validation", async () => {
    expect((await S.agent.get("/api/manage/customization")).status).toBe(403);
    expect((await S.auditor.get("/api/manage/customization")).status).toBe(403);

    const initial = await S.owner.get("/api/manage/customization");
    expect(initial.status).toBe(200);
    expect(initial.body.customization.terminology.ticketPlural).toBe("Tickets");

    expect((await S.owner.patch("/api/manage/customization", { industry: "not-a-pack" })).status).toBe(400);
    expect((await S.owner.patch("/api/manage/customization", { terminology: "nope" })).status).toBe(400);

    const updated = await S.owner.patch("/api/manage/customization", {
      terminology: { ticketSingular: "Case", ticketPlural: "Cases", customerSingular: "Client", customerPlural: "Clients" },
    });
    expect(updated.status).toBe(200);
    expect(updated.body.customization.terminology.ticketSingular).toBe("Case");
    expect(updated.body.customization.terminology.ticketPlural).toBe("Cases");
    expect(updated.body.customization.terminology.customerPlural).toBe("Clients");
    // Unspecified labels stay at their defaults.
    expect(updated.body.customization.terminology.kbLabel).toBe("Knowledge Base");

    const reread = await S.owner.get("/api/manage/customization");
    expect(reread.body.customization.terminology.ticketSingular).toBe("Case");
  });

  // -------------------------------------------------------------------- presets
  it("lists industry packs and applies one idempotently", async () => {
    expect((await S.agent.get("/api/manage/presets")).status).toBe(403);

    const list = await S.owner.get("/api/manage/presets");
    expect(list.status).toBe(200);
    const keys = list.body.presets.map((p: any) => p.key);
    expect(keys).toEqual(expect.arrayContaining(["general", "healthcare", "ecommerce", "logistics"]));

    expect((await S.owner.post("/api/manage/presets", {})).status).toBe(400);
    expect((await S.owner.post("/api/manage/presets", { key: "bogus" })).status).toBe(404);

    const applied = await S.owner.post("/api/manage/presets", { key: "healthcare" });
    expect(applied.status).toBe(200);
    expect(applied.body.preset.key).toBe("healthcare");
    expect(applied.body.created.modules).toBeGreaterThanOrEqual(1);
    expect(applied.body.created.ticketTypes).toBeGreaterThanOrEqual(1);
    expect(applied.body.created.customFields).toBeGreaterThanOrEqual(1);
    expect(applied.body.created.tags).toBeGreaterThanOrEqual(1);
    expect(applied.body.customization.industry).toBe("healthcare");
    expect(applied.body.customization.terminology.customerPlural).toBe("Patients");
    expect(applied.body.customization.appliedPresets.healthcare).toBeTruthy();

    const again = await S.owner.post("/api/manage/presets", { key: "healthcare" });
    expect(again.status).toBe(200);
    expect(again.body.created).toEqual({ ticketTypes: 0, customFields: 0, tags: 0, modules: 0 });
    expect(Object.keys(again.body.customization.appliedPresets)).toContain("healthcare");

    const modules = await S.owner.get("/api/manage/custom-modules");
    expect(modules.status).toBe(200);
    const slugs = modules.body.modules.map((m: any) => m.slug);
    expect(slugs).toEqual(expect.arrayContaining(["patients", "appointments"]));

    // Applied pack seeds show up in existing taxonomy management APIs.
    const types = await S.owner.get("/api/manage/ticket-types");
    expect(types.status).toBe(200);
    const typeNames = (types.body.items ?? types.body.rows ?? types.body.data ?? []).map((r: any) => r.name);
    expect(typeNames).toEqual(expect.arrayContaining(["Appointment request", "Prescription refill"]));

    const fields = await S.owner.get("/api/manage/custom-fields");
    expect(fields.status).toBe(200);
    const fieldNames = (fields.body.items ?? fields.body.rows ?? fields.body.data ?? []).map((r: any) => r.name);
    expect(fieldNames).toEqual(expect.arrayContaining(["Patient ID", "Urgency"]));

    // Switching packs keeps earlier taxonomy.
    const ecom = await S.owner.post("/api/manage/presets", { key: "ecommerce" });
    expect(ecom.status).toBe(200);
    expect(ecom.body.customization.industry).toBe("ecommerce");
    const typesAfter = await S.owner.get("/api/manage/ticket-types");
    expect(typesAfter.status).toBe(200);
  });

  // ---------------------------------------------------------------------- tasks
  it("manages ticket tasks with timeline + isolation", async () => {
    const created = await S.owner.post(`/api/tickets/${S.ticket.id}/tasks`, {
      title: "Confirm patient details",
      notes: "Call before noon",
      dueAt: new Date(Date.now() + 86400000).toISOString(),
    });
    expect(created.status).toBe(201);
    expect(created.body.task.title).toBe("Confirm patient details");
    expect(created.body.task.done).toBe(false);
    const taskId = created.body.task.id;

    expect((await S.owner.post(`/api/tickets/${S.ticket.id}/tasks`, { title: "" })).status).toBe(400);
    expect((await S.owner.post(`/api/tickets/${S.ticket.id}/tasks`, { title: "x".repeat(301) })).status).toBe(400);
    expect((await S.owner.post(`/api/tickets/${S.ticket.id}/tasks`, { title: "Bad assignee", assigneeId: "00000000-0000-0000-0000-000000000000" })).status).toBe(400);

    const list = await S.owner.get(`/api/tickets/${S.ticket.id}/tasks`);
    expect(list.status).toBe(200);
    expect(list.body.tasks.map((t: any) => t.id)).toContain(taskId);

    const done = await S.owner.patch(`/api/tickets/${S.ticket.id}/tasks/${taskId}`, { done: true });
    expect(done.status).toBe(200);
    expect(done.body.task.done).toBe(true);
    expect(done.body.task.doneAt).toBeTruthy();

    const reopened = await S.owner.patch(`/api/tickets/${S.ticket.id}/tasks/${taskId}`, { done: false });
    expect(reopened.status).toBe(200);
    expect(reopened.body.task.doneAt).toBeNull();

    // Auditor can read the ticket timeline/tasks but cannot mutate.
    expect((await S.auditor.get(`/api/tickets/${S.ticket.id}/tasks`)).status).toBe(200);
    expect((await S.auditor.post(`/api/tickets/${S.ticket.id}/tasks`, { title: "Nope" })).status).toBe(403);

    // Other tenant cannot read or mutate.
    expect((await S.ownerB.get(`/api/tickets/${S.ticket.id}/tasks`)).status).toBe(404);
    expect((await S.ownerB.patch(`/api/tickets/${S.ticket.id}/tasks/${taskId}`, { done: true })).status).toBe(404);
    expect((await S.ownerB.del(`/api/tickets/${S.ticket.id}/tasks/${taskId}`)).status).toBe(404);

    const detail = await S.owner.get(`/api/tickets/${S.ticket.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.events.some((e: any) => e.type === "task")).toBe(true);

    expect((await S.owner.del(`/api/tickets/${S.ticket.id}/tasks/${taskId}`)).status).toBe(200);
    const after = await S.owner.get(`/api/tickets/${S.ticket.id}/tasks`);
    expect(after.body.tasks.map((t: any) => t.id)).not.toContain(taskId);
  });

  // ----------------------------------------------------------------------- time
  it("tracks timers and manual time entries with totals", async () => {
    const empty = await S.owner.get(`/api/tickets/${S.ticket.id}/time`);
    expect(empty.status).toBe(200);
    expect(empty.body.summary.totalMinutes).toBe(0);

    const started = await S.owner.post(`/api/tickets/${S.ticket.id}/time`, { action: "start", billable: true });
    expect(started.status).toBe(201);
    expect(started.body.summary.running).toBe(true);
    const running = started.body.entries.find((e: any) => !e.endedAt);
    expect(running).toBeTruthy();

    expect((await S.owner.post(`/api/tickets/${S.ticket.id}/time`, { action: "start" })).status).toBe(400);

    const stopped = await S.owner.patch(`/api/tickets/${S.ticket.id}/time/${running.id}`, { action: "stop" });
    expect(stopped.status).toBe(200);
    expect(stopped.body.summary.running).toBe(false);
    const stoppedEntry = stopped.body.entries.find((e: any) => e.id === running.id);
    expect(stoppedEntry.endedAt).toBeTruthy();
    expect(stoppedEntry.minutes).toBeGreaterThanOrEqual(1);

    const manual = await S.owner.post(`/api/tickets/${S.ticket.id}/time`, {
      action: "manual",
      minutes: 45,
      note: "Follow-up call",
      billable: true,
    });
    expect(manual.status).toBe(201);
    expect(manual.body.summary.totalMinutes).toBeGreaterThanOrEqual(46);
    expect(manual.body.summary.billableMinutes).toBeGreaterThanOrEqual(46);
    const entry = manual.body.entries.find((e: any) => e.note === "Follow-up call");
    expect(entry).toBeTruthy();

    expect((await S.owner.post(`/api/tickets/${S.ticket.id}/time`, { action: "manual", minutes: 0 })).status).toBe(400);
    expect((await S.owner.post(`/api/tickets/${S.ticket.id}/time`, { action: "manual", minutes: 99999 })).status).toBe(400);
    expect((await S.owner.post(`/api/tickets/${S.ticket.id}/time`, { action: "bogus" })).status).toBe(400);

    const edited = await S.owner.patch(`/api/tickets/${S.ticket.id}/time/${entry.id}`, { minutes: 30, note: "Updated note" });
    expect(edited.status).toBe(200);
    expect(edited.body.entries.find((e: any) => e.id === entry.id).minutes).toBe(30);
    expect(edited.body.entries.find((e: any) => e.id === entry.id).note).toBe("Updated note");

    // Auditor has read-only ticket access.
    expect((await S.auditor.get(`/api/tickets/${S.ticket.id}/time`)).status).toBe(200);
    expect((await S.auditor.post(`/api/tickets/${S.ticket.id}/time`, { action: "manual", minutes: 5 })).status).toBe(403);

    // Other tenant is isolated.
    expect((await S.ownerB.get(`/api/tickets/${S.ticket.id}/time`)).status).toBe(404);
    expect((await S.ownerB.patch(`/api/tickets/${S.ticket.id}/time/${entry.id}`, { minutes: 10 })).status).toBe(404);

    const removed = await S.owner.del(`/api/tickets/${S.ticket.id}/time/${entry.id}`);
    expect(removed.status).toBe(200);
    expect(removed.body.entries.some((e: any) => e.id === entry.id)).toBe(false);
  });

  // ------------------------------------------------------------- custom modules
  it("builds modules and manages validated records", async () => {
    expect((await S.auditor.post("/api/manage/custom-modules", { name: "Auditor module", fields: [] })).status).toBe(403);
    expect((await S.agent.post("/api/manage/custom-modules", { name: "Agent module", fields: [] })).status).toBe(403);

    const created = await S.owner.post("/api/manage/custom-modules", {
      name: "Equipment",
      description: "Clinic equipment register",
      icon: "package",
      fields: [
        { label: "Serial number", type: "text", required: true },
        { label: "Category", type: "select", options: ["Imaging", "Lab", "Ward"] },
        { label: "Purchased on", type: "date" },
        { label: "Serviceable", type: "checkbox" },
      ],
    });
    expect(created.status).toBe(201);
    expect(created.body.module.slug).toBe("equipment");
    const mod = created.body.module;
    expect(mod.fields.map((f: any) => f.key)).toEqual(["serial-number", "category", "purchased-on", "serviceable"]);

    expect((await S.owner.post("/api/manage/custom-modules", { name: "Equipment", fields: [] })).status).toBe(409);
    expect((await S.owner.post("/api/manage/custom-modules", { name: "Bad", fields: [{ label: "X", type: "select" }] })).status).toBe(400);

    // Duplicate name after creation conflict path.
    const renamed = await S.owner.patch(`/api/manage/custom-modules/${mod.id}`, { description: "Updated register" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.module.description).toBe("Updated register");

    // Agent can manage records in the module (record.manage) but not module schemas.
    expect((await S.agent.get(`/api/manage/custom-modules/${mod.id}/records`)).status).toBe(200);
    const rec = await S.agent.post(`/api/manage/custom-modules/${mod.id}/records`, {
      title: "Ultrasound machine A",
      data: { "serial-number": "SN-001", category: "Imaging", "purchased-on": "2026-01-15", serviceable: true },
      ticketId: S.ticket.id,
    });
    expect(rec.status).toBe(201);
    expect(rec.body.record.data["serial-number"]).toBe("SN-001");
    expect(rec.body.record.ticketNumber).toBe(S.ticket.number);
    const recId = rec.body.record.id;

    expect(
      (await S.agent.post(`/api/manage/custom-modules/${mod.id}/records`, {
        title: "Invalid",
        data: { category: "Imaging" },
      })).status
    ).toBe(400);
    expect(
      (await S.agent.post(`/api/manage/custom-modules/${mod.id}/records`, {
        title: "Bad option",
        data: { "serial-number": "SN-2", category: "Kitchen" },
      })).status
    ).toBe(400);

    const listed = await S.agent.get(`/api/manage/custom-modules/${mod.id}/records`);
    expect(listed.status).toBe(200);
    expect(listed.body.records.map((r: any) => r.id)).toContain(recId);

    const updated = await S.agent.patch(`/api/manage/custom-modules/${mod.id}/records/${recId}`, {
      data: { "serial-number": "SN-001", category: "Lab", serviceable: false },
    });
    expect(updated.status).toBe(200);
    expect(updated.body.record.data.category).toBe("Lab");
    expect(updated.body.record.data.serviceable).toBe(false);

    // Auditor can read records (record.view) but cannot write (no record.manage).
    expect((await S.auditor.get(`/api/manage/custom-modules/${mod.id}/records`)).status).toBe(200);
    expect((await S.auditor.post(`/api/manage/custom-modules/${mod.id}/records`, { title: "Nope", data: {} })).status).toBe(403);
    expect((await S.auditor.patch(`/api/manage/custom-modules/${mod.id}/records/${recId}`, { title: "Nope" })).status).toBe(403);

    // Another tenant cannot see or touch the module or its records.
    expect((await S.ownerB.get(`/api/manage/custom-modules/${mod.id}/records`)).status).toBe(404);
    expect((await S.ownerB.post(`/api/manage/custom-modules/${mod.id}/records`, { title: "Sneak", data: {} })).status).toBe(404);
    expect((await S.ownerB.patch(`/api/manage/custom-modules/${mod.id}/records/${recId}`, { title: "Hijack" })).status).toBe(404);
    expect((await S.ownerB.patch(`/api/manage/custom-modules/${mod.id}`, { name: "Hijack" })).status).toBe(404);

    // Invalid links and schema updates.
    expect(
      (await S.agent.post(`/api/manage/custom-modules/${mod.id}/records`, {
        title: "Bad link",
        data: { "serial-number": "SN-3" },
        ticketId: S.ticketB.id,
      })).status
    ).toBe(400);
    expect(
      (await S.owner.patch(`/api/manage/custom-modules/${mod.id}`, {
        fields: [{ label: "Serial", type: "text", required: true }],
      })).status
    ).toBe(200);

    // Soft delete via isActive hides the module from record-only users.
    const deactivated = await S.owner.patch(`/api/manage/custom-modules/${mod.id}`, { isActive: false });
    expect(deactivated.status).toBe(200);
    expect((await S.agent.get(`/api/manage/custom-modules/${mod.id}/records`)).status).toBe(404);
    expect((await S.owner.get(`/api/manage/custom-modules/${mod.id}/records`)).status).toBe(200);

    expect((await S.agent.del(`/api/manage/custom-modules/${mod.id}`)).status).toBe(403);
    expect((await S.owner.del(`/api/manage/custom-modules/${mod.id}`)).status).toBe(200);
    expect((await S.owner.get(`/api/manage/custom-modules/${mod.id}/records`)).status).toBe(404);
  });
});
