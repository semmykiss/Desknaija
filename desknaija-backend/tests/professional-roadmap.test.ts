import { describe, expect, it } from "vitest";
import {
  WIDGET_BASE_STRINGS,
  WIDGET_LOCALES,
  WIDGET_STRING_KEYS,
  isWidgetLocale,
  normalizeI18nSettings,
  normalizeLocaleTag,
  pickWidgetLocale,
  resolveWidgetStrings,
  widgetLocaleMeta,
} from "@/lib/widget-i18n";
import { excerptAround, questionTerms, scoreArticle, stripMarkdown } from "@/lib/services/answer-bot";
import { validateFlowNodes } from "@/lib/services/chat-flows";
import { validateFormFields, validateFormSettings } from "@/lib/services/web-forms";
import { DEFAULT_TICKET_STATUSES, fallbackStage, normalizeStatusKey, statusLabelFromList } from "@/lib/ticket-statuses";

describe("widget localisation", () => {
  it("ships a baseline string set for every advertised locale", () => {
    for (const locale of WIDGET_LOCALES) {
      const strings = WIDGET_BASE_STRINGS[locale.code];
      expect(strings, locale.code).toBeDefined();
      for (const key of WIDGET_STRING_KEYS) {
        expect(typeof strings[key], `${locale.code}.${key}`).toBe("string");
        expect(strings[key].trim().length, `${locale.code}.${key}`).toBeGreaterThan(0);
      }
    }
    expect(WIDGET_LOCALES.some((l) => l.dir === "rtl")).toBe(true);
  });

  it("normalises locale tags from browser-style values", () => {
    expect(normalizeLocaleTag("fr-FR")).toBe("fr");
    expect(normalizeLocaleTag("EN_us")).toBe("en");
    expect(normalizeLocaleTag("ar-EG")).toBe("ar");
    expect(normalizeLocaleTag("xx")).toBe("");
    expect(normalizeLocaleTag(null)).toBe("");
    expect(isWidgetLocale("yo")).toBe(true);
    expect(isWidgetLocale("de")).toBe(false);
    expect(widgetLocaleMeta("zz").code).toBe("en");
  });

  it("normalises tenant settings and always keeps the default enabled", () => {
    const settings = normalizeI18nSettings({
      defaultLocale: "pt-BR",
      enabledLocales: ["pt", "garbage", "fr"],
      translations: {
        fr: { title: "  Discutons  ", greeting: "", bogus: 4 } as unknown as Partial<Record<(typeof WIDGET_STRING_KEYS)[number], string>>,
        de: { title: "Hallo" },
      },
    });
    expect(settings.defaultLocale).toBe("pt");
    expect(settings.enabledLocales).toContain("pt");
    expect(settings.enabledLocales).toContain("fr");
    expect(settings.enabledLocales).not.toContain("de");
    expect(settings.translations.fr.title).toBe("Discutons");
    expect(settings.translations.fr.greeting).toBeUndefined();
  });

  it("picks the visitor locale from request, then Accept-Language, then the default", () => {
    const i18n = { defaultLocale: "en", enabledLocales: ["en", "fr", "yo"] };
    expect(pickWidgetLocale({ requested: "fr-FR", acceptLanguage: "yo", i18n })).toBe("fr");
    expect(pickWidgetLocale({ requested: "de", acceptLanguage: "yo-NG,en;q=0.8", i18n })).toBe("yo");
    expect(pickWidgetLocale({ requested: null, acceptLanguage: "xx, en;q=0.9", i18n })).toBe("en");
    expect(pickWidgetLocale({ requested: "yo", acceptLanguage: null, i18n })).toBe("yo");
  });

  it("layers custom translations over the baseline", () => {
    const strings = resolveWidgetStrings("fr", { translations: { fr: { title: "Assistance" } } });
    expect(strings.title).toBe("Assistance");
    expect(strings.greeting).toBe(WIDGET_BASE_STRINGS.fr.greeting);
    const fallback = resolveWidgetStrings("de", {});
    expect(fallback.title).toBe(WIDGET_BASE_STRINGS.en.title);
  });
});

describe("answer bot", () => {
  it("extracts meaningful search terms and ignores stop words", () => {
    const terms = questionTerms("How do I reset my password? Please help!");
    expect(terms).toContain("reset");
    expect(terms).toContain("password");
    expect(terms).not.toContain("how");
    expect(terms).not.toContain("please");
    expect(questionTerms("the and of")).toEqual([]);
  });

  it("strips markdown and builds a readable excerpt around the match", () => {
    expect(stripMarkdown("# Title\n\nSee [docs](https://x.dev) for `code` blocks.")).toBe("Title See docs for code blocks.");
    const body = `${"filler ".repeat(40)}password reset steps live here ${"tail ".repeat(40)}`;
    const excerpt = excerptAround(body, ["password"], 80);
    expect(excerpt).toContain("password");
    expect(excerpt.length).toBeLessThanOrEqual(120);
  });

  it("scores title matches above body matches", () => {
    const terms = ["billing", "invoice"];
    const titleHit = scoreArticle(terms, { title: "Billing and invoice FAQ", body: "general info" });
    const bodyHit = scoreArticle(terms, { title: "Getting started", body: "billing and invoice details" });
    expect(titleHit).toBeGreaterThan(bodyHit);
    expect(scoreArticle(["zzz"], { title: "anything", body: "nothing" })).toBe(0);
  });
});

describe("guided chat flow validation", () => {
  it("accepts a well-formed decision tree", () => {
    const nodes = validateFlowNodes([
      { id: "start", message: "What can we help with?", options: [{ label: "Billing", next: "billing" }, { label: "Agent", action: "handoff" }] },
      { id: "billing", message: "Billing question?", terminal: true, handoff: true, options: [{ label: "Yes", reply: "Here you go" }] },
    ]);
    expect(nodes).toHaveLength(2);
    expect(nodes[0].options?.[0].next).toBe("billing");
    expect(nodes[1].terminal).toBe(true);
  });

  it("rejects empty flows, duplicate ids, unknown jumps and bad options", () => {
    expect(() => validateFlowNodes([])).toThrowError(/at least one flow node/i);
    expect(() => validateFlowNodes([{ id: "a", message: "hi" }, { id: "a", message: "yo" }])).toThrowError(/Duplicate node id/i);
    expect(validateFlowNodes([{ message: "hi" }, { message: "yo" }]).map((n) => n.id)).toEqual(["node-1", "node-2"]);
    expect(() => validateFlowNodes([{ id: "a", message: "hi", options: [{ label: "x", next: "missing" }] }])).toThrowError(/unknown node/i);
    expect(() => validateFlowNodes([{ message: "" }])).toThrowError(/needs a message/i);
    expect(() =>
      validateFlowNodes([{ id: "a", message: "hi", options: Array.from({ length: 9 }, (_, i) => ({ label: `o${i}` })) }])
    ).toThrowError(/at most 8 options/i);
    expect(() => validateFlowNodes([{ id: "a", message: "hi", options: [{ label: "x" }, { next: "b" }] }])).toThrowError(/without a label/i);
    expect(() => validateFlowNodes(Array.from({ length: 31 }, (_, i) => ({ id: `n${i}`, message: "hi" })))).toThrowError(/at most 30 nodes/i);
  });
});

describe("web form validation", () => {
  it("normalises field keys and keeps required select options", () => {
    const fields = validateFormFields([
      { key: "Full Name", label: "Your name", type: "text", required: true },
      { label: "Email", type: "email" },
      { label: "Topic", type: "select", options: ["Sales", "Sales", "Billing"] },
      { label: "Consent", type: "checkbox", helpText: "We may email you" },
    ]);
    expect(fields.map((f) => f.key)).toEqual(["full_name", "email", "topic", "consent"]);
    expect(fields[2].options).toEqual(["Sales", "Billing"]);
    expect(fields[3].helpText).toBe("We may email you");
  });

  it("rejects unusable schemas", () => {
    expect(() => validateFormFields([])).toThrowError(/at least one field/i);
    expect(() => validateFormFields([{ label: "Notes", type: "text" }, { label: "notes", type: "text" }])).toThrowError(/Duplicate field key/i);
    expect(validateFormFields([{ label: "Hi there!", type: "text" }])[0].key).toBe("hi_there");
    expect(() => validateFormFields([{ type: "text" }])).toThrowError(/needs a label/i);
    expect(() => validateFormFields([{ label: "x", type: "rating" }])).toThrowError(/unsupported type/i);
    expect(() => validateFormFields([{ label: "Topic", type: "select" }])).toThrowError(/at least one option/i);
  });

  it("validates routing settings and redirect targets", () => {
    const settings = validateFormSettings({
      title: " Support request ",
      defaultPriority: "high",
      defaultType: "question",
      tags: ["web", "web", "  "],
      redirectUrl: "/portal",
    });
    expect(settings.title).toBe("Support request");
    expect(settings.defaultPriority).toBe("high");
    expect(settings.tags).toEqual(["web"]);
    expect(settings.redirectUrl).toBe("/portal");
    expect(() => validateFormSettings({ defaultPriority: "critical" })).toThrowError(/priority/i);
    expect(() => validateFormSettings({ redirectUrl: "javascript:alert(1)" })).toThrowError(/Redirect URL/i);
  });
});

describe("ticket status helpers", () => {
  it("seeds the four built-in stages with stable keys", () => {
    expect(DEFAULT_TICKET_STATUSES.map((s) => s.key)).toEqual(["open", "pending", "resolved", "closed"]);
    expect(new Set(DEFAULT_TICKET_STATUSES.map((s) => s.stage))).toEqual(new Set(["open", "pending", "resolved", "closed"]));
  });

  it("normalises keys and falls back to legacy stages", () => {
    expect(normalizeStatusKey("  Awaiting Parts! ")).toBe("awaiting_parts");
    expect(fallbackStage("awaiting_parts")).toBe("open");
    expect(fallbackStage("closed")).toBe("closed");
    expect(statusLabelFromList([{ key: "open", label: "Open" }], "open")).toBe("Open");
    expect(statusLabelFromList([], "custom")).toBe("custom");
  });
});
