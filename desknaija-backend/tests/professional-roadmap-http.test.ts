/**
 * Professional helpdesk roadmap - editable statuses, companies, web forms,
 * guided chat flows, widget localisation, answer bot, split and presence
 * (live server, opt-in).
 *
 * Run with a production server + local database:
 *   RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001 npx vitest run tests/professional-roadmap-http.test.ts
 */
import { beforeAll, describe, expect, it } from "vitest";
import { Client } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;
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

run("Professional helpdesk roadmap (live server)", () => {
  const S: Record<string, any> = {};

  beforeAll(async () => {
    S.owner = await signup("hdrowner");
    S.agent = await invite(S.owner, { name: "HD Agent", email: email("hdagent"), roleKey: "agent", scopeType: "tenant" });
    S.auditor = await invite(S.owner, { name: "HD Auditor", email: email("hdauditor"), roleKey: "auditor", scopeType: "tenant" });
    S.ownerB = await signup("hdownerb");
    const settings = await S.owner.get("/api/settings");
    S.tenantSlug = settings.body.slug;
    S.ticket = await createTicket(S.owner, `HD ticket ${suffix}`);
  });

  // ------------------------------------------------------- editable statuses
  it("exposes the built-in status catalogue and gates writes", async () => {
    const list = await S.agent.get("/api/ticket-statuses");
    expect(list.status).toBe(200);
    const keys = list.body.statuses.map((s: any) => s.key);
    expect(keys).toEqual(expect.arrayContaining(["open", "pending", "resolved", "closed"]));
    expect(list.body.statuses.find((s: any) => s.key === "open").isDefault).toBe(true);

    expect((await S.agent.post("/api/manage/ticket-statuses", { label: "Nope" })).status).toBe(403);
    expect((await S.auditor.post("/api/manage/ticket-statuses", { label: "Nope" })).status).toBe(403);

    const created = await S.owner.post("/api/manage/ticket-statuses", {
      label: "Awaiting parts",
      stage: "open",
      color: "#8b5cf6",
    });
    expect(created.status).toBe(201);
    expect(created.body.status.key).toBe("awaiting_parts");
    expect(created.body.status.stage).toBe("open");
    S.customStatus = created.body.status;

    expect((await S.owner.post("/api/manage/ticket-statuses", { label: "Awaiting parts" })).status).toBe(409);
    expect((await S.owner.post("/api/manage/ticket-statuses", { label: "x", color: "purple" })).status).toBe(400);

    const renamed = await S.owner.patch(`/api/manage/ticket-statuses/${S.customStatus.id}`, { label: "Waiting on parts", color: "#0ea5e9" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.status.label).toBe("Waiting on parts");

    // Another workspace never sees this tenant's custom statuses.
    const other = await S.ownerB.get("/api/ticket-statuses");
    expect(other.body.statuses.map((s: any) => s.key)).not.toContain("awaiting_parts");
  });

  it("assigns custom statuses to tickets and validates keys", async () => {
    const patched = await S.owner.patch(`/api/tickets/${S.ticket.id}`, { status: "awaiting_parts" });
    expect(patched.status).toBe(200);
    expect(patched.body.ticket.status).toBe("awaiting_parts");

    expect((await S.owner.patch(`/api/tickets/${S.ticket.id}`, { status: "not_a_status" })).status).toBe(400);

    // Deactivating hides it from pickers but existing tickets keep their key.
    const off = await S.owner.patch(`/api/manage/ticket-statuses/${S.customStatus.id}`, { isActive: false });
    expect(off.status).toBe(200);
    expect((await S.owner.patch(`/api/tickets/${S.ticket.id}`, { status: "awaiting_parts" })).status).toBe(400);
    await S.owner.patch(`/api/manage/ticket-statuses/${S.customStatus.id}`, { isActive: true });

    // The default status drives new tickets.
    await S.owner.patch(`/api/manage/ticket-statuses/${S.customStatus.id}`, { isDefault: true });
    const fresh = await createTicket(S.owner, `HD default status ${suffix}`);
    expect(fresh.number).toBeGreaterThan(0);
    const detail = await S.owner.get(`/api/tickets/${fresh.id}`);
    expect(detail.body.ticket.status).toBe("awaiting_parts");
    // Restore the built-in default for later assertions.
    const open = (await S.owner.get("/api/ticket-statuses")).body.statuses.find((s: any) => s.key === "open");
    await S.owner.patch(`/api/manage/ticket-statuses/${open.id}`, { isDefault: true });
  });

  // ---------------------------------------------------------------- companies
  it("manages B2B companies with RBAC and tenant isolation", async () => {
    expect((await S.auditor.post("/api/companies", { name: "Nope Co" })).status).toBe(403);
    expect((await S.agent.get("/api/companies")).status).toBe(200);

    const created = await S.owner.post("/api/companies", {
      name: `Acme ${suffix}`,
      domain: "acme.example",
      industry: "Fintech",
      email: `hello.${suffix}@acme.example`,
    });
    expect(created.status).toBe(201);
    expect(created.body.company.name).toBe(`Acme ${suffix}`);
    S.company = created.body.company;

    expect((await S.owner.post("/api/companies", { name: `Acme ${suffix}` })).status).toBe(409);
    expect((await S.owner.post("/api/companies", { name: "A" })).status).toBe(400);

    const updated = await S.owner.patch(`/api/companies/${S.company.id}`, { city: "Lagos", isActive: true });
    expect(updated.status).toBe(200);
    expect(updated.body.company.city).toBe("Lagos");

    // Tenant isolation: another workspace cannot read or write this company.
    expect((await S.ownerB.get(`/api/companies/${S.company.id}`)).status).toBe(404);
    expect((await S.ownerB.patch(`/api/companies/${S.company.id}`, { name: "Hijacked" })).status).toBe(404);
    expect((await S.ownerB.get("/api/companies")).body.companies).toHaveLength(0);
  });

  it("links customer contacts to companies", async () => {
    const customerEmail = `contact.${suffix}@example.test`;
    const created = await S.owner.post("/api/customers", {
      name: "Linked Contact",
      email: customerEmail,
      companyId: S.company.id,
    });
    expect(created.status).toBe(201);
    expect(created.body.customer.companyId).toBe(S.company.id);
    expect(created.body.customer.company).toBe(S.company.name);

    const detail = await S.owner.get(`/api/customers/${created.body.customer.id}`);
    expect(detail.body.customer.companyId).toBe(S.company.id);

    const unlinked = await S.owner.patch(`/api/customers/${created.body.customer.id}`, { companyId: null });
    expect(unlinked.status).toBe(200);

    expect((await S.owner.post("/api/customers", { name: "Bad Link", email: `bad.${suffix}@example.test`, companyId: "00000000-0000-0000-0000-000000000000" })).status).toBe(400);
  });

  // --------------------------------------------------------------- web forms
  it("builds a web form, validates it and accepts public submissions", async () => {
    expect((await S.agent.post("/api/manage/forms", { name: "Nope", fields: [] })).status).toBe(403);

    expect((await S.owner.post("/api/manage/forms", { name: "Broken", fields: [] })).status).toBe(400);
    expect((await S.owner.post("/api/manage/forms", { name: "Bad select", fields: [{ label: "Topic", type: "select" }] })).status).toBe(400);

    const created = await S.owner.post("/api/manage/forms", {
      name: `Intake ${suffix}`,
      fields: [
        { label: "Your name", type: "text", required: true },
        { label: "Email", type: "email", required: true },
        { label: "Subject", type: "text", required: true },
        { label: "Message", type: "textarea" },
      ],
      settings: { successMessage: "Thanks!", tags: ["web-form"] },
    });
    expect(created.status).toBe(201);
    const slug = created.body.form.slug as string;
    expect(slug.length).toBeGreaterThan(2);
    S.formSlug = slug;

    // Public definition is readable without a session.
    const anon = new Client("anon");
    const publicForm = await anon.get(`/api/forms/${slug}?tenant=${encodeURIComponent(S.tenantSlug)}`);
    expect(publicForm.status).toBe(200);
    expect(publicForm.body.form.fields.map((f: any) => f.key)).toEqual(["your_name", "email", "subject", "message"]);
    expect(publicForm.body.workspace.slug).toBe(S.tenantSlug);

    // Validation + honeypot.
    const missing = await anon.post(`/api/forms/${slug}?tenant=${encodeURIComponent(S.tenantSlug)}`, { email: "x" });
    expect(missing.status).toBe(400);
    const badEmail = await anon.post(`/api/forms/${slug}?tenant=${encodeURIComponent(S.tenantSlug)}`, {
      your_name: "Visitor", email: "not-an-email", subject: "Hi",
    });
    expect(badEmail.status).toBe(400);
    const bot = await anon.post(`/api/forms/${slug}?tenant=${encodeURIComponent(S.tenantSlug)}`, {
      your_name: "Bot", email: `bot.${suffix}@example.test`, subject: "Spam", website_url: "https://spam.example",
    });
    expect(bot.status).toBe(400);

    const submission = await anon.post(`/api/forms/${slug}?tenant=${encodeURIComponent(S.tenantSlug)}`, {
      your_name: "Website Visitor",
      email: `visitor.${suffix}@example.test`,
      subject: `Form request ${suffix}`,
      message: "Please help me with onboarding.",
    });
    expect(submission.status).toBe(201);
    expect(submission.body.ticketNumber).toBeGreaterThan(0);
    expect(submission.body.successMessage).toBe("Thanks!");

    const list = await S.owner.get("/api/manage/forms");
    const stored = list.body.forms.find((f: any) => f.slug === slug);
    expect(stored.submissionCount).toBe(1);

    const tickets = await S.owner.get("/api/tickets?queue=all");
    expect(tickets.body.tickets.some((t: any) => t.ticket.number === submission.body.ticketNumber)).toBe(true);

    // Inactive forms disappear from the public endpoint.
    await S.owner.patch(`/api/manage/forms/${stored.id}`, { isActive: false });
    expect((await anon.get(`/api/forms/${slug}?tenant=${encodeURIComponent(S.tenantSlug)}`)).status).toBe(404);
  });

  // ------------------------------------------------------------- chat flows
  it("manages guided chat flows and serves them to the widget", async () => {
    expect((await S.agent.post("/api/manage/chat-flows", { name: "Nope", nodes: [] })).status).toBe(403);
    expect((await S.owner.post("/api/manage/chat-flows", { name: "Broken", nodes: [] })).status).toBe(400);
    expect((await S.owner.post("/api/manage/chat-flows", { name: "Broken link", nodes: [{ id: "a", message: "hi", options: [{ label: "x", next: "missing" }] }] })).status).toBe(400);

    const created = await S.owner.post("/api/manage/chat-flows", {
      name: `Billing help ${suffix}`,
      description: "Billing and invoice questions",
      welcomeMessage: "Hi! What would you like to know?",
      nodes: [
        { id: "start", message: "Choose a topic", options: [{ label: "Invoices", next: "invoices" }, { label: "Agent", action: "handoff" }] },
        { id: "invoices", message: "Invoices are issued monthly.", terminal: true, handoff: true },
      ],
    });
    expect(created.status).toBe(201);
    expect(created.body.flow.nodes).toHaveLength(2);
    S.flowId = created.body.flow.id;

    expect((await S.agent.get("/api/manage/chat-flows")).status).toBe(200);
    const updated = await S.owner.patch(`/api/manage/chat-flows/${S.flowId}`, { description: "Updated" });
    expect(updated.status).toBe(200);
    expect(updated.body.flow.description).toBe("Updated");

    // The widget config exposes active flows + localisation.
    const anon = new Client("anon");
    const config = await anon.get(`/api/chat/widget/config?tenant=${encodeURIComponent(S.tenantSlug)}`);
    expect(config.status).toBe(200);
    expect(config.body.config.flows.map((f: any) => f.id)).toContain(S.flowId);
    expect(config.body.config.strings.greeting).toBe("Hi! How can we help?");
    expect(config.body.config.locale).toBe("en");

    // Locales outside the tenant's enabled list fall back to the default.
    const disabled = await anon.get(`/api/chat/widget/config?tenant=${encodeURIComponent(S.tenantSlug)}&lang=fr`);
    expect(disabled.body.config.locale).toBe("en");

    const enabled = await S.owner.patch("/api/settings", { widget: { defaultLocale: "en", enabledLocales: ["en", "fr"] } });
    expect(enabled.status).toBe(200);
    const french = await anon.get(`/api/chat/widget/config?tenant=${encodeURIComponent(S.tenantSlug)}&lang=fr`);
    expect(french.body.config.locale).toBe("fr");
    expect(french.body.config.strings.greeting).toBe("Bonjour ! Comment pouvons-nous vous aider ?");

    const rtl = await anon.get(`/api/chat/widget/config?tenant=${encodeURIComponent(S.tenantSlug)}&lang=ar`);
    expect(rtl.body.config.dir).toBe("ltr"); // Arabic is not enabled for this workspace.

    expect((await S.owner.del(`/api/manage/chat-flows/${S.flowId}`)).status).toBe(200);
    expect((await anon.get(`/api/chat/widget/config?tenant=${encodeURIComponent(S.tenantSlug)}`)).body.config.flows).toHaveLength(0);
  });

  // ------------------------------------------------------------- answer bot
  it("answers from the knowledge base with handoff suggestions", async () => {
    const anon = new Client("anon");
    expect((await anon.post(`/api/chat/widget/bot?tenant=${encodeURIComponent(S.tenantSlug)}`, {})).status).toBe(400);
    expect((await anon.post(`/api/chat/widget/bot?tenant=${encodeURIComponent(S.tenantSlug)}`, { message: "   " })).status).toBe(400);
    expect((await anon.post("/api/chat/widget/bot?tenant=does-not-exist", { message: "hello" })).status).toBe(400);

    const res = await anon.post(`/api/chat/widget/bot?tenant=${encodeURIComponent(S.tenantSlug)}`, {
      message: "how do I reset my password",
    });
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty("matched");
    expect(res.body.suggestHandoff).toBe(true);
    // No published articles in a fresh workspace, so nothing matches.
    expect(res.body.matched).toBe(false);
    expect(Array.isArray(res.body.sources)).toBe(true);
  });

  // ------------------------------------------------ split + presence + i18n
  it("splits a message into a linked child ticket", async () => {
    const reply = await S.owner.post(`/api/tickets/${S.ticket.id}`, { body: "First reply for the split test." });
    expect(reply.status).toBe(201);
    const messageId = reply.body.message.id;

    const bad = await S.owner.post(`/api/tickets/${S.ticket.id}/split`, { messageId: "not-a-uuid" });
    expect(bad.status).toBe(400);

    const split = await S.owner.post(`/api/tickets/${S.ticket.id}/split`, { messageId, subject: `Split ${suffix}` });
    expect(split.status).toBe(201);
    expect(split.body.ticket.number).toBeGreaterThan(0);
    const child = await S.owner.get(`/api/tickets/${split.body.ticket.id}`);
    expect(child.body.ticket.parentTicketId).toBe(S.ticket.id);
    expect(child.body.messages.some((m: any) => m.body === "First reply for the split test.")).toBe(true);

    // Messages outside this ticket cannot be split out of it.
    expect((await S.owner.post(`/api/tickets/${S.ticket.id}/split`, { messageId: "00000000-0000-0000-0000-000000000001" })).status).toBe(404);
  });

  it("tracks agent collision presence on a ticket", async () => {
    const beat = await S.agent.post(`/api/tickets/${S.ticket.id}/presence`, { replying: true });
    expect(beat.status).toBe(200);
    expect(beat.body.peers).toHaveLength(0); // the caller is excluded from their own view

    const seen = await S.owner.get(`/api/tickets/${S.ticket.id}/presence`);
    expect(seen.status).toBe(200);
    expect(seen.body.peers).toHaveLength(1);
    expect(seen.body.peers[0].name).toBe("HD Agent");
    expect(seen.body.peers[0].replying).toBe(true);

    const left = await S.agent.post(`/api/tickets/${S.ticket.id}/presence`, { leave: true });
    expect(left.status).toBe(200);
    const after = await S.owner.get(`/api/tickets/${S.ticket.id}/presence`);
    expect(after.body.peers).toHaveLength(0);
  });

  it("saves widget language settings through the settings API", async () => {
    const patched = await S.owner.patch("/api/settings", {
      widget: {
        defaultLocale: "en",
        enabledLocales: ["en", "fr", "yo"],
        translations: { fr: { title: "Assistance HD" } },
      },
    });
    expect(patched.status).toBe(200);
    expect((await S.owner.patch("/api/settings", { widget: { enabledLocales: "en" } })).status).toBe(400);
    expect((await S.owner.patch("/api/settings", { widget: { defaultLocale: 42 } })).status).toBe(400);

    const anon = new Client("anon");
    const config = await anon.get(`/api/chat/widget/config?tenant=${encodeURIComponent(S.tenantSlug)}&lang=fr`);
    expect(config.body.config.strings.title).toBe("Assistance HD");
    const yo = await anon.get(`/api/chat/widget/config?tenant=${encodeURIComponent(S.tenantSlug)}`);
    expect(yo.body.config.enabledLocales).toEqual(expect.arrayContaining(["en", "fr", "yo"]));
  });
});
