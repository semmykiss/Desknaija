/**
 * Phase 1d — duplicate scoring and cycle detection (pure logic).
 */
import { describe, expect, it } from "vitest";
import { tokenize, jaccard, scoreSimilarity, createsCycle, DUPLICATE_THRESHOLD } from "@/lib/services/ticket-links";

describe("tokenize", () => {
  it("lowercases, strips punctuation and stop words", () => {
    expect(tokenize("The Payment Failed! Cannot login…")).toEqual(["payment", "failed", "cannot", "login"]);
    expect(tokenize("a I is the")).toEqual([]);
    expect(tokenize("")).toEqual([]);
  });
});

describe("jaccard", () => {
  it("computes intersection over union", () => {
    expect(jaccard(new Set(["a", "b"]), new Set(["a", "b"]))).toBe(1);
    expect(jaccard(new Set(["a", "b"]), new Set(["c", "d"]))).toBe(0);
    expect(jaccard(new Set(["a", "b"]), new Set(["b", "c"]))).toBeCloseTo(1 / 3);
    expect(jaccard(new Set(), new Set())).toBe(0);
  });
});

describe("scoreSimilarity", () => {
  it("rates identical subjects highly", () => {
    const score = scoreSimilarity({
      subjectA: "Payment failed when paying with card",
      bodyA: "I tried three times",
      subjectB: "Payment failed when paying with card",
      bodyB: "I tried three times",
    });
    expect(score).toBeGreaterThan(0.9);
  });

  it("rates unrelated tickets low", () => {
    const score = scoreSimilarity({
      subjectA: "Payment failed when paying with card",
      bodyA: "gateway timeout",
      subjectB: "How do I change my password",
      bodyB: "security settings",
    });
    expect(score).toBeLessThan(DUPLICATE_THRESHOLD);
  });

  it("boosts shared customer/department/type", () => {
    const base = { subjectA: "Refund for order 123", bodyA: "", subjectB: "Refund for order 123", bodyB: "" };
    const without = scoreSimilarity(base);
    const withCustomer = scoreSimilarity({ ...base, sameCustomer: true });
    const withAll = scoreSimilarity({ ...base, sameCustomer: true, sameDepartment: true, sameType: true });
    expect(withCustomer).toBeGreaterThan(without);
    expect(withAll).toBeGreaterThan(withCustomer);
    expect(withAll).toBeLessThanOrEqual(1);
  });

  it("is symmetric", () => {
    const a = scoreSimilarity({ subjectA: "Login broken", bodyA: "x", subjectB: "Login not working", bodyB: "y" });
    const b = scoreSimilarity({ subjectA: "Login not working", bodyA: "y", subjectB: "Login broken", bodyB: "x" });
    expect(a).toBeCloseTo(b);
  });
});

describe("createsCycle", () => {
  const chain: Record<string, string | null> = { c: "b", b: "a", a: null };
  const parentOf = (id: string) => chain[id] ?? null;

  it("detects a direct self-link", () => {
    expect(createsCycle({ childId: "a", newParentId: "a", parentOf })).toBe(true);
  });

  it("detects linking an ancestor under its descendant", () => {
    // a → b → c exists; linking c under a is fine (a is already c's ancestor) —
    // but linking a under c would close the loop.
    expect(createsCycle({ childId: "a", newParentId: "c", parentOf })).toBe(true);
    expect(createsCycle({ childId: "c", newParentId: "a", parentOf })).toBe(false);
  });

  it("allows linking unrelated tickets", () => {
    chain["x"] = null;
    expect(createsCycle({ childId: "x", newParentId: "a", parentOf })).toBe(false);
  });

  it("terminates on broken chains", () => {
    const broken = (id: string): string | null => (id === "loop1" ? "loop2" : id === "loop2" ? "loop1" : null);
    // Walking from loop2 never reaches childId "other" → no cycle for that pair.
    expect(createsCycle({ childId: "other", newParentId: "loop2", parentOf: broken })).toBe(false);
    // But loop1 → loop2 IS a cycle.
    expect(createsCycle({ childId: "loop1", newParentId: "loop2", parentOf: broken })).toBe(true);
  });
});
