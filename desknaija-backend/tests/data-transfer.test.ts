/**
 * Phase 2h import/export - pure unit tests (no DB, no network).
 *
 * Covers entity templates, header alias mapping, row validation/normalisation
 * and CSV/JSON serialisation (including spreadsheet formula sanitising).
 */
import { describe, expect, it } from "vitest";
import {
  DATA_ENTITIES,
  DATA_ENTITY_DEFS,
  buildHeaderMap,
  exportFilename,
  parseImportRows,
  sanitizeSpreadsheetCell,
  serializeExport,
  splitTags,
  templateCsv,
  templateHeaders,
} from "@/lib/data-transfer";
import { isFeatureEnabled } from "@/lib/features";

describe("data transfer definitions", () => {
  it("defines export columns and templates for every entity", () => {
    for (const entity of DATA_ENTITIES) {
      const def = DATA_ENTITY_DEFS[entity];
      expect(def.columns.length).toBeGreaterThan(3);
      const headers = templateHeaders(entity);
      expect(headers.length).toBeGreaterThan(0);
      expect(templateCsv(entity)).toBe(headers.join(","));
      expect(new Set(headers).size).toBe(headers.length);
    }
  });

  it("maps header aliases case/format insensitively", () => {
    const def = DATA_ENTITY_DEFS.customers;
    const map = buildHeaderMap(def, ["Full Name", "E-mail Address", "Mobile", "Organisation"]);
    expect(map.name).toBe(0);
    expect(map.email).toBe(1);
    expect(map.phone).toBe(2);
    expect(map.company).toBe(3);
  });

  it("splits and dedupes tags", () => {
    expect(splitTags("VIP, billing; vip | urgent")).toEqual(["vip", "billing", "urgent"]);
  });

  it("builds safe export filenames", () => {
    expect(exportFilename("kb_articles", "json", new Date("2026-01-02T03:04:05Z"))).toBe(
      "desknaija-kb-articles-2026-01-02-03-04-05.json"
    );
  });
});

describe("customer import parsing", () => {
  it("accepts aliases and trims/normalises values", () => {
    const csv = [
      "Full Name,Email Address,Phone,Company,Job Title,City",
      "Ada Lovelace, ADA@Example.com ,+234 800 000,Analytical Engines,Lead,London",
    ].join("\n");
    const result = parseImportRows("customers", csv);
    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      row: 2,
      name: "Ada Lovelace",
      email: "ada@example.com",
      phone: "+234 800 000",
      company: "Analytical Engines",
    });
    expect(result.rows[0].profile).toMatchObject({ jobTitle: "Lead", city: "London" });
  });

  it("reports row-level validation errors and keeps valid rows", () => {
    const csv = [
      "name,email",
      "A,not-an-email",
      "Valid Customer,valid@example.com",
      "B,bad@",
    ].join("\n");
    const result = parseImportRows("customers", csv);
    expect(result.totalRows).toBe(3);
    expect(result.rows).toHaveLength(1);
    expect(result.errors.map((e) => e.row)).toEqual([2, 4]);
  });

  it("rejects missing required headers and empty files", () => {
    expect(parseImportRows("customers", "").errors[0].message).toMatch(/empty/i);
    const missing = parseImportRows("customers", "email,phone\na@b.co,123");
    expect(missing.rows).toEqual([]);
    expect(missing.errors[0].message).toMatch(/Missing required column: name/);
  });

  it("rejects header-only CSVs", () => {
    const result = parseImportRows("customers", "name,email");
    expect(result.rows).toEqual([]);
    expect(result.errors[0].message).toMatch(/no data rows/i);
  });
});

describe("ticket and KB import parsing", () => {
  it("applies defaults and normalises ticket fields", () => {
    const csv = [
      "subject,description,priority,status,channel,tags,customer_email,department",
      "Printer offline,Cannot print,URGENT,open,email,\"vip, hardware\",ada@example.com,Support",
    ].join("\n");
    const result = parseImportRows("tickets", csv);
    expect(result.errors).toEqual([]);
    expect(result.rows[0]).toMatchObject({
      subject: "Printer offline",
      priority: "urgent",
      channel: "email",
      status: "open",
      tags: ["vip", "hardware"],
      customerEmail: "ada@example.com",
      department: "Support",
    });
  });

  it("rejects invalid enum values in ticket rows", () => {
    const csv = [
      "subject,description,priority,channel",
      "Bad row,Desc,whenever,fax",
    ].join("\n");
    const result = parseImportRows("tickets", csv);
    expect(result.rows).toEqual([]);
    expect(result.errors).toHaveLength(1);
  });

  it("derives KB slugs and parses published flags", () => {
    const csv = [
      "title,body,published",
      "How to reset a password,Click forgot password,yes",
      "Draft article,Work in progress,false",
    ].join("\n");
    const result = parseImportRows("kb_articles", csv);
    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({ published: true, slug: "" });
    expect(result.rows[1]).toMatchObject({ published: false });
  });
});

describe("export serialisation", () => {
  it("sanitises spreadsheet formula injection while keeping phone numbers", () => {
    expect(sanitizeSpreadsheetCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(sanitizeSpreadsheetCell("@cmd")).toBe("'@cmd");
    expect(sanitizeSpreadsheetCell("+234 800 000")).toBe("+234 800 000");
    expect(sanitizeSpreadsheetCell("plain")).toBe("plain");
  });

  it("writes CSV with escaped cells and JSON keyed by column labels", () => {
    const rows = [
      { id: "1", title: "Hello, \"world\"", slug: "hello", body: "line1\nline2", category: "FAQ", published: true, viewCount: 3 },
    ];
    const csv = serializeExport("kb_articles", rows, "csv");
    expect(csv.split("\r\n")[0]).toContain("title");
    expect(csv).toContain('"Hello, ""world"""');
    expect(csv).toContain('"line1\nline2"');
    const json = JSON.parse(serializeExport("kb_articles", rows, "json"));
    expect(json[0].title).toBe('Hello, "world"');
    expect(json[0].published).toBe(true);
  });

  it("exports customers with ticket count columns", () => {
    const csv = serializeExport(
      "customers",
      [{ id: "c1", name: "Ada", email: "ada@example.com", ticketCount: 2, openCount: 1 }],
      "csv"
    );
    expect(csv.split("\r\n")[0]).toContain("ticket_count");
    expect(csv.split("\r\n")[1]).toContain(",2,1,");
  });
});

describe("importExport feature flag", () => {
  it("defaults off and honours tenant settings + env override", () => {
    expect(isFeatureEnabled("importExport", null, {})).toBe(false);
    expect(isFeatureEnabled("importExport", { features: { importExport: true } }, {})).toBe(true);
    expect(isFeatureEnabled("importExport", { features: { importExport: true } }, { FEATURE_IMPORT_EXPORT: "0" })).toBe(false);
    expect(isFeatureEnabled("importExport", null, { FEATURE_IMPORT_EXPORT: "1" })).toBe(true);
  });
});
