/**
 * Phase 3-LC Tier 3 — real-time chat push (live server, opt-in).
 *
 * Run against a dev server + seeded database:
 *   RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001 npx vitest run tests/chat-stream-http.test.ts
 *
 * Covers the tenant inbox SSE stream (conversation created/updated, message
 * previews, typing, presence, live agent availability, Last-Event-ID replay),
 * the public widget visitor stream (proactive engagement prompts + live
 * availability), access guards and session isolation.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, sleep } from "./http-client";

const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;
const BASE = process.env.RBAC_BASE_URL || "http://localhost:3000";
const TENANT = "desknaija-demo";
const ADMIN_EMAIL = "admin@desknaija.demo";
const ADMIN_PASSWORD = "password123";

const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const sessionId = (name: string) => `sse-${name}-${suffix}`;

type SseFrame = { id?: string; event: string; data: any };

function parseSseFrame(raw: string): SseFrame | null {
  let id: string | undefined;
  let event = "message";
  const dataLines: string[] = [];
  for (const line of raw.split("\n")) {
    if (!line || line.startsWith(":")) continue;
    const i = line.indexOf(":");
    const field = i === -1 ? line : line.slice(0, i);
    const value = i === -1 ? "" : line.slice(i + 1).replace(/^ /, "");
    if (field === "id") id = value;
    else if (field === "event") event = value;
    else if (field === "data") dataLines.push(value);
  }
  if (dataLines.length === 0) return null;
  let data: any = dataLines.join("\n");
  try {
    data = JSON.parse(data);
  } catch {
    /* keep raw text */
  }
  return { id, event, data };
}

/**
 * Open an SSE connection and collect parsed frames. `waitFor` polls the frame
 * buffer (frames arrive asynchronously from a background reader).
 */
function openSse(path: string, headers: Record<string, string> = {}) {
  const controller = new AbortController();
  const frames: SseFrame[] = [];
  let status = 0;
  let settled = false;

  void fetch(`${BASE}${path}`, { headers, signal: controller.signal })
    .then(async (res) => {
      status = res.status;
      settled = true;
      if (!res.ok || !res.body) return;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let idx: number;
          while ((idx = buf.indexOf("\n\n")) >= 0) {
            const raw = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            const frame = parseSseFrame(raw);
            if (frame) frames.push(frame);
          }
        }
      } catch {
        /* aborted by close() */
      }
    })
    .catch(() => {
      settled = true;
    });

  return {
    frames,
    get status() {
      return status;
    },
    async opened(timeoutMs = 30_000) {
      const start = Date.now();
      while (!settled || status === 0) {
        if (Date.now() - start > timeoutMs) throw new Error(`SSE ${path} did not respond in ${timeoutMs}ms`);
        await sleep(20);
      }
      return status;
    },
    async waitFor(pred: (f: SseFrame) => boolean, label: string, timeoutMs = 20_000): Promise<SseFrame> {
      const start = Date.now();
      for (;;) {
        const found = frames.find(pred);
        if (found) return found;
        if (Date.now() - start > timeoutMs) {
          throw new Error(
            `Timed out waiting for ${label} on ${path}. Frames: ${JSON.stringify(frames).slice(0, 1500)}`
          );
        }
        await sleep(25);
      }
    },
    async waitForIndex(pred: (f: SseFrame) => boolean, label: string, timeoutMs = 20_000): Promise<number> {
      await this.waitFor(pred, label, timeoutMs);
      return frames.findIndex(pred);
    },
    close() {
      controller.abort();
    },
  };
}

run("Phase 3-LC Tier 3 real-time chat push (live server)", () => {
  const S: Record<string, any> = {};

  async function createVisitorAndConversation(name: string, session: string, initialMessage?: string) {
    const v = await S.visitor.post("/api/chat/widget/visitor", {
      sessionId: session,
      name: `${name} ${suffix}`,
      email: `${name}.${suffix}@example.test`,
    });
    expect(v.status, JSON.stringify(v.body)).toBe(201);
    const c = await S.visitor.post("/api/chat/widget/conversations", {
      sessionId: session,
      initialMessage,
    });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    return { visitor: v.body.visitor, conversation: c.body.conversation };
  }

  beforeAll(async () => {
    S.agent = new Client("sse-agent");
    await S.agent.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    S.cookie = [...S.agent.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");

    // Unauthenticated widget helper (tenant header + public endpoints).
    S.visitor = {
      async post(path: string, body: unknown, tenant = TENANT) {
        const res = await fetch(`${BASE}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-desknija-tenant": tenant },
          body: JSON.stringify(body),
        });
        const text = await res.text();
        let json: any = null;
        try {
          json = text ? JSON.parse(text) : null;
        } catch {
          json = { raw: text };
        }
        return { status: res.status, body: json };
      },
    };

    // Normalize the signed-in admin to "online" and remember the original state.
    const avail = await S.agent.get("/api/chat/availability");
    S.originalAvailability = avail.body?.availability ?? "online";
    if (S.originalAvailability !== "online") {
      await S.agent.patch("/api/chat/availability", { availability: "online" });
    }
  });

  afterAll(async () => {
    if (S.agent && S.originalAvailability && S.originalAvailability !== "online") {
      await S.agent.patch("/api/chat/availability", { availability: S.originalAvailability });
    }
  });

  it("guards the inbox and visitor streams", async () => {
    // Inbox stream requires a signed-in chat agent.
    const anonInbox = openSse("/api/chat/inbox/stream");
    expect(await anonInbox.opened()).toBe(401);
    anonInbox.close();

    // Visitor stream requires sessionId + known tenant + an existing visitor.
    const noSession = openSse("/api/chat/widget/stream?tenant=desknaija-demo");
    expect(await noSession.opened()).toBe(400);
    noSession.close();

    const badTenant = openSse(`/api/chat/widget/stream?sessionId=${sessionId("bad")}&tenant=no-such-tenant`);
    expect(await badTenant.opened()).toBe(400);
    badTenant.close();

    const unknownVisitor = openSse(
      `/api/chat/widget/stream?sessionId=${sessionId("unknown")}&tenant=desknaija-demo`
    );
    expect(await unknownVisitor.opened()).toBe(403);
    unknownVisitor.close();

    // Signed-in agents get a ready frame with the live snapshot.
    const inbox = openSse("/api/chat/inbox/stream", { cookie: S.cookie });
    expect(await inbox.opened()).toBe(200);
    const ready = await inbox.waitFor((f) => f.event === "ready", "inbox ready");
    expect(typeof ready.data.unreadCount).toBe("number");
    expect(typeof ready.data.agentsOnline).toBe("number");
    expect(Array.isArray(ready.data.activeSessions)).toBe(true);
    expect(ready.id).toBeUndefined();
    inbox.close();
  });

  it("pushes inbox events end-to-end: new chat, messages, typing, presence and availability", async () => {
    const inbox = openSse("/api/chat/inbox/stream", { cookie: S.cookie });
    expect(await inbox.opened()).toBe(200);
    const ready = await inbox.waitFor((f) => f.event === "ready", "inbox ready");

    const session = sessionId("inbox");
    const created = await createVisitorAndConversation("Ngozi", session, "Hello from the SSE test");
    const convId = created.conversation.id as string;
    S.convId = convId;
    S.session = session;

    // New conversation push.
    const createdFrame = await inbox.waitFor(
      (f) => f.event === "conversation.created" && f.data?.conversation?.id === convId,
      "conversation.created"
    );
    expect(createdFrame.data.visitorSession).toBe(session);
    expect(createdFrame.data.visitorName).toBe(`Ngozi ${suffix}`);
    expect(createdFrame.data.conversation.status).toBe("open");
    expect("assigneeId" in createdFrame.data).toBe(true);
    expect(createdFrame.id).toMatch(/^\d+$/);

    // Initial visitor message preview.
    const initialFrame = await inbox.waitFor(
      (f) =>
        f.event === "message" &&
        f.data?.conversationId === convId &&
        f.data?.message?.body === "Hello from the SSE test",
      "visitor message preview"
    );
    expect(initialFrame.data.message.authorType).toBe("customer");
    expect(Number(initialFrame.id)).toBeGreaterThan(Number(createdFrame.id));

    // Agent reply pushed to the inbox too.
    const reply = await S.agent.post(`/api/chat/conversations/${convId}/messages`, {
      authorName: "Demo Owner",
      body: `Agent reply ${suffix}`,
    });
    expect(reply.status, JSON.stringify(reply.body)).toBe(201);
    const replyFrame = await inbox.waitFor(
      (f) => f.event === "message" && f.data?.message?.body === `Agent reply ${suffix}`,
      "agent message preview"
    );
    expect(replyFrame.data.message.authorType).toBe("agent");

    // Visitor typing indicator.
    const typing = await S.visitor.post(`/api/chat/widget/conversations/${convId}/typing`, {
      sessionId: session,
    });
    expect(typing.status).toBe(200);
    const typingFrame = await inbox.waitFor(
      (f) =>
        f.event === "typing" &&
        f.data?.conversationId === convId &&
        f.data?.who === "visitor",
      "visitor typing event"
    );
    expect(typingFrame.data.conversationId).toBe(convId);

    // Live agent availability pushes to the inbox.
    const busy = await S.agent.patch("/api/chat/availability", { availability: "busy" });
    expect(busy.status).toBe(200);
    const busyFrame = await inbox.waitFor(
      (f) => f.event === "agent.updated" && f.data?.availability === "busy",
      "busy availability event"
    );
    expect(busyFrame.data.agentsOnline).toBe(ready.data.agentsOnline - 1);

    const back = await S.agent.patch("/api/chat/availability", { availability: "online" });
    expect(back.status).toBe(200);
    const backFrame = await inbox.waitFor(
      (f) => f.event === "agent.updated" && f.data?.availability === "online",
      "online availability event"
    );
    expect(backFrame.data.agentsOnline).toBe(ready.data.agentsOnline);

    inbox.close();

    // Presence: visitor activity registers the session, included on reconnect.
    const again = openSse("/api/chat/inbox/stream", { cookie: S.cookie });
    expect(await again.opened()).toBe(200);
    const ready2 = await again.waitFor((f) => f.event === "ready", "second inbox ready");
    expect(ready2.data.activeSessions).toContain(session);
    again.close();
  });

  it("replays missed inbox events with Last-Event-ID and starts live-only without it", async () => {
    const first = openSse("/api/chat/inbox/stream", { cookie: S.cookie });
    expect(await first.opened()).toBe(200);
    await first.waitFor((f) => f.event === "ready", "inbox ready");

    const session = sessionId("replay");
    const { conversation } = await createVisitorAndConversation("Chidi", session);
    const convId = conversation.id as string;
    const createdFrame = await first.waitFor(
      (f) => f.event === "conversation.created" && f.data?.conversation?.id === convId,
      "conversation.created"
    );
    const lastEventId = createdFrame.id!;
    expect(lastEventId).toMatch(/^\d+$/);
    first.close();
    await sleep(100);

    // Publish a message while the agent has no stream open: it lands in the
    // short replay buffer of the inbox channel.
    const missedBody = `Missed while offline ${suffix}`;
    const post = await S.visitor.post(`/api/chat/widget/conversations/${convId}/messages`, {
      sessionId: session,
      body: missedBody,
    });
    expect(post.status, JSON.stringify(post.body)).toBe(201);

    // Reconnect with Last-Event-ID: the missed event arrives after ready with a newer id.
    const resumed = openSse("/api/chat/inbox/stream", {
      cookie: S.cookie,
      "last-event-id": lastEventId,
    });
    expect(await resumed.opened()).toBe(200);
    await resumed.waitFor((f) => f.event === "ready", "resumed ready");
    await resumed.waitFor(
      (f) =>
        f.event === "message" &&
        f.data?.conversationId === convId &&
        f.data?.message?.body === missedBody,
      "replayed message event"
    );
    const readyIdx = resumed.frames.findIndex((f) => f.event === "ready");
    const messageIdx = resumed.frames.findIndex(
      (f) => f.event === "message" && f.data?.message?.body === missedBody
    );
    expect(readyIdx).toBeGreaterThanOrEqual(0);
    expect(messageIdx).toBeGreaterThan(readyIdx);
    const replayed = resumed.frames[messageIdx];
    expect(Number(replayed.id)).toBeGreaterThan(Number(lastEventId));
    resumed.close();

    // A fresh connection (no Last-Event-ID) does not replay buffered history.
    const fresh = openSse("/api/chat/inbox/stream", { cookie: S.cookie });
    expect(await fresh.opened()).toBe(200);
    await fresh.waitFor((f) => f.event === "ready", "fresh ready");
    await sleep(700);
    expect(
      fresh.frames.some((f) => f.event === "message" && f.data?.message?.body === missedBody)
    ).toBe(false);
    fresh.close();
  });

  it("pushes engagement prompts and live availability to the visitor stream", async () => {
    const sessionA = sessionId("visA");
    const sessionB = sessionId("visB");
    await createVisitorAndConversation("VisitorA", sessionA);
    // Create visitor B, but no conversation is needed for the stream.
    const vb = await S.visitor.post("/api/chat/widget/visitor", { sessionId: sessionB, name: "VisitorB" });
    expect(vb.status).toBe(201);

    // Create an isolated URL-match trigger for this run (patterns are glob-anchored).
    const path = `/sse-test/${suffix}`;
    const pattern = `https://example.test${path}*`;
    const message = `Need help choosing a plan? (${suffix})`;
    const trigger = await S.agent.post("/api/manage/chat/triggers", {
      name: `SSE test trigger ${suffix}`,
      kind: "url_match",
      config: { pattern },
      message,
      priority: 0,
    });
    expect(trigger.status, JSON.stringify(trigger.body)).toBe(201);
    const triggerId = trigger.body.row.id as string;

    try {
      // Visitor stream A connects with tenant via query param (EventSource can't set headers).
      const streamA = openSse(
        `/api/chat/widget/stream?sessionId=${encodeURIComponent(sessionA)}&tenant=${TENANT}`
      );
      const streamB = openSse(
        `/api/chat/widget/stream?sessionId=${encodeURIComponent(sessionB)}&tenant=${TENANT}`
      );
      expect(await streamA.opened()).toBe(200);
      expect(await streamB.opened()).toBe(200);

      const readyA = await streamA.waitFor((f) => f.event === "ready", "visitor A ready");
      expect(typeof readyA.data.agentsOnline).toBe("number");
      expect(typeof readyA.data.online).toBe("boolean");
      expect(readyA.data.unavailable).toBeUndefined();
      const readyB = await streamB.waitFor((f) => f.event === "ready", "visitor B ready");
      expect(typeof readyB.data.agentsOnline).toBe("number");

      // Trigger fires: prompt is returned in the response and pushed over SSE.
      const engagement = await S.visitor.post("/api/chat/widget/engagement", {
        sessionId: sessionA,
        pageUrl: `https://example.test${path}?sse=${suffix}`,
        secondsOnPage: 2,
        pageViews: 1,
      });
      expect(engagement.status, JSON.stringify(engagement.body)).toBe(200);
      expect(engagement.body.triggered?.id).toBe(triggerId);
      expect(engagement.body.message).toBe(message);

      const promptFrame = await streamA.waitFor(
        (f) => f.event === "engagement" && f.data?.message === message,
        "engagement push"
      );
      expect(promptFrame.data.triggerId).toBe(triggerId);
      expect(promptFrame.id).toMatch(/^\d+$/);

      // Session isolation: visitor B's stream must not receive visitor A's prompt.
      await sleep(500);
      expect(
        streamB.frames.some((f) => f.event === "engagement" && f.data?.message === message)
      ).toBe(false);

      // Live availability: push "status" to visitor streams when an agent changes state.
      const before = readyA.data.agentsOnline as number;
      const busy = await S.agent.patch("/api/chat/availability", { availability: "busy" });
      expect(busy.status).toBe(200);
      const statusA = await streamA.waitFor(
        (f) => f.event === "status" && f.data?.agentsOnline === before - 1,
        "busy status push"
      );
      expect(statusA.data.online).toBe(before - 1 > 0);

      const back = await S.agent.patch("/api/chat/availability", { availability: "online" });
      expect(back.status).toBe(200);
      const statusBack = await streamA.waitFor(
        (f) => f.event === "status" && f.data?.agentsOnline === before,
        "online status push"
      );
      expect(statusBack.data.online).toBe(before > 0);

      // Visitor B also receives the tenant-wide availability change.
      await streamB.waitFor(
        (f) => f.event === "status" && f.data?.agentsOnline === before,
        "tenant-wide status on visitor B"
      );

      streamA.close();
      streamB.close();
    } finally {
      const disabled = await S.agent.patch(`/api/manage/chat/triggers/${triggerId}`, {
        status: "disabled",
      });
      expect(disabled.status).toBe(200);
    }
  });
});
