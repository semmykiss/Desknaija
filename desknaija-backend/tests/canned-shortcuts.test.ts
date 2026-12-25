import { describe, expect, it } from "vitest";
import {
  applyCannedReply,
  autoExpandShortcut,
  filterCannedReplies,
  findExactShortcut,
  findSlashCommand,
  normalizeShortcut,
  renderMessageTemplate,
  type CannedShortcutItem,
} from "@/lib/canned-shortcuts";

const replies: CannedShortcutItem[] = [
  {
    id: "1",
    title: "Greeting",
    shortcut: "/hi",
    body: "Hello there, how can we help?",
  },
  {
    id: "2",
    title: "Bank transfer details",
    shortcut: "/bank",
    body: "Pay by bank transfer to Zenith Bank.",
  },
  {
    id: "3",
    title: "Refund timeline",
    shortcut: "refund",
    body: "Your refund has been processed.",
  },
  {
    id: "4",
    title: "No shortcut",
    shortcut: null,
    body: "General information.",
  },
];

describe("canned reply templates", () => {
  const context = {
    "customer.name": "Ada Okafor",
    "customer.email": "ada@example.com",
    "ticket.number": "#00042",
    "agent.name": "Tunde",
  };

  it("fills customer and ticket placeholders", () => {
    expect(
      renderMessageTemplate(
        "Hello {{customer.name}},\n\nWe received ticket {{ ticket.number }}. {{agent.name}} will follow up at {{customer.email}}.",
        context,
      ),
    ).toBe(
      "Hello Ada Okafor,\n\nWe received ticket #00042. Tunde will follow up at ada@example.com.",
    );
  });

  it("leaves unknown or blank variables untouched", () => {
    expect(
      renderMessageTemplate("Hi {{customer.name}}, {{missing.value}}", {
        "customer.name": "   ",
      }),
    ).toBe("Hi {{customer.name}}, {{missing.value}}");
  });

  it("supports templates with no placeholders", () => {
    expect(renderMessageTemplate("Thanks for reaching out.", context)).toBe(
      "Thanks for reaching out.",
    );
  });
});

describe("canned reply shortcuts", () => {
  it("normalises shortcuts to a lower-case slash command", () => {
    expect(normalizeShortcut("/Bank")).toBe("/bank");
    expect(normalizeShortcut(" refund ")).toBe("/refund");
    expect(normalizeShortcut("  ")).toBe("");
    expect(normalizeShortcut(null)).toBe("");
  });

  it("finds the slash token at the caret", () => {
    expect(findSlashCommand("/", 1)).toEqual({
      start: 0,
      end: 1,
      query: "",
    });
    expect(findSlashCommand("Hi /ba", 6)).toEqual({
      start: 3,
      end: 6,
      query: "ba",
    });
    expect(findSlashCommand("/bank please", 11)).toBeNull();
    expect(findSlashCommand("email/me", 8)).toBeNull();
  });

  it("filters and ranks shortcut, then title matches", () => {
    expect(filterCannedReplies(replies, "").map((r) => r.id)).toEqual([
      "1",
      "2",
      "3",
      "4",
    ]);
    expect(filterCannedReplies(replies, "ba").map((r) => r.id)).toEqual([
      "2",
    ]);
    expect(filterCannedReplies(replies, "refund").map((r) => r.id)).toEqual([
      "3",
    ]);
    expect(filterCannedReplies(replies, "no").map((r) => r.id)).toEqual([
      "4",
    ]);
    expect(filterCannedReplies(replies, "zzz")).toEqual([]);
  });

  it("finds exact shortcuts regardless of a leading slash", () => {
    expect(findExactShortcut(replies, "bank")?.id).toBe("2");
    expect(findExactShortcut(replies, "/BANK")?.id).toBe("2");
    expect(findExactShortcut(replies, "refund")?.id).toBe("3");
    expect(findExactShortcut(replies, "")).toBeNull();
  });

  it("replaces only the slash token and keeps surrounding text", () => {
    expect(
      applyCannedReply("Hi /ba there", { start: 3, end: 6 }, "Hello!"),
    ).toEqual({ value: "Hi Hello! there", caret: 9 });
  });

  it("auto-expands an exact shortcut when whitespace is typed", () => {
    expect(autoExpandShortcut(replies, "/bank ", 6)).toEqual({
      value: "Pay by bank transfer to Zenith Bank.",
      caret: "Pay by bank transfer to Zenith Bank.".length,
    });
    expect(autoExpandShortcut(replies, "/bank", 5)).toBeNull();
    expect(autoExpandShortcut(replies, "/unknown ", 9)).toBeNull();
    expect(autoExpandShortcut(replies, "Text /bank ", 11)?.value).toBe(
      "Text Pay by bank transfer to Zenith Bank.",
    );
  });
});
