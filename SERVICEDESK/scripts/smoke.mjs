const base = "http://localhost:3000";
const cookieJar = new Map();
function storeCookies(res) {
  const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  for (const c of setCookies) {
    const [pair] = c.split(";");
    const idx = pair.indexOf("=");
    if (idx > -1) cookieJar.set(pair.slice(0, idx), pair.slice(idx + 1));
  }
}
function cookieHeader() {
  return [...cookieJar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}
async function login() {
  const csrfRes = await fetch(base + "/api/auth/csrf", { redirect: "manual" });
  storeCookies(csrfRes);
  const { csrfToken } = await csrfRes.json();
  const body = new URLSearchParams({ csrfToken, email: "admin@desknaija.demo", password: "password123" });
  const res = await fetch(base + "/api/auth/callback/credentials", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: cookieHeader() },
    body,
    redirect: "manual",
  });
  storeCookies(res);
}
await login();
const paths = [
  "/dashboard",
  "/dashboard/tickets",
  "/dashboard/tickets/new",
  "/dashboard/agents",
  "/dashboard/automations",
  "/dashboard/sla",
  "/dashboard/canned",
  "/dashboard/knowledge",
  "/dashboard/customers",
  "/dashboard/analytics",
  "/dashboard/settings",
  "/dashboard/chat",
  "/dashboard/organisation",
  "/dashboard/services",
  "/portal",
  "/portal/services",
  "/login",
];
let failures = 0;
for (const p of paths) {
  try {
    const res = await fetch(base + p, { redirect: "manual", headers: { cookie: cookieHeader() } });
    const text = await res.text();
    const isErr = /Application error|Internal Server Error/.test(text) || res.status >= 500;
    console.log(`${res.status} ${isErr ? "ERR" : "OK "} ${p}`);
    if (isErr) {
      failures++;
      console.log("    ", text.slice(0, 300).replace(/\s+/g, " "));
    }
  } catch (e) {
    failures++;
    console.log(`FAIL ${p}: ${e.message}`);
  }
}
process.exit(failures > 0 ? 1 : 0);