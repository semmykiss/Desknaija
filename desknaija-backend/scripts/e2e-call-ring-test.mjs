/**
 * End-to-end test of the incoming-call ring path, including reconnect replay.
 *
 * Phase A (live ring):  agent stream open -> visitor invite -> ring arrives.
 * Phase B (gap replay): stream CLOSED -> visitor invite -> stream reopened
 *                        with ?after=<lastId> -> missed invite is replayed.
 *
 * Usage: node scripts/tmp-e2e-ring-test.mjs [email] [password] [baseUrl]
 */
const EMAIL = process.argv[2] ?? "admin@desknaija.demo";
const PASSWORD = process.argv[3] ?? "password123";
const BASE = process.argv[4] ?? "http://127.0.0.1:3000";

const cookies = new Map();
function storeCookies(res) {
  const list = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  for (const c of list) {
    const [pair] = c.split(";");
    const i = pair.indexOf("=");
    if (i > -1) cookies.set(pair.slice(0, i), pair.slice(i + 1));
  }
}
function cookieHeader() {
  return [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}
async function req(path, opts = {}) {
  const headers = { ...(opts.headers ?? {}) };
  const cookie = cookieHeader();
  if (cookie) headers.cookie = cookie;
  let body;
  if (opts.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  const res = await fetch(BASE + path, {
    method: opts.method ?? "GET",
    headers,
    body,
    redirect: "manual",
  });
  storeCookies(res);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text.slice(0, 200) };
  }
  return { status: res.status, body: json };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Open the agent call stream, collecting events until aborted. */
function openStream(afterId) {
  const events = [];
  const state = { lastId: 0 };
  const controller = new AbortController();
  const url =
    afterId && afterId > 0
      ? `/api/chat/calls/stream?after=${afterId}`
      : "/api/chat/calls/stream";
  const promise = (async () => {
    try {
      const res = await fetch(BASE + url, {
        headers: { cookie: cookieHeader(), accept: "text/event-stream" },
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        console.log(`   stream status=${res.status}`);
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf("\n\n")) >= 0) {
          const chunk = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          // Reset per SSE frame (not per chunk): a chunk can contain the
          // ready frame plus several replayed frames back-to-back.
          let eventId = null;
          let eventType = "message";
          let data = "";
          for (const line of chunk.split("\n")) {
            if (line.startsWith("id:")) eventId = Number(line.slice(3).trim());
            if (line.startsWith("event:")) eventType = line.slice(6).trim();
            if (line.startsWith("data:")) data += line.slice(5).trim();
          }
          if (eventId !== null && eventId > state.lastId) state.lastId = eventId;
          if (eventType === "call" && data) {
            try {
              events.push(JSON.parse(data));
            } catch {}
          }
        }
      }
    } catch (e) {
      if (e.name !== "AbortError") console.log("   stream error:", e.message);
    }
  })();
  return { events, state, controller, promise };
}

async function main() {
  // Login
  const csrf = await req("/api/auth/csrf");
  if (!csrf.body?.csrfToken) throw new Error("csrf failed");
  const form = new URLSearchParams({
    csrfToken: csrf.body.csrfToken,
    email: EMAIL,
    password: PASSWORD,
  });
  const loginRes = await fetch(BASE + "/api/auth/callback/credentials", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      cookie: cookieHeader(),
    },
    body: form,
    redirect: "manual",
  });
  storeCookies(loginRes);
  const session = await req("/api/auth/session");
  const me = session.body?.user;
  if (!me?.email) throw new Error("login failed");
  console.log(`logged in as ${me.email} (id=${me.id})`);

  // Visitor + conversation
  const sessionId = `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  await req("/api/chat/widget/visitor", {
    method: "POST",
    body: { sessionId, name: "E2E Ring Tester" },
  });
  const convRes = await req("/api/chat/widget/conversations", {
    method: "POST",
    body: { sessionId, subject: "E2E call ring test" },
  });
  const convId = convRes.body?.conversation?.id ?? convRes.body?.id;
  if (!convId) throw new Error("no conversation: " + JSON.stringify(convRes.body));
  console.log(`conversation ${convId}`);

  const sendInvite = async (label) => {
    const callId = `e2e-call-${Date.now()}-${label}`;
    const res = await req(`/api/chat/widget/conversations/${convId}/call`, {
      method: "POST",
      body: { sessionId, action: "invite", callId },
    });
    console.log(`invite[${label}] status=${res.status}`);
    return callId;
  };
  const endCall = (callId) =>
    req(`/api/chat/widget/conversations/${convId}/call`, {
      method: "POST",
      body: { sessionId, action: "end", callId, reason: "cancelled" },
    });

  /* ---- Phase A: live ring ---- */
  console.log("PHASE A: live ring with stream open");
  const a = openStream(null);
  await sleep(1500);
  const callA = await sendInvite("A");
  await sleep(2500);
  a.controller.abort();
  await a.promise;
  const ringA = a.events.find((e) => e.action === "invite" && e.callId === callA);
  console.log(
    `  events=${a.events.length} lastId=${a.state.lastId} ringForMe=${
      ringA ? ringA.targetUserId === me.id : false
    }`,
  );
  await endCall(callA);
  await sleep(500);

  /* ---- Phase B: invite while disconnected, then reconnect ---- */
  console.log("PHASE B: missed invite replayed on reconnect");
  const callB = await sendInvite("B"); // nobody listening right now
  await sleep(1000);
  const b = openStream(a.state.lastId); // resume from last seen id
  console.log(`  reconnecting with after=${a.state.lastId}`);
  await sleep(1500);
  // While B is open, fire a second invite so we can compare replay vs live
  // delivery on the same connection.
  const callC = await sendInvite("C");
  await sleep(2000);
  b.controller.abort();
  await b.promise;
  console.log(
    `  phase B events (${b.events.length}):`,
    JSON.stringify(
      b.events.map((e) => ({
        action: e.action,
        callId: e.callId,
        target: e.targetUserId,
      })),
    ),
  );
  const ringB = b.events.find((e) => e.action === "invite" && e.callId === callB);
  const ringC = b.events.find((e) => e.action === "invite" && e.callId === callC);
  console.log(`  replayed invite B: ${!!ringB}, live invite C: ${!!ringC}`);
  await endCall(callB);
  await endCall(callC);

  /* ---- Verdict ---- */
  const passA = !!ringA && ringA.targetUserId === me.id;
  const passB = !!ringB;
  console.log(
    `RESULT: ${passA && passB ? "PASS" : "FAIL"} - live ring=${passA ? "ok" : "MISSING"}, replay after reconnect=${passB ? "ok" : "MISSING"}`,
  );

  // Cleanup test data
  await req("/api/chat/widget/conversations", { method: "GET" }).catch(() => {});
  process.exit(passA && passB ? 0 : 1);
}

main().catch((e) => {
  console.error("E2E error:", e.message);
  process.exit(1);
});