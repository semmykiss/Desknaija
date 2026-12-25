const base = "http://localhost:3000";
const results = [];
function log(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}
async function json(res) {
  try { return await res.json(); } catch { return null; }
}

(async () => {
  const widgetHeaders = { "content-type": "application/json", "x-desknija-tenant": "desknaija-demo" };
  const sessionId = "salesiq-test-" + Date.now();

  // 1. Widget creates visitor WITH SalesIQ-style context metadata
  const vRes = await fetch(base + "/api/chat/widget/visitor", {
    method: "POST",
    headers: widgetHeaders,
    body: JSON.stringify({
      sessionId,
      name: "SalesIQ Tester",
      metadata: {
        context: {
          currentUrl: "https://example.com/pricing",
          pageTitle: "Pricing — Example",
          referrer: "https://google.com",
          landingPage: "https://example.com/",
          pageViews: 3,
          screen: "1920x1080",
          language: "en-NG",
        },
      },
    }),
  });
  const vData = await json(vRes);
  const ctx = vData?.visitor?.metadata?.context;
  log("visitor: context stored", vRes.status === 201 && !!ctx, ctx ? `url=${ctx.currentUrl} pv=${ctx.pageViews}` : "no context");

  // 2. Widget re-registers (updates context, e.g. page navigation)
  const v2 = await fetch(base + "/api/chat/widget/visitor", {
    method: "POST",
    headers: widgetHeaders,
    body: JSON.stringify({
      sessionId,
      metadata: { context: { currentUrl: "https://example.com/checkout", pageTitle: "Checkout", pageViews: 4 } },
    }),
  });
  const v2Data = await json(v2);
  const ctx2 = v2Data?.visitor?.metadata?.context;
  log("visitor: context updated on revisit", v2.status === 201 && ctx2?.currentUrl === "https://example.com/checkout" && ctx2?.pageViews === 4, `url=${ctx2?.currentUrl} pv=${ctx2?.pageViews}`);

  // 3. Create a conversation
  const cRes = await fetch(base + "/api/chat/widget/conversations", {
    method: "POST",
    headers: widgetHeaders,
    body: JSON.stringify({ sessionId, subject: "SalesIQ test", initialMessage: "Hi, I'm on your pricing page!" }),
  });
  const cData = await json(cRes);
  const convId = cData?.conversation?.id;
  log("conversation: created", cRes.status === 201 && !!convId, convId ?? "none");

  // 4. Agent inbox shows visitor context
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

  const convRes = await fetch(base + `/api/chat/conversations/${convId}`, { headers: { cookie: hdr() } });
  const convData = await json(convRes);
  const agentCtx = convData?.conversation?.visitor?.metadata?.context;
  log("agent: sees visitor context", convRes.status === 200 && !!agentCtx, agentCtx ? `url=${agentCtx.currentUrl} referrer=${agentCtx.referrer}` : "no context");

  // 5. Widget sends a typing ping → agent reads visitorTyping.
  // Warm the agent typing route first: on a cold dev server the first compile
  // of the GET route can take longer than the 6s typing TTL, which would make
  // this timing-sensitive assertion fail even though presence works.
  await fetch(base + `/api/chat/conversations/${convId}/typing`, { headers: { cookie: hdr() } });
  await fetch(base + `/api/chat/widget/conversations/${convId}/typing`, {
    method: "POST",
    headers: widgetHeaders,
    body: JSON.stringify({ sessionId }),
  });
  const agentTyping = await fetch(base + `/api/chat/conversations/${convId}/typing`, { headers: { cookie: hdr() } });
  const agentTypingData = await json(agentTyping);
  log("typing: agent sees visitor typing", agentTyping.status === 200 && agentTypingData?.visitorTyping === true, JSON.stringify(agentTypingData));

  // 6. Agent sends a typing ping → widget reads agentTyping via messages response
  await fetch(base + `/api/chat/conversations/${convId}/typing`, { method: "POST", headers: { cookie: hdr() } });
  const widgetMsgs = await fetch(base + `/api/chat/widget/conversations/${convId}/messages?sessionId=${sessionId}`, { headers: widgetHeaders });
  const widgetMsgsData = await json(widgetMsgs);
  log("typing: widget sees agent typing", widgetMsgs.status === 200 && widgetMsgsData?.typing?.agentTyping === true, JSON.stringify(widgetMsgsData?.typing));

  // 7. Agent chat detail page renders with context
  const page = await fetch(base + `/dashboard/chat/${convId}`, { redirect: "manual", headers: { cookie: hdr() } });
  const pageText = await page.text();
  const isErr = /Application error|Internal Server Error/.test(pageText) || page.status >= 500;
  log("agent: chat detail page OK", page.status === 200 && !isErr, `status=${page.status}`);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();