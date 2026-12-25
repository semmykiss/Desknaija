/**
 * Phase 3-LC Tier 3 — real-time chat push: pure SSE framing/cursor/presence
 * helpers + replayable event bus. No DB or network.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SSE_HEADERS,
  SSE_HEARTBEAT,
  TYPING_INDICATOR_MS,
  activeVisitorSessions,
  encodeSseEvent,
  inboxEventVisibleTo,
  parseLastEventId,
  sessionFromVisitorPresenceKey,
  visitorPresenceKey,
  visitorPresencePrefix,
} from "@/lib/chat-stream";
import {
  CHAT_EVENT_REPLAY_MAX,
  CHAT_EVENT_REPLAY_MS,
  inboxChannelKey,
  listenerCount,
  publish,
  publishChannel,
  publishInbox,
  publishVisitor,
  replayChannel,
  resetChatEventBus,
  subscribe,
  subscribeChannel,
  subscribeInbox,
  subscribeVisitor,
  visitorChannelKey,
  type BufferedChatEvent,
} from "@/lib/chat-events";

afterEach(() => {
  resetChatEventBus();
  vi.useRealTimers();
});

describe("SSE framing", () => {
  it("serializes id, event and JSON data frames", () => {
    expect(encodeSseEvent({ event: "ready", data: { ok: true } })).toBe(
      'event: ready\ndata: {"ok":true}\n\n'
    );
    expect(encodeSseEvent({ id: 7, event: "message", data: "hi" })).toBe(
      'id: 7\nevent: message\ndata: "hi"\n\n'
    );
    expect(encodeSseEvent({ id: null, event: "x", data: null })).toBe("event: x\ndata: null\n\n");
    expect(encodeSseEvent({ id: "  ", event: "x", data: [] })).toBe("event: x\ndata: []\n\n");
  });

  it("strips line breaks from ids/events so frames cannot be injected", () => {
    const frame = encodeSseEvent({ id: "1\nevent: evil", event: "ok\r\ndata: x", data: 1 });
    expect(frame).toBe("id: 1event: evil\nevent: okdata: x\ndata: 1\n\n");
    expect(frame.split("\n").filter((l) => l.startsWith("data: "))).toEqual(["data: 1"]);
    expect(frame.split("\n").filter((l) => l.startsWith("event: "))).toEqual(["event: okdata: x"]);
  });

  it("advertises the SSE headers and heartbeat frame", () => {
    expect(SSE_HEADERS["Content-Type"]).toContain("text/event-stream");
    expect(SSE_HEADERS["Cache-Control"]).toBe("no-cache, no-transform");
    expect(SSE_HEADERS["X-Accel-Buffering"]).toBe("no");
    expect(SSE_HEADERS.Connection).toBe("keep-alive");
    expect(SSE_HEARTBEAT).toBe(": ping\n\n");
  });
});

describe("parseLastEventId", () => {
  it("prefers a numeric header, then the query fallback", () => {
    expect(parseLastEventId("42", "7")).toBe(42);
    expect(parseLastEventId(null, "12")).toBe(12);
    expect(parseLastEventId("  ", " 9 ")).toBe(9);
    expect(parseLastEventId(undefined, undefined)).toBeNull();
  });

  it("ignores non-numeric, zero and negative cursors", () => {
    expect(parseLastEventId("abc")).toBeNull();
    expect(parseLastEventId("0")).toBeNull();
    expect(parseLastEventId("-5")).toBeNull();
    expect(parseLastEventId("1.5")).toBeNull();
    expect(parseLastEventId("1234567890123")).toBeNull();
    expect(parseLastEventId("12abc", "nope")).toBeNull();
  });
});

describe("inbox access filtering", () => {
  it("lets tenant-scoped agents see every event", () => {
    expect(inboxEventVisibleTo(null, { assigneeId: "someone-else" })).toBe(true);
    expect(inboxEventVisibleTo(undefined, { assigneeId: "x" })).toBe(true);
  });

  it("limits restricted agents to unassigned or own conversations", () => {
    expect(inboxEventVisibleTo("me", { assigneeId: null })).toBe(true);
    expect(inboxEventVisibleTo("me", { assigneeId: "me" })).toBe(true);
    expect(inboxEventVisibleTo("me", { assigneeId: "other" })).toBe(false);
    // Events without an assignee field are tenant-wide (availability etc.).
    expect(inboxEventVisibleTo("me", { agentsOnline: 2 })).toBe(true);
    expect(inboxEventVisibleTo("me", null)).toBe(true);
    expect(inboxEventVisibleTo("me", "payload")).toBe(true);
  });
});

describe("visitor presence keys", () => {
  it("round-trips session ids safely", () => {
    const key = visitorPresenceKey("tenant-1", "sess/with spaces&?");
    expect(key.startsWith(visitorPresencePrefix("tenant-1"))).toBe(true);
    expect(sessionFromVisitorPresenceKey("tenant-1", key)).toBe("sess/with spaces&?");
    expect(sessionFromVisitorPresenceKey("tenant-2", key)).toBeNull();
    expect(sessionFromVisitorPresenceKey("tenant-1", "visitor:tenant-1:")).toBeNull();
    expect(sessionFromVisitorPresenceKey("tenant-1", "nope")).toBeNull();
    expect(sessionFromVisitorPresenceKey("tenant-1", "visitor:tenant-1:%E0%A4%A")).toBeNull();
  });

  it("extracts active sessions only for the requested tenant", () => {
    const keys = [
      visitorPresenceKey("t1", "a"),
      visitorPresenceKey("t2", "b"),
      visitorPresenceKey("t1", "c d"),
      "visitor:someone",
    ];
    expect(activeVisitorSessions("t1", keys)).toEqual(["a", "c d"]);
    expect(activeVisitorSessions("t3", keys)).toEqual([]);
    expect(TYPING_INDICATOR_MS).toBe(6000);
  });
});

describe("conversation bus (existing API unchanged)", () => {
  it("fans out per-conversation events and unsubscribes cleanly", () => {
    const seen: Array<[string, unknown]> = [];
    const off = subscribe("conv-1", (evt) => seen.push([evt.type, evt.payload]));
    publish("conv-1", "message", { id: "m1" });
    publish("conv-2", "message", { id: "m2" });
    expect(seen).toEqual([["message", { id: "m1" }]]);
    off();
    publish("conv-1", "message", { id: "m3" });
    expect(seen).toHaveLength(1);
    expect(listenerCount("conv-1")).toBe(0);
  });

  it("isolates a throwing listener", () => {
    const seen: string[] = [];
    const offBad = subscribe("conv-x", () => {
      throw new Error("boom");
    });
    const offGood = subscribe("conv-x", (evt) => seen.push(evt.type));
    publish("conv-x", "typing", { who: "agent" });
    expect(seen).toEqual(["typing"]);
    offBad();
    offGood();
  });
});

describe("replayable channels (inbox + visitor)", () => {
  it("assigns monotonic ids per channel and isolates tenants/sessions", () => {
    expect(inboxChannelKey("t1")).toBe("inbox:t1");
    expect(visitorChannelKey("t1", "s1")).toBe("visitor:t1:s1");
    expect(publishInbox("t1", "a", { n: 1 })).toBe(1);
    expect(publishInbox("t1", "b", { n: 2 })).toBe(2);
    expect(publishInbox("t2", "a", { n: 9 })).toBe(1);
    expect(publishVisitor("t1", "s1", "status", { online: true })).toBe(1);
    expect(publishVisitor("t1", "s2", "status", { online: false })).toBe(1);
  });

  it("delivers live events with their id and type", () => {
    const got: BufferedChatEvent[] = [];
    const sub = subscribeInbox("t1", (evt) => got.push(evt));
    publishInbox("t1", "conversation.created", { conversationId: "c1" });
    publishInbox("t2", "conversation.created", { conversationId: "c2" });
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({
      id: 1,
      type: "conversation.created",
      payload: { conversationId: "c1" },
    });
    expect(typeof got[0].at).toBe("number");
    sub.unsubscribe();
    publishInbox("t1", "typing", { conversationId: "c1" });
    expect(got).toHaveLength(1);
  });

  it("starts live-only without a cursor and replays newer events with one", () => {
    publishInbox("t1", "a", { n: 1 });
    publishInbox("t1", "b", { n: 2 });
    publishInbox("t1", "c", { n: 3 });

    const fresh: BufferedChatEvent[] = [];
    const freshSub = subscribeInbox("t1", (e) => fresh.push(e));
    expect(freshSub.missed).toEqual([]);
    expect(freshSub.latestId).toBe(3);
    freshSub.unsubscribe();

    const resumed: BufferedChatEvent[] = [];
    const resumedSub = subscribeInbox("t1", (e) => resumed.push(e), 1);
    expect(resumedSub.missed.map((e) => e.id)).toEqual([2, 3]);
    expect(resumed.map((e) => e.id)).toEqual([2, 3]);
    publishInbox("t1", "d", { n: 4 });
    expect(resumed.map((e) => e.id)).toEqual([2, 3, 4]);
    resumedSub.unsubscribe();
  });

  it("replays nothing for an up-to-date or future cursor", () => {
    publishInbox("t1", "a", { n: 1 });
    const upToDate = subscribeInbox("t1", () => {}, 1);
    expect(upToDate.missed).toEqual([]);
    upToDate.unsubscribe();
    const future = subscribeInbox("t1", () => {}, 999);
    expect(future.missed).toEqual([]);
    future.unsubscribe();
  });

  it("caps retained events while keeping increasing ids", () => {
    for (let i = 0; i < CHAT_EVENT_REPLAY_MAX + 25; i++) {
      publishChannel("inbox:cap", "tick", { i });
    }
    const replay = replayChannel("inbox:cap", 0);
    expect(replay.events).toHaveLength(CHAT_EVENT_REPLAY_MAX);
    expect(replay.latestId).toBe(CHAT_EVENT_REPLAY_MAX + 25);
    expect(replay.events[0].id).toBe(26);
  });

  it("expires buffered events after the replay window", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-01T12:00:00Z"));
    publishVisitor("t1", "s1", "engagement", { message: "Hi" });
    vi.advanceTimersByTime(CHAT_EVENT_REPLAY_MS + 1);
    const replay = replayChannel("visitor:t1:s1", 0);
    expect(replay.events).toEqual([]);
    expect(replay.latestId).toBe(1);
    const sub = subscribeVisitor("t1", "s1", () => {}, 0);
    expect(sub.missed).toEqual([]);
    sub.unsubscribe();
  });

  it("removes empty channel state once the last subscriber leaves", () => {
    const sub = subscribeChannel("inbox:gc", () => {});
    expect(listenerCount("inbox:gc")).toBe(1);
    sub.unsubscribe();
    expect(listenerCount("inbox:gc")).toBe(0);
    expect(replayChannel("inbox:gc", 0).latestId).toBe(0);
  });
});
