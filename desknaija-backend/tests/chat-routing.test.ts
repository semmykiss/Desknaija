/**
 * Tier 2 live chat routing - pure engine tests (no DB/network).
 */
import { describe, expect, it } from "vitest";
import {
  describeRoutingRule,
  evaluateRoutingRule,
  selectRoutingAgent,
  selectRoutingRule,
  validateRoutingRule,
  wildcardMatch,
  type RoutingCandidate,
  type RoutingRule,
} from "@/lib/chat-routing-engine";

const rule = (overrides: Partial<RoutingRule> = {}): RoutingRule => ({
  id: "r1",
  name: "Billing",
  status: "active",
  matchMode: "any_match",
  keywords: ["refund", "invoice"],
  urlPattern: null,
  departmentId: null,
  groupId: null,
  strategy: "round_robin",
  priority: 100,
  ...overrides,
});

describe("wildcardMatch", () => {
  it("matches glob patterns case-insensitively", () => {
    expect(wildcardMatch("*pricing*", "https://example.test/pricing?plan=pro")).toBe(true);
    expect(wildcardMatch("*/billing", "https://example.test/BILLING")).toBe(true);
    expect(wildcardMatch("/pricing", "https://example.test/pricing")).toBe(false);
    expect(wildcardMatch("https://example.test/*", "https://example.test/pricing")).toBe(true);
  });
});

describe("evaluateRoutingRule", () => {
  it("honours status and keyword matching", () => {
    expect(evaluateRoutingRule(rule(), { message: "I want a refund" })).toBe(true);
    expect(evaluateRoutingRule(rule(), { message: "REFUND please" })).toBe(true);
    expect(evaluateRoutingRule(rule(), { message: "where is my order" })).toBe(false);
    expect(evaluateRoutingRule(rule({ status: "disabled" }), { message: "refund" })).toBe(false);
  });

  it("matches URL patterns and combines conditions by mode", () => {
    const withUrl = rule({ urlPattern: "*pricing*" });
    expect(evaluateRoutingRule(withUrl, { pageUrl: "https://example.test/pricing" })).toBe(true);
    expect(evaluateRoutingRule(withUrl, { pageUrl: "https://example.test/about" })).toBe(false);

    const all = rule({ matchMode: "all_match", urlPattern: "*checkout*" });
    expect(evaluateRoutingRule(all, { message: "refund", pageUrl: "https://example.test/checkout" })).toBe(true);
    expect(evaluateRoutingRule(all, { message: "refund", pageUrl: "https://example.test/home" })).toBe(false);
    expect(evaluateRoutingRule(all, { message: "hello", pageUrl: "https://example.test/checkout" })).toBe(false);
  });

  it("never matches an empty rule", () => {
    expect(evaluateRoutingRule(rule({ keywords: [], urlPattern: null }), { message: "anything" })).toBe(false);
  });
});

describe("selectRoutingRule", () => {
  it("picks the lowest priority matching rule", () => {
    const rules = [
      rule({ id: "low", name: "Low", keywords: ["refund"], priority: 200 }),
      rule({ id: "high", name: "High", keywords: ["invoice"], priority: 10 }),
      rule({ id: "mid", name: "Mid", keywords: ["refund"], priority: 100 }),
    ];
    expect(selectRoutingRule(rules, { message: "refund for invoice" })?.id).toBe("high");
    expect(selectRoutingRule(rules, { message: "just a refund" })?.id).toBe("mid");
    expect(selectRoutingRule(rules, { message: "nothing" })).toBeNull();
  });

  it("breaks priority ties by name", () => {
    const rules = [
      rule({ id: "z", name: "Zebra", keywords: ["refund"] }),
      rule({ id: "a", name: "Alpha", keywords: ["refund"] }),
    ];
    expect(selectRoutingRule(rules, { message: "refund" })?.id).toBe("a");
  });
});

describe("selectRoutingAgent", () => {
  const candidates: RoutingCandidate[] = [
    { userId: "u1", name: "Ada", lastAssignedAt: "2026-12-20T10:00:00Z", load: 3 },
    { userId: "u2", name: "Grace", lastAssignedAt: null, load: 1 },
    { userId: "u3", name: "Katherine", lastAssignedAt: "2026-12-19T10:00:00Z", load: 2 },
  ];

  it("returns null with no candidates", () => {
    expect(selectRoutingAgent(rule(), [])).toBeNull();
  });

  it("round-robins by oldest cursor, nulls first", () => {
    expect(selectRoutingAgent(rule({ strategy: "round_robin" }), candidates)?.userId).toBe("u2");
    const allAssigned = candidates.map((c) => ({ ...c, lastAssignedAt: "2026-12-21T10:00:00Z" }));
    expect(selectRoutingAgent(rule({ strategy: "round_robin" }), allAssigned)?.name).toBe("Ada");
  });

  it("uses the smallest load for least_loaded", () => {
    expect(selectRoutingAgent(rule({ strategy: "least_loaded" }), candidates)?.userId).toBe("u2");
    const tied = [
      { userId: "a", name: "Zoe", lastAssignedAt: null, load: 0 },
      { userId: "b", name: "Ann", lastAssignedAt: null, load: 0 },
    ];
    expect(selectRoutingAgent(rule({ strategy: "least_loaded" }), tied)?.name).toBe("Ann");
  });
});

describe("validateRoutingRule", () => {
  it("normalises a valid rule", () => {
    const result = validateRoutingRule({
      name: "  Sales  ",
      keywords: [" price ", "", "quote"],
      urlPattern: "  *pricing* ",
      strategy: "least_loaded",
      matchMode: "all_match",
      priority: 25,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.name).toBe("Sales");
      expect(result.value.keywords).toEqual(["price", "quote"]);
      expect(result.value.urlPattern).toBe("*pricing*");
      expect(result.value.strategy).toBe("least_loaded");
      expect(result.value.matchMode).toBe("all_match");
      expect(result.value.priority).toBe(25);
    }
  });

  it("defaults optional fields", () => {
    const result = validateRoutingRule({ name: "Simple", keywords: ["refund"] });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.matchMode).toBe("any_match");
      expect(result.value.strategy).toBe("round_robin");
      expect(result.value.status).toBe("active");
      expect(result.value.priority).toBe(100);
      expect(result.value.departmentId).toBeNull();
    }
  });

  it("supports partial updates", () => {
    expect(validateRoutingRule({ status: "disabled" }, true).ok).toBe(true);
    expect(validateRoutingRule({ keywords: ["x"] }, true).ok).toBe(true);
    expect(validateRoutingRule({ name: "x" }, true).ok).toBe(false);
  });

  it("rejects malformed input", () => {
    expect(validateRoutingRule(null).ok).toBe(false);
    expect(validateRoutingRule({ name: "x" }).ok).toBe(false);
    expect(validateRoutingRule({ name: "Valid", matchMode: "every" }).ok).toBe(false);
    expect(validateRoutingRule({ name: "Valid", strategy: "random" }).ok).toBe(false);
    expect(validateRoutingRule({ name: "Valid", status: "paused" }).ok).toBe(false);
    expect(validateRoutingRule({ name: "Valid", priority: -1 }).ok).toBe(false);
    expect(validateRoutingRule({ name: "Valid", keywords: "not a list" }).ok).toBe(false);
    expect(validateRoutingRule({ name: "Valid", keywords: Array.from({ length: 51 }, () => "x") }).ok).toBe(false);
    expect(validateRoutingRule({ name: "Valid", departmentId: "not-a-uuid" }).ok).toBe(false);
  });
});

describe("describeRoutingRule", () => {
  it("describes keywords, URLs and match modes", () => {
    expect(describeRoutingRule(rule())).toBe("keywords: refund, invoice");
    expect(describeRoutingRule(rule({ matchMode: "all_match", urlPattern: "*pricing*" }))).toBe(
      "keywords: refund, invoice and URL *pricing*"
    );
    expect(describeRoutingRule(rule({ keywords: [], urlPattern: "*billing*" }))).toBe("URL *billing*");
    expect(describeRoutingRule(rule({ keywords: [], urlPattern: null }))).toBe("No conditions");
  });
});