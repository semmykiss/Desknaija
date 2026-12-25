const base = "http://localhost:3000";
const H = { "content-type": "application/json", "x-desknija-tenant": "desknaija-demo" };
async function json(res) { try { return await res.json(); } catch { return null; } }

(async () => {
  const sid = "sse-delivery-" + Date.now();
  // Visitor + conversation
  await fetch(base + "/api/chat/widget/visitor", { method: "POST", headers: H, body: JSON.stringify({ sessionId: sid, name: "Delivery Test" }) });
  const cRes = await fetch(base + "/api/chat/widget/conversations", { method: "POST", headers: H, body: JSON.stringify({ sessionId: sid, initialMessage: "first" }) });
  const conv = (await json(cRes)).conversation;

  // Agent auth
  const jar = new Map();
  const store = (res) => { for (const c of res.headers.getSetCookie ? res.headers.getSetCookie() : []) { const [p] = c.split(";"); const i = p.indexOf("="); if (i > -1) jar.set(p.slice(0, i), p.slice(i + 1)); } };
  const hdr = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  const csrf = await fetch(base + "/api/auth/csrf", { redirect: "manual" }); store(csrf);
  const { csrfToken } = await csrf.json();
  const login = await fetch(base + "/api/auth/callback/credentials", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", cookie: hdr() }, body: new URLSearchParams({ csrfToken, email: "admin@desknaija.demo", password: "password123" }), redirect: "manual" }); store(login);

  // Open SSE stream
  const streamRes = await fetch(base + `/api/chat/conversations/${conv.id}/stream`, { headers: { cookie: hdr() } });
  const reader = streamRes.body.getReader();
  const dec = new TextDecoder();

  // Read initial ready event
  await reader.read();

  // Agent sends a message via the widget message API (as a customer) → should arrive on SSE
  const sendPromise = fetch(base + `/api/chat/widget/conversations/${conv.id}/messages`, {
    method: "POST", headers: H, body: JSON.stringify({ sessionId: sid, body: "instant delivery test" }),
  });

  const start = Date.now();
  let delivered = "";
  try {
    while (Date.now() - start < 4000) {
      const { value, done } = await Promise.race([
        reader.read(),
        new Promise((r) => setTimeout(() => r({ value: new Uint8Array(), done: false }), 500)),
      ]);
      if (done) break;
      delivered += dec.decode(value);
      if (delivered.includes("instant delivery test")) break;
    }
  } catch (e) { delivered = "ERR: " + e.message; }
  await sendPromise;

  const ok = delivered.includes("instant delivery test");
  console.log(`${ok ? "PASS" : "FAIL"}  SSE: message delivered instantly (${Date.now() - start}ms)`);
  console.log("   payload:", delivered.replace(/\n/g, " ").slice(0, 160));
  reader.cancel().catch(() => {});
  process.exit(ok ? 0 : 1);
})();