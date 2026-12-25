/**
 * Phase 1b — custom field value validation (pure logic, no DB).
 */
import { describe, expect, it } from "vitest";
import { validateFieldValue, missingRequiredFields, type FieldDef } from "@/lib/services/ticket-fields";

const field = (over: Partial<FieldDef> = {}): FieldDef => ({
  id: "f1",
  slug: "order_number",
  name: "Order number",
  fieldType: "text",
  options: [],
  isRequired: false,
  departmentId: null,
  ...over,
});

describe("validateFieldValue", () => {
  it("text: accepts strings up to 2000 chars, refuses empty/non-string", () => {
    const f = field({ fieldType: "text" });
    expect(validateFieldValue(f, "abc")).toBe(true);
    expect(validateFieldValue(f, "a".repeat(2000))).toBe(true);
    expect(validateFieldValue(f, "a".repeat(2001))).toBe(false);
    expect(validateFieldValue(f, "")).toBe(false);
    expect(validateFieldValue(f, null)).toBe(false);
    expect(validateFieldValue(f, undefined)).toBe(false);
    expect(validateFieldValue(f, 123)).toBe(false);
  });

  it("textarea: accepts up to 10000 chars", () => {
    const f = field({ fieldType: "textarea" });
    expect(validateFieldValue(f, "a".repeat(10000))).toBe(true);
    expect(validateFieldValue(f, "a".repeat(10001))).toBe(false);
  });

  it("number: accepts finite numbers only", () => {
    const f = field({ fieldType: "number" });
    expect(validateFieldValue(f, 42)).toBe(true);
    expect(validateFieldValue(f, -1.5)).toBe(true);
    expect(validateFieldValue(f, NaN)).toBe(false);
    expect(validateFieldValue(f, Infinity)).toBe(false);
    expect(validateFieldValue(f, "42")).toBe(false);
    expect(validateFieldValue(f, "")).toBe(false);
  });

  it("date: accepts ISO dates only", () => {
    const f = field({ fieldType: "date" });
    expect(validateFieldValue(f, "2026-12-18")).toBe(true);
    expect(validateFieldValue(f, "18/12/2026")).toBe(false);
    expect(validateFieldValue(f, "2026-13-45")).toBe(false);
    expect(validateFieldValue(f, "not-a-date")).toBe(false);
  });

  it("select: value must be one of the options", () => {
    const f = field({ fieldType: "select", options: [{ value: "low", label: "Low" }, { value: "high", label: "High" }] });
    expect(validateFieldValue(f, "low")).toBe(true);
    expect(validateFieldValue(f, "high")).toBe(true);
    expect(validateFieldValue(f, "urgent")).toBe(false);
    expect(validateFieldValue(f, "")).toBe(false);
  });

  it("select: supports plain string options", () => {
    const f = field({ fieldType: "select", options: ["a", "b"] });
    expect(validateFieldValue(f, "b")).toBe(true);
    expect(validateFieldValue(f, "c")).toBe(false);
  });

  it("multiselect: array of allowed values", () => {
    const f = field({ fieldType: "multiselect", options: ["x", "y", "z"] });
    expect(validateFieldValue(f, ["x", "z"])).toBe(true);
    expect(validateFieldValue(f, [])).toBe(true); // empty selection is valid here; the required check catches it
    expect(validateFieldValue(f, ["x", "w"])).toBe(false);
    expect(validateFieldValue(f, "x")).toBe(false);
  });

  it("checkbox: boolean only", () => {
    const f = field({ fieldType: "checkbox" });
    expect(validateFieldValue(f, true)).toBe(true);
    expect(validateFieldValue(f, false)).toBe(true); // an explicit "No" is a valid answer
    expect(validateFieldValue(f, "true")).toBe(false);
    expect(validateFieldValue(f, 1)).toBe(false);
  });

  it("unknown field types never validate", () => {
    const f = field({ fieldType: "rating" as never });
    expect(validateFieldValue(f, "5")).toBe(false);
  });
});

describe("missingRequiredFields", () => {
  const required = (slug: string, name = slug): FieldDef => field({ slug, name, isRequired: true });

  it("reports required fields that are missing or empty", () => {
    const fields = [required("a", "Field A"), required("b", "Field B"), field({ slug: "c", name: "Field C" })];
    expect(missingRequiredFields(fields, {})).toEqual(["Field A", "Field B"]);
    expect(missingRequiredFields(fields, { a: "x", b: "" })).toEqual(["Field B"]);
    expect(missingRequiredFields(fields, { a: "x", b: [] })).toEqual(["Field B"]);
    expect(missingRequiredFields(fields, { a: "x", b: "y" })).toEqual([]);
  });

  it("treats false/0 as present values", () => {
    const fields = [field({ slug: "consent", name: "Consent", fieldType: "checkbox", isRequired: true })];
    // An explicit false answers a required checkbox:
    expect(missingRequiredFields(fields, { consent: false })).toEqual([]);
  });
});
