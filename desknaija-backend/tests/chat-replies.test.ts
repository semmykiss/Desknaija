import { describe, expect, it } from "vitest";
import {
  buildReplyPreview,
  remapReplyTarget,
  resolveForkMessages,
  validateReplyTarget,
} from "@/lib/chat-replies";

const target = {
  id: "m1",
  authorType: "customer",
  authorName: "Ada",
  body: "Where is my order?",
  isInternal: false,
};

describe("live chat quoted replies", () => {
  it("builds a compact reply preview from a message row", () => {
    expect(buildReplyPreview(target)).toEqual({
      id: "m1",
      authorType: "customer",
      authorName: "Ada",
      body: "Where is my order?",
      isInternal: false,
    });
    expect(buildReplyPreview({ ...target, isInternal: true }).isInternal).toBe(true);
  });

  it("accepts customer/agent targets for customer-visible replies", () => {
    expect(validateReplyTarget(target, { isInternal: false })).toEqual({ ok: true });
    expect(validateReplyTarget({ ...target, authorType: "agent" }, { isInternal: false })).toEqual({ ok: true });
  });

  it("rejects missing and system targets", () => {
    expect(validateReplyTarget(null, { isInternal: false }).ok).toBe(false);
    const system = validateReplyTarget({ ...target, authorType: "system" }, { isInternal: false });
    expect(system).toEqual({ ok: false, error: "Cannot reply to a system message" });
  });

  it("never lets a customer-visible reply quote an internal note", () => {
    const note = { ...target, isInternal: true };
    expect(validateReplyTarget(note, { isInternal: false })).toEqual({
      ok: false,
      error: "Cannot quote an internal note in a customer-visible reply",
    });
    // Internal staff can quote another internal note privately.
    expect(validateReplyTarget(note, { isInternal: true })).toEqual({ ok: true });
  });
});

describe("live chat forks", () => {
  const messages = [{ id: "a" }, { id: "b" }, { id: "c" }];

  it("copies the whole transcript when no message is selected", () => {
    expect(resolveForkMessages(messages)).toEqual({ ok: true, messages });
    expect(resolveForkMessages(messages, null)).toEqual({ ok: true, messages });
  });

  it("copies through the selected message inclusive", () => {
    const first = resolveForkMessages(messages, "a");
    expect(first.ok && first.messages.map((m) => m.id)).toEqual(["a"]);
    const second = resolveForkMessages(messages, "b");
    expect(second.ok && second.messages.map((m) => m.id)).toEqual(["a", "b"]);
    const last = resolveForkMessages(messages, "c");
    expect(last.ok && last.messages.map((m) => m.id)).toEqual(["a", "b", "c"]);
  });

  it("rejects a selected message outside the source conversation", () => {
    expect(resolveForkMessages(messages, "missing")).toEqual({
      ok: false,
      error: "Message not found in this conversation",
    });
  });

  it("remaps quoted-reply links to the copied message ids", () => {
    const idMap = new Map([
      ["old-a", "new-a"],
      ["old-b", "new-b"],
    ]);
    expect(remapReplyTarget("old-a", idMap)).toBe("new-a");
    expect(remapReplyTarget("old-b", idMap)).toBe("new-b");
    expect(remapReplyTarget("outside", idMap)).toBeNull();
    expect(remapReplyTarget(null, idMap)).toBeNull();
    expect(remapReplyTarget(undefined, idMap)).toBeNull();
  });
});
