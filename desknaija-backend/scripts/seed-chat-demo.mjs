/**
 * Idempotent demo backfill for the Phase 3 live chat upgrades.
 *
 * Usage: node scripts/seed-chat-demo.mjs
 *
 * - Sets default widget appearance/behaviour in tenants.settings.widget
 * - Adds the default proactive engagement triggers (by name, if missing)
 * - Enriches existing demo visitors with realistic device/location/IP and
 *   visitor-intelligence metadata (plan tier, lead score, opportunity, source,
 *   visit duration, scroll depth) when those fields are missing
 *
 * Safe to re-run: existing values are never overwritten.
 */
import postgres from "postgres";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://postgres:postgres@127.0.0.1:5432/desknaija";
const sql = postgres(connectionString, { max: 1, onnotice: () => {} });

const DEFAULT_WIDGET = {
  title: "DeskNaija Support",
  greeting: "Hi there! 👋 How can we help you today?",
  offlineMessage: "We're offline right now. Leave a message and we'll get back to you.",
  accentColor: "#4C1D95",
  theme: "auto",
  position: "bottom-right",
  proactiveEnabled: true,
};

const DEFAULT_TRIGGERS = [
  { name: "Pricing page helper", kind: "url_match", config: { pattern: "*pricing*" }, message: "Looking at plans? I can help you pick the right one.", priority: 10 },
  { name: "Exit intent check-in", kind: "exit_intent", config: {}, message: "Before you go - can we answer anything for you?", priority: 40 },
  { name: "30 seconds on page", kind: "time_on_page", config: { seconds: 30 }, message: "Need a hand? We're here to help.", priority: 50 },
  { name: "Deep scroll", kind: "scroll_depth", config: { percent: 70 }, message: "Have a question about what you're reading? Chat with us.", priority: 60 },
  { name: "Returning visitor", kind: "page_views", config: { count: 3 }, message: "Welcome back! Need help finding something?", priority: 70 },
];

const PROFILE_POOL = [
  { device: "Desktop", browser: "Chrome", city: "Lagos", country: "Nigeria", ipAddress: "197.210.44.18", screen: "1440x900", language: "en-NG", referrer: "https://www.google.com/", landingPage: "https://desknaija.demo/", currentUrl: "https://desknaija.demo/pricing", pageTitle: "Pricing - DeskNaija", planTier: "Pro", leadScore: 82, opportunity: "Annual plan upgrade", source: "Organic search" },
  { device: "Mobile", browser: "Chrome", city: "Abuja", country: "Nigeria", ipAddress: "105.112.31.207", screen: "390x844", language: "en-NG", referrer: "https://twitter.com/", landingPage: "https://desknaija.demo/", currentUrl: "https://desknaija.demo/help/whatsapp-notifications", pageTitle: "WhatsApp notifications - DeskNaija", planTier: "Starter", leadScore: 54, opportunity: "Paid plan trial", source: "Social media" },
  { device: "Desktop", browser: "Edge", city: "Port Harcourt", country: "Nigeria", ipAddress: "102.89.33.146", screen: "1920x1080", language: "en-GB", referrer: "https://www.bing.com/", landingPage: "https://desknaija.demo/", currentUrl: "https://desknaija.demo/help/refund-timeline", pageTitle: "Refund timeline - DeskNaija", planTier: "Growth", leadScore: 71, opportunity: "Add-on seats", source: "Paid search" },
  { device: "Tablet", browser: "Safari", city: "Ibadan", country: "Nigeria", ipAddress: "154.160.12.88", screen: "820x1180", language: "en-NG", referrer: "direct", landingPage: "https://desknaija.demo/", currentUrl: "https://desknaija.demo/help/understanding-invoice", pageTitle: "Invoices - DeskNaija", planTier: "Pro", leadScore: 66, opportunity: "Billing expansion", source: "Direct" },
];

function mergeMissing(base, extra) {
  const out = { ...(base && typeof base === "object" ? base : {}) };
  for (const [key, value] of Object.entries(extra)) {
    if (out[key] === undefined || out[key] === null) out[key] = value;
  }
  return out;
}

async function main() {
  const [tenant] = await sql`select id, slug, settings from tenants where slug = 'desknaija-demo' limit 1`;
  if (!tenant) throw new Error("Demo tenant desknaija-demo not found - run npm run db:seed first");
  const settings = tenant.settings && typeof tenant.settings === "object" ? tenant.settings : {};
  const existingWidget = settings.widget && typeof settings.widget === "object" ? settings.widget : {};
  const nextSettings = { ...settings, widget: { ...DEFAULT_WIDGET, ...existingWidget } };
  await sql`update tenants set settings = ${sql.json(nextSettings)}, updated_at = now() where id = ${tenant.id}`;
  console.log("widget settings applied");

  const [owner] = await sql`select id from users where tenant_id = ${tenant.id} and email = 'admin@desknaija.demo' limit 1`;
  const actorId = owner?.id ?? null;
  const existingTriggers = await sql`select name from chat_engagement_triggers where tenant_id = ${tenant.id}`;
  const have = new Set(existingTriggers.map((r) => r.name));
  for (const t of DEFAULT_TRIGGERS) {
    if (have.has(t.name)) continue;
    await sql`
      insert into chat_engagement_triggers (tenant_id, name, kind, status, config, message, priority, created_by)
      values (${tenant.id}, ${t.name}, ${t.kind}, 'active', ${sql.json(t.config)}, ${t.message}, ${t.priority}, ${actorId})
    `;
    console.log("trigger added:", t.name);
  }

  const visitors = await sql`select id, name, email, session_id, device, browser, city, country, ip_address, metadata from chat_visitors where tenant_id = ${tenant.id}`;
  let enriched = 0;
  for (let i = 0; i < visitors.length; i++) {
    const v = visitors[i];
    const profile = PROFILE_POOL[i % PROFILE_POOL.length];
    const isNamed = v.name && !/Tester|E2E|CSAT/i.test(v.name);
    const pick = isNamed ? PROFILE_POOL[0] : profile;
    const meta = v.metadata && typeof v.metadata === "object" ? v.metadata : {};

    const context = mergeMissing(meta.context, {
      currentUrl: pick.currentUrl,
      pageTitle: pick.pageTitle,
      referrer: pick.referrer,
      landingPage: pick.landingPage,
      pageViews: 1 + (i % 4),
      screen: pick.screen,
      language: pick.language,
      visitDurationMs: 45_000 + ((i * 17_000) % 180_000),
      scrollPercent: 25 + ((i * 13) % 70),
    });
    const nextMeta = {
      ...meta,
      context,
      planTier: meta.planTier ?? pick.planTier,
      leadScore: meta.leadScore ?? pick.leadScore,
      opportunity: meta.opportunity ?? pick.opportunity,
      source: meta.source ?? pick.source,
    };

    const next = {
      device: v.device ?? pick.device,
      browser: v.browser ?? pick.browser,
      city: v.city ?? pick.city,
      country: v.country ?? pick.country,
      ip_address: v.ip_address ?? pick.ipAddress,
      metadata: nextMeta,
    };
    const changed =
      next.device !== v.device ||
      next.browser !== v.browser ||
      next.city !== v.city ||
      next.country !== v.country ||
      next.ip_address !== v.ip_address ||
      JSON.stringify(nextMeta) !== JSON.stringify(meta);
    if (!changed) continue;
    await sql`
      update chat_visitors
      set device = ${next.device}, browser = ${next.browser}, city = ${next.city}, country = ${next.country},
          ip_address = ${next.ip_address}, metadata = ${sql.json(nextMeta)}
      where id = ${v.id}
    `;
    enriched++;
  }
  console.log(`visitors enriched: ${enriched}/${visitors.length}`);
}

try {
  await main();
  console.log("Live chat demo backfill complete.");
} finally {
  await sql.end({ timeout: 5 });
}
