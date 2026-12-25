import { describe, expect, it } from "vitest";
import { DEFAULT_TERMINOLOGY, getIndustryKey, getTerminology, normalizeTerminology } from "@/lib/terminology";
import { INDUSTRY_PRESETS, getIndustryPreset, presetSummary, slugifyKey } from "@/lib/industry-presets";
import { MODULE_FIELD_TYPES, displayRecordValue, validateModuleFields, validateRecordData } from "@/lib/custom-modules";

describe("terminology", () => {
  it("falls back to defaults for missing or garbage settings", () => {
    expect(getTerminology(null)).toEqual(DEFAULT_TERMINOLOGY);
    expect(getTerminology({ customization: { terminology: "nope" } })).toEqual(DEFAULT_TERMINOLOGY);
  });

  it("normalises whitespace, trims labels and falls back per-field on blanks", () => {
    const t = normalizeTerminology({ ticketSingular: "  Work   order ", customerPlural: "   ", kbLabel: "x".repeat(200) });
    expect(t.ticketSingular).toBe("Work order");
    expect(t.customerPlural).toBe(DEFAULT_TERMINOLOGY.customerPlural);
    expect(t.kbLabel.length).toBe(60);
  });

  it("reads the industry key", () => {
    expect(getIndustryKey({ customization: { industry: "healthcare" } })).toBe("healthcare");
    expect(getIndustryKey({})).toBeNull();
    expect(getIndustryKey({ customization: { industry: "" } })).toBeNull();
  });
});

describe("industry presets", () => {
  it("ships a diverse, internally consistent pack catalogue", () => {
    expect(INDUSTRY_PRESETS.length).toBeGreaterThanOrEqual(8);
    const keys = new Set<string>();
    const types = new Set<string>();
    for (const p of INDUSTRY_PRESETS) {
      expect(keys.has(p.key)).toBe(false);
      keys.add(p.key);
      expect(p.name.length).toBeGreaterThan(2);
      expect(p.ticketTypes.length).toBeGreaterThanOrEqual(4);
      expect(p.customFields.length).toBeGreaterThanOrEqual(3);
      expect(p.tags.length).toBeGreaterThanOrEqual(3);
      expect(p.modules.length).toBeGreaterThanOrEqual(1);
      for (const t of p.ticketTypes) {
        expect(types.has(`${p.key}:${t.slug}`)).toBe(false);
        types.add(`${p.key}:${t.slug}`);
        expect(slugifyKey(t.slug)).toBe(t.slug);
      }
      for (const m of p.modules) {
        const res = validateModuleFields(m.fields);
        expect(res.ok, `${p.key}/${m.slug}`).toBe(true);
        if (res.ok) expect(res.fields.length).toBeGreaterThanOrEqual(3);
      }
      // Every terminology override is a valid partial terminology key.
      for (const [k, v] of Object.entries(p.terminology)) {
        expect(k in DEFAULT_TERMINOLOGY).toBe(true);
        expect(typeof v).toBe("string");
        expect((v as string).length).toBeGreaterThan(0);
      }
    }
    expect(keys.has("general")).toBe(true);
    expect(keys.has("healthcare")).toBe(true);
    expect(keys.has("real_estate")).toBe(true);
    expect(keys.has("ecommerce")).toBe(true);
    expect(keys.has("logistics")).toBe(true);
  });

  it("preset summaries are compact and resolve by key", () => {
    const h = getIndustryPreset("healthcare");
    expect(h).not.toBeNull();
    const s = presetSummary(h!);
    expect(s.ticketTypeCount).toBe(h!.ticketTypes.length);
    expect(s).toHaveProperty("terminology");
    expect(getIndustryPreset("missing")).toBeNull();
    expect(getIndustryPreset(null)).toBeNull();
  });

  it("slugifyKey makes url-safe keys", () => {
    expect(slugifyKey("  Patient Requests & Billing! ")).toBe("patient-requests-billing");
    expect(slugifyKey("---")).toBe("item");
    expect(slugifyKey("a".repeat(120)).length).toBe(80);
  });
});

describe("custom module schema validation", () => {
  it("accepts the supported field types and generates unique keys", () => {
    const res = validateModuleFields([
      { label: "Patient ID", type: "text", required: true },
      { label: "Patient ID", type: "textarea" },
      { label: "Score", type: "number" },
      { label: "Date", type: "date" },
      { label: "Status", type: "select", options: [" Open ", "Closed", "Open", ""] },
      { label: "Active", type: "checkbox" },
    ]);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.fields.map((f) => f.key)).toEqual(["patient-id", "patient-id-2", "score", "date", "status", "active"]);
    expect(res.fields[4]!.options).toEqual(["Open", "Closed"]);
  });

  it("rejects bad field definitions", () => {
    expect(validateModuleFields("nope").ok).toBe(false);
    expect(validateModuleFields([null]).ok).toBe(false);
    expect(validateModuleFields([{ label: "", type: "text" }]).ok).toBe(false);
    expect(validateModuleFields([{ label: "X", type: "colour" }]).ok).toBe(false);
    expect(validateModuleFields([{ label: "X", type: "select", options: [] }]).ok).toBe(false);
    expect(validateModuleFields([{ label: "X", type: "select" }]).ok).toBe(false);
    const tooMany = Array.from({ length: 31 }, (_, i) => ({ label: `F${i}`, type: "text" }));
    expect(validateModuleFields(tooMany).ok).toBe(false);
  });

  it("validates record values per type and required flag", () => {
    const defs = validateModuleFields([
      { label: "Name", type: "text", required: true },
      { label: "Notes", type: "textarea" },
      { label: "Age", type: "number" },
      { label: "Visit", type: "date" },
      { label: "Ward", type: "select", options: ["A", "B"] },
      { label: "Insured", type: "checkbox" },
    ]);
    expect(defs.ok).toBe(true);
    if (!defs.ok) return;
    const fields = defs.fields;

    const ok = validateRecordData(fields, { name: " Ada ", age: 32, visit: "2026-02-03", ward: "A", insured: true });
    expect(ok).toEqual({ ok: true, data: { name: "Ada", age: 32, visit: "2026-02-03", ward: "A", insured: true } });

    expect(validateRecordData(fields, {}).ok).toBe(false);
    expect(validateRecordData(fields, { name: "Ada", age: "32" }).ok).toBe(false);
    expect(validateRecordData(fields, { name: "Ada", visit: "03/02/2026" }).ok).toBe(false);
    expect(validateRecordData(fields, { name: "Ada", ward: "C" }).ok).toBe(false);
    expect(validateRecordData(fields, { name: "Ada", insured: "yes" }).ok).toBe(false);
    expect(validateRecordData(fields, { name: "Ada", age: Infinity }).ok).toBe(false);
    expect(validateRecordData(fields, { name: "Ada", extra: "ignored" })).toEqual({ ok: true, data: { name: "Ada" } });

    const reqBox = validateModuleFields([{ label: "Consent", type: "checkbox", required: true }]);
    expect(reqBox.ok).toBe(true);
    if (reqBox.ok) {
      expect(validateRecordData(reqBox.fields, {}).ok).toBe(false);
      expect(validateRecordData(reqBox.fields, { consent: false }).ok).toBe(false);
      expect(validateRecordData(reqBox.fields, { consent: true }).ok).toBe(true);
    }
  });

  it("formats record values for display and exposes all field types", () => {
    expect(MODULE_FIELD_TYPES).toEqual(["text", "textarea", "number", "date", "select", "checkbox"]);
    expect(displayRecordValue({ key: "a", label: "A", type: "checkbox" }, true)).toBe("Yes");
    expect(displayRecordValue({ key: "a", label: "A", type: "checkbox" }, false)).toBe("No");
    expect(displayRecordValue({ key: "a", label: "A", type: "text" }, "")).toBe(" - ");
  });
});
