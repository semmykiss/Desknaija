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
  const sessionId = "csat-test-" + Date.now();

  // 1. Status endpoint reports agent availability
  const status = await fetch(base + "/api/chat/widget/status", { headers: widgetHeaders });
  const statusData = await json(status);
  log("status: agentsOnline reported", status.status === 200 && typeof statusData?.agentsOnline === "number", `agentsOnline=${statusData?.agentsOnline} online=${statusData?.online}`);

  // 2. Create visitor + OFFLINE conversation
  await fetch(base + "/api/chat/widget/visitor", {
    method: "POST", headers: widgetHeaders,
    body: JSON.stringify({ sessionId, name: "CSAT Tester" }),
  });
  const cRes = await fetch(base + "/api/chat/widget/conversations", {
    method: "POST", headers: widgetHeaders,
    body: JSON.stringify({ sessionId, subject: "Offline message", initialMessage: "Hi, I'm leaving this offline.", offline: true }),
  });
  const cData = await json(cRes);
  const convId = cData?.conversation?.id;
  log("offline: conversation flagged", cRes.status === 201 && cData?.conversation?.offline === true, `offline=${cData?.conversation?.offline}`);

  // 3. Agent login + resolve the conversation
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

  const resolve = await fetch(base + `/api/chat/conversations/${convId}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", cookie: hdr() },
    body: JSON.stringify({ status: "resolved" }),
  });
  log("agent: resolved conversation", resolve.status === 200, `status=${resolve.status}`);

  // 4. Widget sees resolved status in messages response
  const msgs = await fetch(base + `/api/chat/widget/conversations/${convId}/messages?sessionId=${sessionId}`, { headers: widgetHeaders });
  const msgsData = await json(msgs);
  log("widget: sees resolved status", msgs.status === 200 && msgsData?.status === "resolved", `status=${msgsData?.status}`);

  // 5. Widget submits CSAT rating + comment
  const csat = await fetch(base + `/api/chat/widget/conversations/${convId}/csat`, {
    method: "POST", headers: widgetHeaders,
    body: JSON.stringify({ sessionId, rating: 5, comment: "Great support!" }),
  });
  const csatData = await json(csat);
  log("csat: rating submitted", csat.status === 200 && csatData?.csatRating === 5, `rating=${csatData?.csatRating}`);

  // 6. CSAT rejects invalid rating
  const badCsat = await fetch(base + `/api/chat/widget/conversations/${convId}/csat`, {
    method: "POST", headers: widgetHeaders,
    body: JSON.stringify({ sessionId, rating: 9 }),
  });
  log("csat: rejects invalid rating", badCsat.status === 400, `status=${badCsat.status}`);

  // 7. Agent sees the CSAT rating on the conversation
  const convGet = await fetch(base + `/api/chat/conversations/${convId}`, { headers: { cookie: hdr() } });
  const convData = await json(convGet);
  const rating = convData?.conversation?.conversation?.csatRating;
  log("agent: sees CSAT rating", convGet.status === 200 && rating === 5, `csatRating=${rating}`);

  // 8. Widget messages response now includes csatRating
  const msgs2 = await fetch(base + `/api/chat/widget/conversations/${convId}/messages?sessionId=${sessionId}`, { headers: widgetHeaders });
  const msgs2Data = await json(msgs2);
  log("widget: sees own csatRating", msgs2.status === 200 && msgs2Data?.csatRating === 5, `csatRating=${msgs2Data?.csatRating}`);

  // 9. Agent chat detail page renders
  const page = await fetch(base + `/dashboard/chat/${convId}`, { redirect: "manual", headers: { cookie: hdr() } });
  const pageText = await page.text();
  const isErr = /Application error|Internal Server Error/.test(pageText) || page.status >= 500;
  log("agent: chat detail page OK", page.status === 200 && !isErr, `status=${page.status}`);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();