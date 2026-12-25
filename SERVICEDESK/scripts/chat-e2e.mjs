const base = "http://localhost:3000";
const results = [];
function log(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}

async function json(res) {
  try { return await res.json(); } catch { return null; }
}

(async () => {
  // ---- Widget flow (public, no auth) ----
  const widgetHeaders = { "content-type": "application/json", "x-desknija-tenant": "desknaija-demo" };
  const sessionId = "e2e-test-" + Date.now();

  // 1. Create visitor
  const vRes = await fetch(base + "/api/chat/widget/visitor", {
    method: "POST",
    headers: widgetHeaders,
    body: JSON.stringify({ sessionId, name: "E2E Visitor", email: "e2e@example.com" }),
  });
  const vData = await json(vRes);
  log("widget: create visitor", vRes.status === 201 && !!vData?.visitor?.id, `status=${vRes.status} visitor=${vData?.visitor?.id ?? "none"}`);

  // 2. Create conversation with initial message (simulates widget first send)
  const cRes = await fetch(base + "/api/chat/widget/conversations", {
    method: "POST",
    headers: widgetHeaders,
    body: JSON.stringify({ sessionId, subject: "E2E test chat", initialMessage: "Hello from the widget!" }),
  });
  const cData = await json(cRes);
  const convId = cData?.conversation?.id;
  log("widget: create conversation", cRes.status === 201 && !!convId, `status=${cRes.status} conv=${convId ?? "none"}`);

  // 3. Widget GET messages (the new endpoint)
  const mRes = await fetch(base + `/api/chat/widget/conversations/${convId}/messages?sessionId=${sessionId}`, { headers: widgetHeaders });
  const mData = await json(mRes);
  log("widget: get messages", mRes.status === 200 && (mData?.messages?.length ?? 0) >= 1, `status=${mRes.status} count=${mData?.messages?.length ?? 0}`);

  // 4. Widget sends a follow-up message
  const sRes = await fetch(base + `/api/chat/widget/conversations/${convId}/messages`, {
    method: "POST",
    headers: widgetHeaders,
    body: JSON.stringify({ sessionId, body: "Any update?" }),
  });
  log("widget: send message", sRes.status === 201, `status=${sRes.status}`);

  // ---- Agent flow (authenticated) ----
  const cookieJar = new Map();
  const storeCookies = (res) => {
    for (const c of res.headers.getSetCookie ? res.headers.getSetCookie() : []) {
      const [pair] = c.split(";");
      const idx = pair.indexOf("=");
      if (idx > -1) cookieJar.set(pair.slice(0, idx), pair.slice(idx + 1));
    }
  };
  const cookieHeader = () => [...cookieJar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");

  const csrfRes = await fetch(base + "/api/auth/csrf", { redirect: "manual" });
  storeCookies(csrfRes);
  const { csrfToken } = await json(csrfRes);
  const loginRes = await fetch(base + "/api/auth/callback/credentials", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: cookieHeader() },
    body: new URLSearchParams({ csrfToken, email: "admin@desknaija.demo", password: "password123" }),
    redirect: "manual",
  });
  storeCookies(loginRes);
  log("auth: login", loginRes.status === 302, `status=${loginRes.status}`);

  // 5. Agent inbox shows the conversation + unread count
  const inboxRes = await fetch(base + "/api/chat/conversations?status=open&limit=100", { headers: { cookie: cookieHeader() } });
  const inboxData = await json(inboxRes);
  const found = (inboxData?.conversations ?? []).some((c) => c.conversation.id === convId);
  log("agent: conversation in inbox", inboxRes.status === 200 && found, `status=${inboxRes.status} found=${found} unread=${inboxData?.unreadCount}`);

  // 6. Agent replies
  const replyRes = await fetch(base + `/api/chat/conversations/${convId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: cookieHeader() },
    body: JSON.stringify({ authorType: "agent", authorName: "Ada Okafor", body: "Hi! Thanks for reaching out — how can I help?" }),
  });
  log("agent: reply", replyRes.status === 201, `status=${replyRes.status}`);

  // 7. Agent assigns to self
  const sessRes = await fetch(base + "/api/auth/session", { headers: { cookie: cookieHeader() } });
  const sess = await json(sessRes);
  const assignRes = await fetch(base + `/api/chat/conversations/${convId}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", cookie: cookieHeader() },
    body: JSON.stringify({ assigneeId: sess?.user?.id }),
  });
  log("agent: assign to self", assignRes.status === 200, `status=${assignRes.status}`);

  // 8. Widget polls and sees the agent reply
  const finalRes = await fetch(base + `/api/chat/widget/conversations/${convId}/messages?sessionId=${sessionId}`, { headers: widgetHeaders });
  const finalData = await json(finalRes);
  const sawAgentReply = (finalData?.messages ?? []).some((m) => m.authorType === "agent");
  log("widget: sees agent reply", finalRes.status === 200 && sawAgentReply, `status=${finalRes.status} agentMsgs=${(finalData?.messages ?? []).filter((m) => m.authorType === "agent").length}`);

  // 9. Widget demo page renders
  const demoRes = await fetch(base + "/widget-demo", { redirect: "manual" });
  const demoText = await demoRes.text();
  log("widget: demo page", demoRes.status === 200 && demoText.includes("widget.js"), `status=${demoRes.status}`);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();