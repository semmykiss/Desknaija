import { describe, expect, it } from "vitest";
import {
  CHAT_TRANSCRIPT_PREFIX,
  formatChatTranscript,
  isChatTranscriptBody,
  parseChatTranscript,
} from "@/lib/chat-transcript";

describe("chat transcript", () => {
  it("round-trips roles, authors, timestamps and multi-line messages", () => {
    const body = formatChatTranscript([
      { authorType: "customer", authorName: "Ada Bello", body: "Hi there", createdAt: "2026-01-02T09:08:07.000Z" },
      { authorType: "agent", authorName: "Ngozi Eze", body: "Hello!\nHow can I help?", createdAt: "2026-01-02T09:09:00.000Z" },
      { authorType: "system", authorName: "System", body: "Chat ended", createdAt: "2026-01-02T09:10:00.000Z" },
    ]);

    expect(body.startsWith(CHAT_TRANSCRIPT_PREFIX)).toBe(true);
    expect(isChatTranscriptBody(body)).toBe(true);
    expect(parseChatTranscript(body)).toEqual([
      { role: "customer", name: "Ada Bello", body: "Hi there", at: "2026-01-02T09:08:07.000Z" },
      { role: "agent", name: "Ngozi Eze", body: "Hello!\nHow can I help?", at: "2026-01-02T09:09:00.000Z" },
      { role: "system", name: "System", body: "Chat ended", at: "2026-01-02T09:10:00.000Z" },
    ]);
  });

  it("parses legacy single-line transcripts as participant turns", () => {
    const body = `${CHAT_TRANSCRIPT_PREFIX}\nVisitor: old question\nAgent: old answer`;
    expect(parseChatTranscript(body)).toEqual([
      { role: "unknown", name: "Visitor", body: "old question", at: null },
      { role: "unknown", name: "Agent", body: "old answer", at: null },
    ]);
  });

  it("returns an empty list for ordinary ticket messages", () => {
    expect(parseChatTranscript("Just a normal reply")).toEqual([]);
  });
});
