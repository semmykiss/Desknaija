/**
 * Phase 3 live chat vision — pure unit tests (no DB, no network).
 * Covers engagement triggers, KB co-pilot suggestions, and routing hints.
 */
import { describe, expect, it } from "vitest";
import {
  evaluateTrigger,
  selectEngagementTrigger,
  validateTriggerConfig,
  wildcardMatch,
  isAvailabilityOnline,
  type EngagementTrigger,
} from "@/lib/chat-engagement";
import { extractTerms, scoreArticle, suggestArticles, buildExcerpt } from "@/lib/chat-copilot";
import { inferDepartmentHint, DEFAULT_ROUTING_RULES } from "@/lib/chat-routing";

function trig(overrides: Partial<EngagementTrigger> = {}): EngagementTrigger {
  return {
    id: "t1",
    kind: "time_on_page",
    status: "active",
    config: { seconds: 30 },
    message: "hi",
    priority: 100,
    ...overrides,
  };
}

describe("engagement triggers", () => {
  it("fires time_on_page only at/above threshold", () => {
    expect(evaluateTrigger(trig(), { secondsOnPage: 29 })).toBe(false);
    expect(evaluateTrigger(trig(), { secondsOnPage: 30 })).toBe(true);
  });

  it("fires scroll_depth, exit_intent, page_views and url_match", () => {
    expect(evaluateTrigger(trig({ kind: "scroll_depth", config: { percent: 60 } }), { scrollPercent: 59 })).toBe(false);
    expect(evaluateTrigger(trig({ kind: "scroll_depth", config: { percent: 60 } }), { scrollPercent: 60 })).toBe(true);
    expect(evaluateTrigger(trig({ kind: "exit_intent" }), { exitIntent: true })).toBe(true);
    expect(evaluateTrigger(trig({ kind: "exit_intent" }), { exitIntent: false })).toBe(false);
    expect(evaluateTrigger(trig({ kind: "page_views", config: { count: 3 } }), { pageViews: 3 })).toBe(true);
    expect(evaluateTrigger(trig({ kind: "url_match", config: { pattern: "/pricing*" } }), { pageUrl: "/pricing/enterprise" })).toBe(true);
  });

  it("never fires a disabled trigger", () => {
    expect(evaluateTrigger(trig({ status: "disabled" }), { secondsOnPage: 999 })).toBe(false);
  });

  it("selects highest priority (lowest value) and skips already-fired", () => {
    const triggers = [
      trig({ id: "low", priority: 50 }),
      trig({ id: "high", priority: 10 }),
    ];
    expect(selectEngagementTrigger(triggers, { secondsOnPage: 30 }, new Set())?.id).toBe("high");
    expect(selectEngagementTrigger(triggers, { secondsOnPage: 30 }, new Set(["high"]))?.id).toBe("low");
  });

  it("validates config per kind", () => {
    expect(validateTriggerConfig("time_on_page", { seconds: 10 })).toBeNull();
    expect(validateTriggerConfig("time_on_page", {})).toMatch(/seconds/);
    expect(validateTriggerConfig("scroll_depth", { percent: 150 })).toMatch(/percent/);
    expect(validateTriggerConfig("exit_intent", {})).toBeNull();
    expect(validateTriggerConfig("mystery", {})).toMatch(/Unknown/);
  });

  it("wildcard match is case-insensitive", () => {
    expect(wildcardMatch("/PRICING*", "/pricing/pro")).toBe(true);
    expect(wildcardMatch("*.example.com", "www.example.com")).toBe(true);
    expect(wildcardMatch("/a*", "/b")).toBe(false);
  });

  it("availability states: only online/unset count as online", () => {
    expect(isAvailabilityOnline("online")).toBe(true);
    expect(isAvailabilityOnline(null)).toBe(true);
    expect(isAvailabilityOnline("in_meeting")).toBe(false);
    expect(isAvailabilityOnline("focus")).toBe(false);
    expect(isAvailabilityOnline("busy")).toBe(false);
  });
});

describe("KB co-pilot", () => {
  const articles = [
    { id: "a1", title: "Refund policy", slug: "refund-policy", body: "How to request a refund for a payment." },
    { id: "a2", title: "Reset your password", slug: "reset-password", body: "Steps to reset your login password." },
  ];

  it("extracts meaningful terms and drops stop words", () => {
    const terms = extractTerms("How do I get a refund for my payment?");
    expect(terms).toContain("refund");
    expect(terms).toContain("payment");
    expect(terms).not.toContain("the");
    expect(terms).not.toContain("how");
  });

  it("scores title matches higher than body matches", () => {
    expect(scoreArticle(articles[0], ["refund"])).toBe(4); // 3 title + 1 body
    expect(scoreArticle(articles[1], ["refund"])).toBe(0);
  });

  it("suggests top matching articles for a draft", () => {
    const suggestions = suggestArticles("I need a refund for a payment", articles, 2);
    expect(suggestions.length).toBe(1);
    expect(suggestions[0].id).toBe("a1");
    expect(suggestions[0].score).toBeGreaterThan(0);
  });

  it("returns empty for a short/meaningless draft", () => {
    expect(suggestArticles("hi", articles)).toEqual([]);
  });

  it("builds an excerpt around the first match", () => {
    const excerpt = buildExcerpt(articles[0].body, ["refund"]);
    expect(excerpt.toLowerCase()).toContain("refund");
  });
});

describe("routing hints", () => {
  it("infers billing from refund/payment keywords", () => {
    expect(inferDepartmentHint("My refund has not arrived", DEFAULT_ROUTING_RULES)?.departmentId).toBe("billing");
  });

  it("infers technical from crash/login keywords", () => {
    expect(inferDepartmentHint("The app crashes on login", DEFAULT_ROUTING_RULES)?.departmentId).toBe("technical");
  });

  it("returns null when nothing matches", () => {
    expect(inferDepartmentHint("Good morning", DEFAULT_ROUTING_RULES)).toBeNull();
  });
});
