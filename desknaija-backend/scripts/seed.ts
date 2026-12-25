/**
 * Seed script  -  creates a rich demo workspace for DeskNaija.
 * Run: npm run db:seed
 *
 * Demo login: admin@desknaija.demo / password123
 * Other agents: tunde@, ngozi@, chinedu@ (same password)
 */
import { randomBytes } from "crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import bcrypt from "bcryptjs";
import * as schema from "../src/lib/db/schema";
import { DEFAULT_BUSINESS_HOURS, NIGERIAN_HOLIDAYS_2026 } from "../src/lib/settings";
import { PERMISSION_CODES, PERMISSIONS, ROLE_DEFS, SYSTEM_ROLE_KEYS } from "../src/lib/authz/permissions";
import { DEFAULT_TICKET_TYPES } from "../src/lib/services/ticket-fields";
import { formatLicenseKey, rootDomainFromEnv, tenantDomainForSlug } from "../src/lib/platform-engine";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://postgres:postgres@127.0.0.1:5432/desknaija";

const client = postgres(connectionString, { max: 1 });
const db = drizzle(client, { schema });

const tok = () => randomBytes(20).toString("hex");
const H = 3600_000;
const M = 60_000;

async function main() {
  console.log("🌱 Seeding DeskNaija demo workspace…");

  const passwordHash = await bcrypt.hash("password123", 12);
  const now = Date.now();
  const at = (h: number) => new Date(now - h * H);

  // Clean demo tenant if it exists (idempotent  -  cascades to everything else).
  // Audit logs are append-only; the seed reset is an explicit maintenance action.
  await db.execute(sql`select set_config('app.audit_maintenance', 'on', false)`);
  const existing = await db.select().from(schema.tenants).where(eq(schema.tenants.slug, "desknaija-demo"));
  for (const t of existing) await db.delete(schema.tenants).where(eq(schema.tenants.id, t.id));
  await db.execute(sql`select set_config('app.audit_maintenance', 'off', false)`);

  // ----------------------------- Workspace --------------------------------
  const [tenant] = await db
    .insert(schema.tenants)
    .values({
      name: "DeskNaija Demo",
      slug: "desknaija-demo",
      domain: tenantDomainForSlug("desknaija-demo", rootDomainFromEnv()),
      plan: "pro",
      settings: {
        businessHours: DEFAULT_BUSINESS_HOURS,
        holidays: NIGERIAN_HOLIDAYS_2026,
        portal: {
          welcome: "Welcome to DeskNaija Demo support. Submit a request, track its progress, or browse our help articles below.",
          supportEmail: "support@desknaija.demo",
        },
        features: { rbacV2: true, slaMonitor: true, customFields: true, attachments: true, ticketLinks: true, emailGraph: true, emailInbound: true, whatsapp: true, teams: true, socialChannels: true, webhooks: true, restApi: true, liveChat: true, callCenter: true, importExport: true, scim: true, workflowBuilder: true, chatRouting: true, aiCopilot: true },
        widget: {
          title: "DeskNaija Support",
          greeting: "Hi there. How can we help you today?",
          offlineMessage: "We're offline right now. Leave a message and we'll get back to you.",
          accentColor: "#4C1D95",
          theme: "auto",
          position: "bottom-right",
          proactiveEnabled: true,
        },
      },
    })
    .returning();

  // ----------------------------- Phase 2l: platform console ---------------
  const [platformOwner] = await db
    .insert(schema.platformOwners)
    .values({
      name: "Semilore Adeoti",
      email: "owner@desknaija.demo",
      passwordHash,
      isActive: true,
    })
    .onConflictDoUpdate({
      target: schema.platformOwners.email,
      set: { passwordHash, name: "Semilore Adeoti", isActive: true, updatedAt: new Date() },
    })
    .returning();
  await db.insert(schema.tenantLicenses).values({
    tenantId: tenant.id,
    plan: "pro",
    status: "active",
    seats: 25,
    licenseKey: formatLicenseKey(randomBytes(8).toString("hex")),
    notes: "Demo workspace license (seeded)",
    createdBy: platformOwner.id,
  });

  // ----------------------------- Phase 0 RBAC defaults ---------------------
  // Permissions catalogue (global), General department, system roles and the
  // default role assignments for the demo users.
  await db
    .insert(schema.permissions)
    .values(PERMISSION_CODES.map((code) => ({ code, description: PERMISSIONS[code].description, category: PERMISSIONS[code].category })))
    .onConflictDoNothing();
  const [generalDept] = await db
    .insert(schema.departments)
    .values({ tenantId: tenant.id, name: "General", slug: "general", description: "Default department" })
    .returning();
  const roleIdByKey: Record<string, string> = {};
  for (const key of SYSTEM_ROLE_KEYS) {
    const def = ROLE_DEFS[key];
    const [role] = await db
      .insert(schema.roles)
      .values({ tenantId: tenant.id, key, name: def.name, description: def.description, isSystem: true })
      .returning();
    roleIdByKey[key] = role.id;
    if (def.permissions.length) {
      await db
        .insert(schema.rolePermissions)
        .values(def.permissions.map((code) => ({ roleId: role.id, permissionCode: code })))
        .onConflictDoNothing();
    }
  }

  // Phase 1b: built-in ticket types.
  await db
    .insert(schema.ticketTypes)
    .values(DEFAULT_TICKET_TYPES.map((t) => ({ tenantId: tenant.id, name: t.name, slug: t.slug, description: t.description, position: t.position })))
    .onConflictDoNothing();

  // ----------------------------- SLA policies ------------------------------
  const [standardPolicy, premiumPolicy] = await db
    .insert(schema.slaPolicies)
    .values([
      {
        tenantId: tenant.id,
        name: "Standard support",
        description: "Business-hours coverage for all standard tickets",
        firstResponseMinutes: 60,
        resolutionMinutes: 1440,
        targets: { urgent: { fr: 15, res: 240 }, high: { fr: 30, res: 480 }, medium: { fr: 60, res: 1440 }, low: { fr: 240, res: 2880 } },
        businessHoursOnly: true,
        pauseOnPending: true,
        isDefault: true,
      },
      {
        tenantId: tenant.id,
        name: "Premium 24/7",
        description: "Round-the-clock targets for VIP / enterprise customers",
        firstResponseMinutes: 15,
        resolutionMinutes: 240,
        targets: { urgent: { fr: 10, res: 120 }, high: { fr: 15, res: 240 }, medium: { fr: 30, res: 480 }, low: { fr: 60, res: 960 } },
        businessHoursOnly: false,
        pauseOnPending: false,
        isDefault: false,
      },
    ])
    .returning();

  // ----------------------------- Tags --------------------------------------
  await db.insert(schema.tags).values([
    { tenantId: tenant.id, name: "billing", color: "#f59e0b" },
    { tenantId: tenant.id, name: "technical", color: "#6366f1" },
    { tenantId: tenant.id, name: "account", color: "#10b981" },
    { tenantId: tenant.id, name: "feedback", color: "#ec4899" },
    { tenantId: tenant.id, name: "refund", color: "#ef4444" },
    { tenantId: tenant.id, name: "vip", color: "#8b5cf6" },
    { tenantId: tenant.id, name: "urgent-escalation", color: "#dc2626" },
    { tenantId: tenant.id, name: "feature-request", color: "#4C1D95" },
    { tenantId: tenant.id, name: "auto-acknowledged", color: "#64748b" },
  ]);

  // ----------------------------- Agents ------------------------------------
  const [ada, tunde, ngozi, chinedu] = await db
    .insert(schema.users)
    .values([
      { tenantId: tenant.id, name: "Ada Okafor", email: "admin@desknaija.demo", passwordHash, role: "owner", title: "Head of Support", availability: "online", emailVerified: new Date() },
      { tenantId: tenant.id, name: "Tunde Bakare", email: "tunde@desknaija.demo", passwordHash, role: "admin", title: "Billing Lead", availability: "online", emailVerified: new Date() },
      { tenantId: tenant.id, name: "Ngozi Eze", email: "ngozi@desknaija.demo", passwordHash, role: "agent", title: "Support Agent", availability: "away", emailVerified: new Date() },
      { tenantId: tenant.id, name: "Chinedu Okeke", email: "chinedu@desknaija.demo", passwordHash, role: "agent", title: "Technical Support", availability: "online", emailVerified: new Date() },
    ])
    .returning();

  // Phase 0 role assignments + department memberships.
  // Ada and Tunde are tenant admins (Tunde keeps billing-lead access);
  // Ngozi and Chinedu are agents scoped to the General department.
  await db.insert(schema.userDepartments).values([
    { tenantId: tenant.id, departmentId: generalDept.id, userId: ada.id },
    { tenantId: tenant.id, departmentId: generalDept.id, userId: tunde.id },
    { tenantId: tenant.id, departmentId: generalDept.id, userId: ngozi.id },
    { tenantId: tenant.id, departmentId: generalDept.id, userId: chinedu.id },
  ]).onConflictDoNothing();
  await db.insert(schema.roleAssignments).values([
    { tenantId: tenant.id, userId: ada.id, roleId: roleIdByKey.tenant_admin, scopeType: "tenant", assignedBy: ada.id },
    { tenantId: tenant.id, userId: tunde.id, roleId: roleIdByKey.tenant_admin, scopeType: "tenant", assignedBy: ada.id },
    { tenantId: tenant.id, userId: ngozi.id, roleId: roleIdByKey.agent, scopeType: "department", scopeId: generalDept.id, assignedBy: ada.id },
    { tenantId: tenant.id, userId: chinedu.id, roleId: roleIdByKey.agent, scopeType: "department", scopeId: generalDept.id, assignedBy: ada.id },
  ]).onConflictDoNothing();

  const agentById = { ada, tunde, ngozi, chinedu } as const;
  type AgentKey = keyof typeof agentById;

  // ----------------------------- Teams -------------------------------------
  const [csTeam, billingTeam] = await db
    .insert(schema.teams)
    .values([
      { tenantId: tenant.id, departmentId: generalDept.id, name: "Customer Success", description: "Front-line support for account & product questions" },
      { tenantId: tenant.id, departmentId: generalDept.id, name: "Billing & Payments", description: "Payments, refunds and invoice escalations" },
    ])
    .returning();

  await db.insert(schema.teamMembers).values([
    { teamId: csTeam.id, userId: ada.id },
    { teamId: csTeam.id, userId: ngozi.id },
    { teamId: csTeam.id, userId: chinedu.id },
    { teamId: billingTeam.id, userId: tunde.id },
    { teamId: billingTeam.id, userId: chinedu.id },
  ]);
  const teamById = { cs: csTeam, billing: billingTeam } as const;

  // ----------------------------- Automation rules --------------------------
  await db.insert(schema.automationRules).values([
    {
      tenantId: tenant.id, name: "Acknowledge every new ticket", description: "Send an instant acknowledgement so customers know we got it",
      position: 1, active: true, createdBy: ada.id, runCount: 27,
      conditions: [],
      actions: [
        { type: "auto_reply", value: "Hello! Thank you for contacting DeskNaija support. We've received your request and a support agent will respond shortly. Your reference number is on this email." },
        { type: "add_tag", value: "auto-acknowledged" },
      ],
    },
    {
      tenantId: tenant.id, name: "Route billing & payment issues", description: "Send payment-related tickets to the Billing & Payments team",
      position: 2, active: true, createdBy: ada.id, runCount: 9,
      conditions: [{ field: "subject", op: "contains", value: "payment" }],
      actions: [
        { type: "assign_team", value: billingTeam.id },
        { type: "add_tag", value: "billing" },
      ],
    },
    {
      tenantId: tenant.id, name: "Escalate refund requests", description: "Refunds go to Billing with a refund tag and a notification",
      position: 3, active: true, createdBy: ada.id, runCount: 4,
      conditions: [{ field: "subject", op: "contains", value: "refund" }],
      actions: [
        { type: "assign_team", value: billingTeam.id },
        { type: "add_tag", value: "refund" },
        { type: "notify_team" },
      ],
    },
    {
      tenantId: tenant.id, name: "Escalate urgent tickets", description: "Tag and alert the team when an urgent ticket arrives",
      position: 4, active: true, createdBy: ada.id, runCount: 3,
      conditions: [{ field: "priority", op: "is", value: "urgent" }],
      actions: [
        { type: "add_tag", value: "urgent-escalation" },
        { type: "assign_least_loaded" },
        { type: "notify_team" },
      ],
    },
    {
      tenantId: tenant.id, name: "Round-robin unassigned tickets", description: "Give new tickets to the least-loaded online agent",
      position: 5, active: true, createdBy: ada.id, runCount: 22,
      conditions: [],
      actions: [{ type: "assign_least_loaded" }],
    },
    {
      tenantId: tenant.id, name: "Flag feature requests", description: "Tag feature requests and set their type",
      position: 6, active: false, createdBy: ada.id, runCount: 2,
      conditions: [{ field: "subject", op: "contains", value: "feature" }],
      actions: [
        { type: "set_type", value: "feature" },
        { type: "add_tag", value: "feature-request" },
      ],
    },
  ]);

  // ----------------------------- Canned replies ----------------------------
  await db.insert(schema.cannedReplies).values([
    { tenantId: tenant.id, title: "Greeting & acknowledgement", shortcut: "/hi", category: "General", createdBy: ada.id, body: "Hello {{customer.name}},\n\nThank you for reaching out to DeskNaija support. I'm looking into this right now and will get back to you shortly." },
    { tenantId: tenant.id, title: "Request more information", shortcut: "/info", category: "General", createdBy: ada.id, body: "To help us resolve this quickly, could you please share:\n\n1. The email address on your account\n2. A screenshot of the error\n3. The time the issue happened\n\nOnce we have these, we'll dig right in." },
    { tenantId: tenant.id, title: "Bank transfer details", shortcut: "/bank", category: "Billing", createdBy: tunde.id, body: "You can pay by bank transfer to:\n\nBank: Zenith Bank\nAccount name: DeskNaija Ltd\nAccount number: 1012345678\n\nPlease use your invoice number as the transfer narration, then reply with the receipt so we can confirm your payment." },
    { tenantId: tenant.id, title: "Refund timeline", shortcut: "/refund", category: "Billing", createdBy: tunde.id, body: "Your refund has been processed on our end. Depending on your bank, it typically reflects in 3–5 business days. If it hasn't appeared after 5 working days, reply here and we'll chase it with the bank." },
    { tenantId: tenant.id, title: "Resolved  -  closing note", shortcut: "/resolved", category: "General", createdBy: ngozi.id, body: "We're glad this is sorted! I'm marking the request as resolved. If anything else comes up, simply reply to this message and we'll reopen it." },
  ]);

  // ----------------------------- Macros ------------------------------------
  await db.insert(schema.macros).values([
    {
      tenantId: tenant.id, name: "Resolve with closing reply", description: "Assign to me, reply with a closing note and mark resolved (sends CSAT survey)",
      body: "Hi there,\n\nWe're glad this is sorted! I'm marking the request as resolved. If anything else comes up, simply reply and we'll reopen it.\n\nWarm regards,\nDeskNaija Support",
      actions: [{ type: "assign_me" }, { type: "set_status", value: "resolved" }, { type: "reply", value: "Hi there,\n\nWe're glad this is sorted! I'm marking the request as resolved. If anything else comes up, simply reply and we'll reopen it.\n\nWarm regards,\nDeskNaija Support" }],
      useCount: 14, createdBy: ada.id,
    },
    {
      tenantId: tenant.id, name: "Escalate to engineering", description: "High priority, technical tag, pending while engineering investigates",
      body: "Thank you for your patience. I've escalated this to our engineering team as a high-priority issue and I'll update you as soon as they report back.",
      actions: [{ type: "assign_me" }, { type: "set_priority", value: "high" }, { type: "add_tag", value: "technical" }, { type: "set_status", value: "pending" }, { type: "reply", value: "Thank you for your patience. I've escalated this to our engineering team as a high-priority issue and I'll update you as soon as they report back." }],
      useCount: 6, createdBy: chinedu.id,
    },
    {
      tenantId: tenant.id, name: "Close as duplicate", description: "Tag as duplicate and close without emailing a reply",
      body: "",
      actions: [{ type: "add_tag", value: "duplicate" }, { type: "set_status", value: "closed" }],
      useCount: 3, createdBy: ngozi.id,
    },
  ]);

  // ----------------------------- Knowledge base ----------------------------
  await db.insert(schema.kbArticles).values([
    { tenantId: tenant.id, title: "How to reset your password", slug: "reset-password", category: "Account", published: true, authorId: ada.id, viewCount: 412, body: "If you can't sign in, click Forgot password? on the login screen and enter your work email.\n\nWe'll send you a link to choose a new password. The link expires after one hour.\n\n1. Open the reset email\n2. Click the reset link\n3. Enter and confirm your new password (at least 8 characters)\n4. Sign in with your new password\n\nStill stuck? Reply to the email or submit a ticket and we'll help you regain access." },
    { tenantId: tenant.id, title: "Understanding your invoice", slug: "understanding-invoice", category: "Billing", published: true, authorId: tunde.id, viewCount: 287, body: "Invoices are generated on the 1st of every month and cover your subscription for that month.\n\nYou can download every invoice as a PDF or CSV from Billing → Invoices in your dashboard.\n\nAll amounts are shown in Nigerian Naira (₦) and include 7.5% VAT where applicable." },
    { tenantId: tenant.id, title: "Supported payment methods in Nigeria", slug: "payment-methods", category: "Billing", published: true, authorId: tunde.id, viewCount: 233, body: "We accept the following payment methods:\n\n• Debit and credit cards (Verve, Mastercard, Visa) via Paystack and Flutterwave\n• Bank transfer to our Zenith Bank account\n• USSD\n• Direct debit for annual plans\n\nCard payments are confirmed instantly. Bank transfers are confirmed within one business day once you send us the receipt." },
    { tenantId: tenant.id, title: "How long do refunds take?", slug: "refund-timeline", category: "Billing", published: true, authorId: tunde.id, viewCount: 198, body: "Once a refund is approved, it is processed on our end within 24 hours.\n\nCard refunds typically appear on your statement within 3–5 business days, depending on your bank. Bank transfer refunds usually reflect the same day.\n\nIf your refund hasn't arrived after 5 working days, submit a ticket with your payment reference and we'll trace it with the bank." },
    { tenantId: tenant.id, title: "Setting up WhatsApp notifications", slug: "whatsapp-notifications", category: "Getting Started", published: true, authorId: ngozi.id, viewCount: 154, body: "You can receive ticket updates on WhatsApp so you never miss a reply.\n\n1. Go to Settings → Notifications\n2. Toggle on WhatsApp updates\n3. Verify the phone number linked to your account\n4. Reply YES to the confirmation message from DeskNaija\n\nStandard WhatsApp messaging rates from your network may apply." },
    { tenantId: tenant.id, title: "Adding a second admin to your workspace", slug: "add-second-admin", category: "Account", published: true, authorId: ada.id, viewCount: 96, body: "Workspace owners can invite additional admins at any time.\n\n1. Open Agents & Teams\n2. In the Invite an agent card, choose the Admin role\n3. Enter the person's name and work email and send the invitation\n\nThey'll receive a link to set a password. Once accepted, they can manage automations, SLA policies and billing." },
    { tenantId: tenant.id, title: "What to do when a card payment fails (internal draft)", slug: "failed-card-payments-draft", category: "Billing", published: false, authorId: tunde.id, viewCount: 0, body: "Draft playbook for the billing team: ask the customer for the transaction reference, check the Paystack dashboard, confirm whether the debit was reversed automatically within 24 hours, and escalate to the finance lead if not." },
  ]);

  // ----------------------------- Live chat engagement triggers ------------
  await db.insert(schema.chatEngagementTriggers).values([
    { tenantId: tenant.id, name: "Pricing page helper", kind: "url_match", config: { pattern: "*pricing*" }, message: "Looking at plans? I can help you pick the right one.", priority: 10, createdBy: ada.id },
    { tenantId: tenant.id, name: "Exit intent check-in", kind: "exit_intent", config: {}, message: "Before you go - can we answer anything for you?", priority: 40, createdBy: ada.id },
    { tenantId: tenant.id, name: "30 seconds on page", kind: "time_on_page", config: { seconds: 30 }, message: "Need a hand? We're here to help.", priority: 50, createdBy: ada.id },
    { tenantId: tenant.id, name: "Deep scroll", kind: "scroll_depth", config: { percent: 70 }, message: "Have a question about what you're reading? Chat with us.", priority: 60, createdBy: ada.id },
    { tenantId: tenant.id, name: "Returning visitor", kind: "page_views", config: { count: 3 }, message: "Welcome back! Need help finding something?", priority: 70, createdBy: ada.id },
  ]);

  // ----------------------------- Saved view ---------------------------------
  await db.insert(schema.savedViews).values({
    tenantId: tenant.id, userId: ada.id, name: "My urgent tickets", filters: { queue: "mine", priority: "urgent", sort: "priority" },
  });

  // ----------------------------- Customers ---------------------------------
  const customerRows = await db
    .insert(schema.customers)
    .values([
      { tenantId: tenant.id, name: "Chidi Obi", email: "chidi.obi@example.ng", phone: "+234 803 111 2233", company: "Lagos Retail Co." },
      { tenantId: tenant.id, name: "Aisha Bello", email: "aisha.bello@example.ng", phone: "+234 806 222 3344", company: "Kano Traders" },
      { tenantId: tenant.id, name: "Emeka Nwosu", email: "emeka.nwosu@example.ng", phone: "+234 812 333 4455", company: "Abuja Fintech" },
      { tenantId: tenant.id, name: "Fatima Yusuf", email: "fatima.yusuf@example.ng", phone: "+234 809 444 5566", company: "Port Harcourt Logistics" },
      { tenantId: tenant.id, name: "Oluwaseun Adeyemi", email: "seun.adeyemi@example.ng", phone: "+234 802 555 6677", company: "Ibadan AgriTech" },
      { tenantId: tenant.id, name: "Blessing Uche", email: "blessing.uche@example.ng", phone: "+234 814 666 7788", company: "Enugu Health" },
      { tenantId: tenant.id, name: "Ifeanyi Nwankwo", email: "ifeanyi.nwankwo@example.ng", phone: "+234 805 777 8899", company: "Onitsha Textiles" },
      { tenantId: tenant.id, name: "Zainab Musa", email: "zainab.musa@example.ng", phone: "+234 807 888 9900", company: "Kaduna Foods" },
    ])
    .returning();

  // ----------------------------- Tickets -----------------------------------
  type SeedTicket = {
    subject: string; body: string; customer: number; assignee: AgentKey | null; team: "cs" | "billing" | null;
    priority: "low" | "medium" | "high" | "urgent"; status: "open" | "pending" | "resolved" | "closed";
    channel: "email" | "portal" | "chat" | "call" | "whatsapp" | "api";
    type: "question" | "incident" | "problem" | "feature"; category?: string; tags: string[];
    createdH: number;
    /** minutes from creation */
    frM?: number;
    resolvedH?: number;
    closedH?: number;
    pendingH?: number;
    /** due timestamps given directly as hours-ago values; positive = in the future */
    frDueH?: number;
    dueH?: number;
    satisfaction?: number; csatComment?: string; reopened?: number;
    policy?: string;
    agentReplies?: { who: AgentKey; body: string; atH: number }[];
    notes?: { who: AgentKey; body: string; atH: number }[];
    customerReplies?: { body: string; atH: number }[];
    events?: { type: string; actorName?: string; message: string; atH: number }[];
  };

  const seedTickets: SeedTicket[] = [
    {
      subject: "Payment failed but money was debited", body: "I tried to pay for my subscription with my GTBank card, the money left my account but I got an error. Please help, this is urgent.",
      customer: 0, assignee: "tunde", team: "billing", priority: "urgent", status: "open", channel: "portal", type: "incident", category: "Billing",
      tags: ["billing", "urgent-escalation", "auto-acknowledged"], createdH: 2, frDueH: 1.75, dueH: 2,
      notes: [{ who: "tunde", body: "Checking the Paystack dashboard for the transaction  -  customer's bank may have reversed it automatically.", atH: 0.4 }],
      events: [
        { type: "automation", actorName: "Automation", message: "Rule “Acknowledge every new ticket” sent auto-acknowledgement, added tag “auto-acknowledged”", atH: 1.98 },
        { type: "automation", actorName: "Automation", message: "Rule “Escalate urgent tickets” added tag “urgent-escalation”, assigned to Tunde Bakare (least loaded  -  2 open), notified the team", atH: 1.97 },
        { type: "sla", actorName: "SLA monitor", message: "SLA breached  -  the response or resolution deadline has passed", atH: 1.6 },
      ],
    },
    {
      subject: "Cannot log into my dashboard", body: "It keeps saying invalid password even after I reset it twice. I am using Chrome on my phone.",
      customer: 1, assignee: "ngozi", team: "cs", priority: "high", status: "pending", channel: "email", type: "incident", category: "Account",
      tags: ["account", "technical", "auto-acknowledged"], createdH: 20, frM: 30, pendingH: 15, frDueH: -19.5, dueH: 10,
      agentReplies: [{ who: "ngozi", body: "Hi Aisha, sorry about the trouble signing in. Could you confirm whether you're using the latest reset email? Also try clearing your browser cache or an incognito window and let me know what happens.", atH: 19.5 }],
      customerReplies: [{ body: "I tried incognito and still the same error. I'll send a screenshot shortly.", atH: 15.2 }],
      events: [{ type: "updated", actorName: "Ngozi Eze", message: "changed status from Open to Pending", atH: 15 }],
    },
    {
      subject: "How do I export my invoices?", body: "I need to export all my invoices for the last quarter as a CSV for my accountant.",
      customer: 2, assignee: null, team: null, priority: "medium", status: "open", channel: "portal", type: "question", category: "Billing",
      tags: ["account", "auto-acknowledged"], createdH: 25 / 60, frDueH: -35 / 60, dueH: -23.6,
    },
    {
      subject: "API returns 500 on bulk upload", body: "When I upload more than 100 rows via the API it fails with a 500 error. Smaller batches work fine.",
      customer: 3, assignee: "tunde", team: "cs", priority: "high", status: "resolved", channel: "api", type: "problem", category: "Technical",
      tags: ["technical"], createdH: 30, frM: 24, resolvedH: 25, frDueH: -29.5, dueH: -22, satisfaction: 5, csatComment: "Tunde sorted it out quickly and followed up the next day. Excellent service!",
      agentReplies: [
        { who: "tunde", body: "Thanks for reporting this, Fatima. I've reproduced the 500 error with batches over 100 rows  -  it looks like a payload size limit on our side. I'm working with engineering on a fix.", atH: 29.6 },
        { who: "tunde", body: "Good news  -  the fix has been deployed. Batches up to 500 rows now process correctly. Please give it a try and let us know.", atH: 25.2 },
      ],
      customerReplies: [{ body: "Worked perfectly, thank you!", atH: 25 }],
    },
    {
      subject: "Request for invoice copy", body: "Please resend my last invoice to this email, I can't find it.",
      customer: 4, assignee: "ngozi", team: "cs", priority: "low", status: "closed", channel: "email", type: "question", category: "Billing",
      tags: ["billing"], createdH: 80, frM: 60, resolvedH: 76, closedH: 56, frDueH: -77, dueH: -32, satisfaction: 4,
      agentReplies: [{ who: "ngozi", body: "Hello Oluwaseun, I've resent your invoice to this email address. Kindly check your inbox and spam folder.", atH: 79 }],
    },
    {
      subject: "Feature request: WhatsApp notifications", body: "Would be lovely to receive ticket updates on WhatsApp. The SMS is nice but WhatsApp is cheaper for me.",
      customer: 5, assignee: "chinedu", team: "cs", priority: "medium", status: "open", channel: "whatsapp", type: "feature", category: "Feedback",
      tags: ["feedback", "feature-request"], createdH: 10, frM: 42, frDueH: -9.5, dueH: 14,
      agentReplies: [{ who: "chinedu", body: "Thanks for the suggestion, Blessing! WhatsApp notifications are on our roadmap  -  I've logged your vote and added the feature-request tag so you'll be notified when it ships.", atH: 9.3 }],
    },
    {
      subject: "Refund not reflected after 7 days", body: "My refund for the double charge was confirmed last week but it still hasn't reflected in my account. Please look into this.",
      customer: 6, assignee: "tunde", team: "billing", priority: "high", status: "open", channel: "email", type: "incident", category: "Billing",
      tags: ["billing", "refund", "auto-acknowledged"], createdH: 6, frM: 30, frDueH: -5.5, dueH: 2,
      agentReplies: [{ who: "tunde", body: "Hi Ifeanyi, sorry for the delay. I've raised a trace with our payments provider for the refund reference  -  I'll update you as soon as the bank responds.", atH: 5.5 }],
      events: [
        { type: "automation", actorName: "Automation", message: "Rule “Escalate refund requests” assigned to team Billing & Payments, added tag “refund”, notified the team", atH: 5.98 },
        { type: "updated", actorName: "Tunde Bakare", message: "changed priority from Medium to High", atH: 5.6 },
      ],
    },
    {
      subject: "Card declined on renewal", body: "My renewal payment was declined twice this morning even though I have funds on the card.",
      customer: 7, assignee: "tunde", team: "billing", priority: "medium", status: "pending", channel: "email", type: "incident", category: "Billing",
      tags: ["billing"], createdH: 40, frM: 30, pendingH: 39, frDueH: -39, dueH: 10,
      agentReplies: [{ who: "tunde", body: "Hi Zainab, your bank declined the card with a 'do not honour' code. Please ask your bank to enable online/international transactions, or try an alternative card. Let me know when you've done that and I'll retry the charge.", atH: 39.5 }],
      events: [{ type: "updated", actorName: "Tunde Bakare", message: "changed status from Open to Pending", atH: 39 }],
    },
    {
      subject: "Bulk SMS sender ID approval", body: "How long does it take to get a new sender ID approved for bulk SMS campaigns?",
      customer: 1, assignee: "ngozi", team: "cs", priority: "low", status: "resolved", channel: "email", type: "question", category: "Account",
      tags: ["account"], createdH: 55, frM: 50, resolvedH: 49, frDueH: -51, dueH: -7, satisfaction: 5, csatComment: "Fast and clear answer, thank you Ngozi.",
      agentReplies: [{ who: "ngozi", body: "Hi Aisha, sender IDs are usually approved within 24–48 hours once your business documents are verified. I've checked yours and it was already submitted  -  you should hear back by tomorrow.", atH: 54.2 }],
    },
    {
      subject: "POS terminal not printing receipts", body: "Our main branch POS terminal stopped printing receipts this afternoon. Customers are waiting. Please help urgently!",
      customer: 0, assignee: "tunde", team: "cs", priority: "urgent", status: "resolved", channel: "call", type: "incident", category: "Technical",
      tags: ["technical", "urgent-escalation"], createdH: 26, frM: 12, resolvedH: 23.5, frDueH: -25.75, dueH: -22, satisfaction: 3, csatComment: "Eventually fixed but I had to call twice.", reopened: 1,
      agentReplies: [
        { who: "tunde", body: "I've asked the branch to restart the terminal and re-pair the printer via Bluetooth. Please try printing a test receipt now.", atH: 25.8 },
        { who: "tunde", body: "Thanks for confirming the test print worked. I'll mark this resolved  -  please reopen if it stops again.", atH: 23.5 },
      ],
      customerReplies: [{ body: "It stopped printing again this morning.", atH: 20 }],
      events: [
        { type: "reopened", actorName: "Chidi Obi", message: "replied and reopened the ticket", atH: 20 },
        { type: "updated", actorName: "Tunde Bakare", message: "replaced the printer pairing profile and changed status from Open to Resolved", atH: 18 },
      ],
    },
    {
      subject: "Change of business name on account", body: "We recently registered a new business name. How do I update it on my account and invoices?",
      customer: 6, assignee: "chinedu", team: "cs", priority: "medium", status: "closed", channel: "portal", type: "question", category: "Account",
      tags: ["account"], createdH: 100, frM: 48, resolvedH: 90, closedH: 70, frDueH: -99, dueH: -76, satisfaction: 4,
      agentReplies: [{ who: "chinedu", body: "Hi Ifeanyi, I've updated the business name on your profile and future invoices will carry the new name. Would you like us to reissue past invoices as well?", atH: 92 }],
      customerReplies: [{ body: "Yes please, the last two invoices. Thank you!", atH: 91 }],
    },
    {
      subject: "Duplicate charge on transfer", body: "I was charged twice for the same bank transfer this morning. Please refund the extra ₦25,000.",
      customer: 7, assignee: "tunde", team: "billing", priority: "high", status: "resolved", channel: "portal", type: "problem", category: "Billing",
      tags: ["billing", "refund", "vip"], createdH: 6, frM: 24, resolvedH: 3, frDueH: -5.5, dueH: -2, policy: premiumPolicy.id,
      agentReplies: [
        { who: "tunde", body: "Thanks for flagging this, Zainab. I've confirmed the duplicate debit and initiated a refund of ₦25,000 to your original payment method.", atH: 5.4 },
        { who: "tunde", body: "Your refund has been processed  -  please allow 3–5 business days for it to reflect. I'm resolving this now.", atH: 3 },
      ],
    },
    {
      subject: "How to add a second admin?", body: "We're onboarding a new operations manager. How can I give her admin access to our workspace?",
      customer: 4, assignee: null, team: "cs", priority: "low", status: "open", channel: "chat", type: "question", category: "Account",
      tags: ["account"], createdH: 1, frDueH: -3, dueH: -47,
    },
    {
      subject: "Delivery delayed for Lagos order", body: "My order #NG-88231 was meant to arrive yesterday. The tracking page hasn't updated in two days.",
      customer: 5, assignee: "chinedu", team: "cs", priority: "medium", status: "pending", channel: "whatsapp", type: "problem", category: "Orders",
      tags: ["feedback"], createdH: 14, frM: 36, pendingH: 12, frDueH: -13.5, dueH: 8,
      agentReplies: [{ who: "chinedu", body: "Hi Blessing, I've contacted the courier  -  your parcel is at their Ikeja hub and is scheduled for delivery tomorrow before noon. I'll keep this ticket open until it arrives.", atH: 13.4 }],
      events: [{ type: "updated", actorName: "Chinedu Okeke", message: "changed status from Open to Pending", atH: 12 }],
    },
    {
      subject: "App crashes when uploading product photos", body: "Since the latest update the mobile app closes itself whenever I upload more than 3 product photos at once.",
      customer: 3, assignee: "ngozi", team: "cs", priority: "high", status: "open", channel: "chat", type: "incident", category: "Technical",
      tags: ["technical", "auto-acknowledged"], createdH: 25 / 60, frDueH: -5 / 60, dueH: -7.58,
    },
  ];

  // Additional older, closed tickets spread across the last 30 days (for trends & CSAT).
  const older: { subject: string; body: string; customer: number; assignee: AgentKey; priority: SeedTicket["priority"]; channel: SeedTicket["channel"]; type: SeedTicket["type"]; tags: string[]; createdH: number; resolvedH: number; satisfaction: number; comment?: string }[] = [
    { subject: "How do I change my billing cycle?", body: "I'd like to move from monthly to annual billing. Is that possible mid-cycle?", customer: 2, assignee: "ngozi", priority: "low", channel: "email", type: "question", tags: ["billing"], createdH: 28 * 24 + 5, resolvedH: 28 * 24 + 1, satisfaction: 5, comment: "Very helpful." },
    { subject: "Password reset email not arriving", body: "I've requested a password reset three times but no email arrives. I checked spam too.", customer: 6, assignee: "ngozi", priority: "medium", channel: "portal", type: "incident", tags: ["account"], createdH: 25 * 24 + 8, resolvedH: 25 * 24 + 4, satisfaction: 4 },
    { subject: "Payment gateway showing wrong currency", body: "At checkout the amount shows in USD instead of Naira on my laptop.", customer: 1, assignee: "tunde", priority: "high", channel: "portal", type: "problem", tags: ["billing", "technical"], createdH: 22 * 24 + 6, resolvedH: 22 * 24 + 1, satisfaction: 4, comment: "Fixed quickly." },
    { subject: "Need receipts for all payments this year", body: "Please send me a summary of every payment made this year for tax purposes.", customer: 0, assignee: "tunde", priority: "medium", channel: "email", type: "question", tags: ["billing"], createdH: 19 * 24 + 7, resolvedH: 19 * 24 + 2, satisfaction: 5 },
    { subject: "Two-factor authentication not sending OTP", body: "The OTP for two-factor login never arrives on my MTN line.", customer: 3, assignee: "chinedu", priority: "urgent", channel: "chat", type: "incident", tags: ["technical", "urgent-escalation"], createdH: 16 * 24 + 9, resolvedH: 16 * 24 + 6, satisfaction: 3, comment: "Took a while but resolved." },
    { subject: "Can I upgrade mid-month?", body: "If I upgrade to Pro today, will I be charged pro-rata?", customer: 7, assignee: "ada", priority: "low", channel: "portal", type: "question", tags: ["account"], createdH: 12 * 24 + 4, resolvedH: 12 * 24 + 1, satisfaction: 5, comment: "Clear explanation." },
    { subject: "Order arrived damaged", body: "The package arrived with a cracked screen. I'd like a replacement.", customer: 4, assignee: "chinedu", priority: "high", channel: "whatsapp", type: "incident", tags: ["feedback"], createdH: 9 * 24 + 6, resolvedH: 9 * 24 + 3, satisfaction: 4 },
    { subject: "How to delete a team member", body: "An agent left the company. How do I remove their access?", customer: 5, assignee: "ada", priority: "medium", channel: "email", type: "question", tags: ["account"], createdH: 6 * 24 + 5, resolvedH: 6 * 24 + 2, satisfaction: 5 },
    { subject: "Payment plan for annual subscription", body: "Do you offer instalment payments for the annual plan?", customer: 2, assignee: "tunde", priority: "medium", channel: "call", type: "question", tags: ["billing"], createdH: 4 * 24 + 6, resolvedH: 4 * 24 + 3, satisfaction: 4 },
    { subject: "Invoices missing VAT number", body: "Our accountant says the invoices don't show our VAT registration number. Can you add it?", customer: 6, assignee: "tunde", priority: "low", channel: "email", type: "question", tags: ["billing"], createdH: 2 * 24 + 6, resolvedH: 2 * 24 + 2, satisfaction: 4 },
  ];

  const dueByPriority: Record<string, { fr: number; res: number }> = {
    urgent: { fr: 15 * M, res: 240 * M }, high: { fr: 30 * M, res: 480 * M },
    medium: { fr: 60 * M, res: 1440 * M }, low: { fr: 240 * M, res: 2880 * M },
  };

  let number = 0;

  for (const t of seedTickets) {
    number++;
    const customer = customerRows[t.customer];
    const created = new Date(now - t.createdH * H);
    const assignee = t.assignee ? agentById[t.assignee] : null;
    const team = t.team ? teamById[t.team] : null;
    const d = dueByPriority[t.priority];
    const firstResponseAt = t.frM !== undefined ? new Date(created.getTime() + t.frM * M) : null;
    const resolvedAt = t.resolvedH !== undefined ? new Date(now - t.resolvedH * H) : null;
    const closedAt = t.closedH !== undefined ? new Date(now - t.closedH * H) : null;
    const pendingAt = t.pendingH !== undefined ? new Date(now - t.pendingH * H) : null;
    const firstResponseDueAt = t.frDueH !== undefined ? new Date(now - t.frDueH * H) : new Date(created.getTime() + d.fr);
    const dueAt = t.dueH !== undefined ? new Date(now - t.dueH * H) : new Date(created.getTime() + d.res);

    // Approximate stored SLA state.
    let slaStatus: "on_track" | "at_risk" | "breached" | "met" = "on_track";
    if (resolvedAt) slaStatus = resolvedAt <= dueAt ? "met" : "breached";
    else if (t.status === "pending") slaStatus = "on_track";
    else if (dueAt.getTime() < now || (!firstResponseAt && firstResponseDueAt.getTime() < now)) slaStatus = "breached";
    else if (dueAt.getTime() - now <= (dueAt.getTime() - created.getTime()) * 0.25) slaStatus = "at_risk";

    const [ticket] = await db
      .insert(schema.tickets)
      .values({
        tenantId: tenant.id,
        number,
        subject: t.subject,
        status: t.status,
        priority: t.priority,
        type: t.type,
        category: t.category ?? null,
        channel: t.channel,
        customerId: customer.id,
        assigneeId: assignee?.id ?? null,
        teamId: team?.id ?? null,
        departmentId: generalDept.id,
        groupId: team?.id ?? null,
        slaPolicyId: t.policy ?? standardPolicy.id,
        firstResponseAt,
        firstResponseDueAt,
        pendingAt,
        resolvedAt,
        closedAt,
        dueAt,
        slaStatus,
        satisfactionScore: t.satisfaction ?? null,
        csatComment: t.csatComment ?? null,
        csatToken: tok(),
        csatSentAt: resolvedAt && t.satisfaction != null ? new Date(resolvedAt.getTime() + 10 * M) : resolvedAt ?? null,
        portalToken: tok(),
        reopenedCount: t.reopened ?? 0,
        followers: t.assignee === "tunde" ? [ada.id] : [],
        tags: t.tags,
        createdAt: created,
        updatedAt: resolvedAt ?? pendingAt ?? firstResponseAt ?? created,
      })
      .returning();

    // Initial customer message + timeline "created" event.
    await db.insert(schema.messages).values({
      tenantId: tenant.id, ticketId: ticket.id, authorType: "customer", authorId: customer.id,
      authorName: customer.name, body: t.body, createdAt: created,
    });
    const eventRows: (typeof schema.ticketEvents.$inferInsert)[] = [
      { tenantId: tenant.id, ticketId: ticket.id, type: "created", actorName: customer.name, message: `created the ticket via ${t.channel}`, createdAt: created },
    ];

    for (const e of t.events ?? []) {
      eventRows.push({ tenantId: tenant.id, ticketId: ticket.id, type: e.type, actorName: e.actorName ?? null, message: e.message, createdAt: new Date(now - e.atH * H) });
    }

    const agentReplies = [...(t.agentReplies ?? [])].sort((a, b) => b.atH - a.atH);
    for (const r of agentReplies) {
      const who = agentById[r.who];
      const when = new Date(now - r.atH * H);
      await db.insert(schema.messages).values({
        tenantId: tenant.id, ticketId: ticket.id, authorType: "agent", authorId: who.id, authorName: who.name, body: r.body, createdAt: when,
      });
      eventRows.push({ tenantId: tenant.id, ticketId: ticket.id, type: "reply", actorId: who.id, actorName: who.name, message: "replied to the customer", createdAt: when });
    }
    for (const c of [...(t.customerReplies ?? [])].sort((a, b) => b.atH - a.atH)) {
      const when = new Date(now - c.atH * H);
      await db.insert(schema.messages).values({
        tenantId: tenant.id, ticketId: ticket.id, authorType: "customer", authorId: customer.id, authorName: customer.name, body: c.body, createdAt: when,
      });
      eventRows.push({ tenantId: tenant.id, ticketId: ticket.id, type: "customer_reply", actorName: customer.name, message: "replied to the ticket", createdAt: when });
    }
    for (const n of t.notes ?? []) {
      const who = agentById[n.who];
      const when = new Date(now - n.atH * H);
      await db.insert(schema.messages).values({
        tenantId: tenant.id, ticketId: ticket.id, authorType: "agent", authorId: who.id, authorName: who.name, body: n.body, isInternal: true, createdAt: when,
      });
      eventRows.push({ tenantId: tenant.id, ticketId: ticket.id, type: "note", actorId: who.id, actorName: who.name, message: "added an internal note", createdAt: when });
    }
    if (t.satisfaction != null && resolvedAt) {
      eventRows.push({
        tenantId: tenant.id, ticketId: ticket.id, type: "csat", actorName: customer.name,
        message: `rated the support ${t.satisfaction}/5${t.csatComment ? `  -  “${t.csatComment}”` : ""}`,
        createdAt: new Date(resolvedAt.getTime() + 30 * M),
      });
    }
    await db.insert(schema.ticketEvents).values(eventRows);
  }

  // Older historical tickets
  for (const o of older) {
    number++;
    const customer = customerRows[o.customer];
    const assignee = agentById[o.assignee];
    const created = new Date(now - o.createdH * H);
    const resolvedAt = new Date(now - o.resolvedH * H);
    const frAt = new Date(created.getTime() + 20 * M);
    const d = dueByPriority[o.priority];
    const dueAt = new Date(created.getTime() + d.res);
    const closedAt = new Date(resolvedAt.getTime() + 12 * H);

    const [ticket] = await db
      .insert(schema.tickets)
      .values({
        tenantId: tenant.id, number, subject: o.subject, status: "closed", priority: o.priority, type: o.type,
        category: o.tags[0] === "billing" ? "Billing" : o.tags[0] === "technical" ? "Technical" : "Account",
        channel: o.channel, customerId: customer.id, assigneeId: assignee.id, teamId: o.tags.includes("billing") ? billingTeam.id : csTeam.id,
        departmentId: generalDept.id, groupId: o.tags.includes("billing") ? billingTeam.id : csTeam.id,
        slaPolicyId: standardPolicy.id, firstResponseAt: frAt, firstResponseDueAt: new Date(created.getTime() + d.fr),
        resolvedAt, closedAt, dueAt, slaStatus: resolvedAt <= dueAt ? "met" : "breached",
        satisfactionScore: o.satisfaction, csatComment: o.comment ?? null, csatToken: tok(), csatSentAt: new Date(resolvedAt.getTime() + 10 * M),
        portalToken: tok(), tags: o.tags, createdAt: created, updatedAt: closedAt,
      })
      .returning();

    await db.insert(schema.messages).values([
      { tenantId: tenant.id, ticketId: ticket.id, authorType: "customer", authorId: customer.id, authorName: customer.name, body: o.body, createdAt: created },
      { tenantId: tenant.id, ticketId: ticket.id, authorType: "agent", authorId: assignee.id, authorName: assignee.name, body: "Thanks for reaching out  -  I've looked into this and sorted it out for you. Please let me know if you need anything else.", createdAt: frAt },
    ]);
    await db.insert(schema.ticketEvents).values([
      { tenantId: tenant.id, ticketId: ticket.id, type: "created", actorName: customer.name, message: `created the ticket via ${o.channel}`, createdAt: created },
      { tenantId: tenant.id, ticketId: ticket.id, type: "reply", actorId: assignee.id, actorName: assignee.name, message: "replied to the customer", createdAt: frAt },
      { tenantId: tenant.id, ticketId: ticket.id, type: "csat", actorName: customer.name, message: `rated the support ${o.satisfaction}/5${o.comment ? `  -  “${o.comment}”` : ""}`, createdAt: new Date(resolvedAt.getTime() + 30 * M) },
    ]);
  }

  // ----------------------------- Notifications -----------------------------
  const allTickets = await db.select({ id: schema.tickets.id, number: schema.tickets.number }).from(schema.tickets).where(eq(schema.tickets.tenantId, tenant.id));
  const idByNumber = new Map(allTickets.map((t) => [t.number, t.id]));
  const linkFor = (n: number) => (idByNumber.get(n) ? `/dashboard/tickets/${idByNumber.get(n)}` : null);
  await db.insert(schema.notifications).values([
    { tenantId: tenant.id, userId: ada.id, title: "SLA breached: #1 Payment failed but money was debited", body: "First response is overdue on an urgent ticket.", type: "sla", link: linkFor(1), createdAt: at(1.6) },
    { tenantId: tenant.id, userId: tunde.id, title: "CSAT 5/5 received · #4 API returns 500 on bulk upload", body: "Tunde sorted it out quickly and followed up the next day. Excellent service!", type: "csat", link: linkFor(4), createdAt: at(24.5) },
    { tenantId: tenant.id, userId: ngozi.id, title: "Reopened: #10 POS terminal not printing receipts", body: "Chidi Obi replied and reopened the ticket.", type: "customer_reply", link: linkFor(10), createdAt: at(20) },
  ]);

  // ----------------------------- Email outbox samples ----------------------
  const sampleTicketId = idByNumber.get(4) ?? null;
  await db.insert(schema.emailLog).values([
    { tenantId: tenant.id, to: "fatima.yusuf@example.ng", subject: "We've received your request · #4  -  API returns 500 on bulk upload", body: "Hello! Thank you for contacting DeskNaija support. We've received your request and a support agent will respond shortly.", kind: "acknowledgement", status: "stub", ticketId: sampleTicketId },
    { tenantId: tenant.id, to: "fatima.yusuf@example.ng", subject: "How did we do? · Ticket #4", body: "Hi Fatima Yusuf,\n\nYour request “API returns 500 on bulk upload” has been marked as resolved. We'd love to know how we did.\n\nRate your experience from the customer portal.", kind: "csat", status: "stub", ticketId: sampleTicketId },
  ]);

  console.log("✅ Seed complete.");
  console.log(`   Workspace: ${tenant.name} (${tenant.slug})`);
  console.log(`   Tickets: ${number} · Agents: 4 · Teams: 2 · SLA policies: 2 · Automation rules: 6 · KB articles: 7`);
  console.log("   Demo logins (password: password123):");
  console.log("     admin@desknaija.demo     -  Owner (Ada Okafor)");
  console.log("     tunde@desknaija.demo     -  Admin (Billing Lead)");
  console.log("     ngozi@desknaija.demo     -  Agent");
  console.log("     chinedu@desknaija.demo  - Agent");
  console.log("   Platform console (/owner, password: password123):");
  console.log("     owner@desknaija.demo    - Platform owner");
  await client.end();
}

main().catch((err) => {
  console.error("❌ Seed failed:", err);
  process.exit(1);
});
