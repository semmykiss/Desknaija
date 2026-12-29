/**
 * Seeds per-channel automation rules (email, live chat, WhatsApp, social, SMS,
 * calls) for every tenant that has teams configured. Idempotent: rules are
 * matched by name and only inserted when missing. Also demotes the generic
 * "Round-robin unassigned tickets" fallback so specific channel rules run
 * first.
 *
 * Usage: node scripts/seed-channel-rules.mjs
 */
import postgres from "postgres";

const sql = postgres(
  process.env.DATABASE_URL ??
    "postgres://postgres:postgres@127.0.0.1:5432/desknaija",
);

async function teamIdByName(tenantId, namePart) {
  const rows = await sql`
    select id from teams
    where tenant_id = ${tenantId} and lower(name) like ${"%" + namePart.toLowerCase() + "%"}
    limit 1`;
  return rows[0]?.id ?? null;
}

async function seedTenant(tenant) {
  const tenantId = tenant.id;
  const billingTeam = await teamIdByName(tenantId, "billing");
  const successTeam = await teamIdByName(tenantId, "success");
  const anyTeam =
    billingTeam ??
    successTeam ??
    (await sql`select id from teams where tenant_id = ${tenantId} limit 1`)
      [0]?.id ??
    null;

  const rules = [
    {
      name: "Email · billing & invoices",
      description: "Emails about billing or invoices go to the billing team.",
      position: 10,
      conditions: [
        { field: "channel", op: "is", value: "email" },
        { field: "subject", op: "contains", value: "invoice" },
      ],
      actions: [
        ...(billingTeam ? [{ type: "assign_team", value: billingTeam }] : []),
        { type: "add_tag", value: "billing-email" },
        { type: "notify_team" },
      ],
    },
    {
      name: "Live chat · technical issues",
      description: "Chat tickets mentioning errors are tagged and routed.",
      position: 11,
      conditions: [
        { field: "channel", op: "is", value: "chat" },
        { field: "subject", op: "contains", value: "error" },
      ],
      actions: [
        ...(successTeam ? [{ type: "assign_team", value: successTeam }] : []),
        { type: "add_tag", value: "technical" },
      ],
    },
    {
      name: "WhatsApp · auto-assign",
      description: "WhatsApp conversations are assigned to the next free agent.",
      position: 12,
      conditions: [{ field: "channel", op: "is", value: "whatsapp" }],
      actions: [
        { type: "assign_least_loaded" },
        { type: "add_tag", value: "whatsapp" },
      ],
    },
    {
      name: "Facebook · route to social team",
      position: 13,
      description: "Facebook messages are tagged and queued for the social desk.",
      conditions: [{ field: "channel", op: "is", value: "facebook" }],
      actions: [
        ...(anyTeam ? [{ type: "assign_team", value: anyTeam }] : []),
        { type: "add_tag", value: "social" },
      ],
    },
    {
      name: "Instagram · route to social team",
      position: 14,
      description: "Instagram messages are tagged and queued for the social desk.",
      conditions: [{ field: "channel", op: "is", value: "instagram" }],
      actions: [
        ...(anyTeam ? [{ type: "assign_team", value: anyTeam }] : []),
        { type: "add_tag", value: "social" },
      ],
    },
    {
      name: "X (Twitter) · route to social team",
      position: 15,
      description: "X messages are tagged and queued for the social desk.",
      conditions: [{ field: "channel", op: "is", value: "x" }],
      actions: [
        ...(anyTeam ? [{ type: "assign_team", value: anyTeam }] : []),
        { type: "add_tag", value: "social" },
      ],
    },
    {
      name: "SMS · auto-assign",
      position: 16,
      description: "SMS tickets are assigned to the next free agent.",
      conditions: [{ field: "channel", op: "is", value: "sms" }],
      actions: [
        { type: "assign_least_loaded" },
        { type: "add_tag", value: "sms" },
      ],
    },
    {
      name: "Calls · follow-up queue",
      position: 17,
      description: "Call tickets are tagged for follow-up and auto-assigned.",
      conditions: [{ field: "channel", op: "is", value: "call" }],
      actions: [
        { type: "add_tag", value: "call-followup" },
        { type: "assign_least_loaded" },
      ],
    },
  ];

  let inserted = 0;
  for (const rule of rules) {
    if (!rule.actions.length) continue;
    const existing = await sql`
      select id from automation_rules
      where tenant_id = ${tenantId} and name = ${rule.name}
      limit 1`;
    if (existing.length) continue;
    await sql`
      insert into automation_rules
        (tenant_id, name, description, event, conditions, actions, active, position)
      values (
        ${tenantId},
        ${rule.name},
        ${rule.description ?? null},
        'ticket.created',
        ${json(rule.conditions)},
        ${json(rule.actions)},
        true,
        ${rule.position}
      )`;
    inserted += 1;
  }

  // Keep the generic fallback last so specific channel rules win.
  await sql`
    update automation_rules
    set position = 900
    where tenant_id = ${tenantId}
      and name = 'Round-robin unassigned tickets'
      and position < 900`;

  return { inserted, teams: { billingTeam, successTeam, anyTeam } };
}

function json(value) {
  return JSON.stringify(value);
}

const tenants = await sql`select id, name from tenants order by created_at`;
for (const tenant of tenants) {
  const result = await seedTenant(tenant);
  console.log(
    `✔ ${tenant.name}: inserted ${result.inserted} channel rule(s)`,
    result.teams,
  );
}
const total = await sql`select count(*)::int as n from automation_rules`;
console.log(`automation_rules now holds ${total[0].n} rules.`);
await sql.end();