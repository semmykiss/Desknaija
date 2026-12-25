const base = "http://localhost:3000";
const results = [];
function log(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}
async function json(res) { try { return await res.json(); } catch { return null; } }

(async () => {
  const H = { "content-type": "application/json", "x-desknija-tenant": "desknaija-demo" };
  const sid = "rt-test-" + Date.now();

  // 1. Visitor with rich device/location context
  const vRes = await fetch(base + "/api/chat/widget/visitor", {
    method: "POST", headers: H,
    body: JSON.stringify({
      sessionId: sid,
      name: "Real Time Tester",
      email: "rt-" + Date.now() + "@example.com",
      city: "Lagos", country: "Nigeria",
      device: "iPhone 15", browser: "Safari",
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1",
      ipAddress: "197.210.1.5",
      metadata: { context: { currentUrl: "https://shop.ng/checkout", pageTitle: "Checkout", pageViews: 4, language: "en-NG" } },
    }),
  });
  const vData = await json(vRes);
  log("visitor: created with rich context", vRes.status === 201 && !!vData?.visitor?.id, vData?.visitor?.id ?? "none");
  const visitorId = vData?.visitor?.id;

  // 2. Contact auto-save (async fire-and-forget — poll a moment)
  await new Promise((r) => setTimeout(r, 1200));
  const jar = new Map();
  const store = (res) => { for (const c of res.headers.getSetCookie ? res.headers.getSetCookie() : []) { const [p] = c.split(";"); const i = p.indexOf("="); if (i > -1) jar.set(p.slice(0, i), p.slice(i + 1)); } };
  const hdr = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  const csrf = await fetch(base + "/api/auth/csrf", { redirect: "manual" }); store(csrf);
  const { csrfToken } = await csrf.json();
  const login = await fetch(base + "/api/auth/callback/credentials", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: hdr() },
    body: new URLSearchParams({ csrfToken, email: "admin@desknaija.demo", password: "password123" }),
    redirect: "manual",
  });
  store(login);

  // Customers page should show this contact with intelligence
  const cust = await fetch(base + "/dashboard/customers", { headers: { cookie: hdr() } });
  const custText = await cust.text();
  log("contact: auto-saved as customer", cust.status === 200 && custText.includes("Real Time Tester"), `status=${cust.status}`);
  log("contact: device/os tracked", /iPhone|iOS|Mobile/i.test(custText), "device info present");
  log("contact: location tracked", custText.includes("Lagos") && custText.includes("Nigeria"), "Lagos, Nigeria");
  log("contact: live context tracked", custText.includes("shop.ng/checkout") || custText.includes("Viewing:"), "current URL");

  // 3. Conversation
  const cRes = await fetch(base + "/api/chat/widget/conversations", {
    method: "POST", headers: H,
    body: JSON.stringify({ sessionId: sid, name: "Real Time Tester", email: vData.visitor.email, initialMessage: "Need realtime please" }),
  });
  const cData = await json(cRes);
  const convId = cData?.conversation?.id;
  log("conversation: created", cRes.status === 201 && !!convId, convId ?? "none");

  // 4. SSE stream connects (agent side) and receives ready
  const streamRes = await fetch(base + `/api/chat/conversations/${convId}/stream`, { headers: { cookie: hdr() } });
  const reader = streamRes.body.getReader();
  const dec = new TextDecoder();
  let first = "";
  try {
    const { value } = await Promise.race([
      reader.read(),
      new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 4000)),
    ]);
    first = dec.decode(value);
  } catch (e) { first = "TIMEOUT"; }
  log("SSE: stream opens with ready event", streamRes.status === 200 && first.includes("ready"), first.replace(/\n/g, " ").slice(0, 80));
  reader.cancel().catch(() => {});

  // 5. Agent chat page renders with panel on right (order classes)
  const page = await fetch(base + `/dashboard/chat/${convId}`, { headers: { cookie: hdr() } });
  const pageText = await page.text();
  log("agent: chat page OK", page.status === 200 && !/Application error/.test(pageText), `status=${page.status}`);
  log("agent: panel moved right (order classes)", pageText.includes("lg:order-2") && pageText.includes("lg:order-1"), "order classes present");

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();