import ExcelJS from "exceljs";
import type { BrandLogo } from "@/lib/executive-brand";
import {
  formatExecGrowth,
  formatExecKpiValue,
} from "@/lib/executive-format";
import type {
  ExecBreakdown,
  ExecKpi,
  ExecSection,
  ExecSeries,
  ExecTable,
  ExecutiveReport,
} from "@/lib/services/executive-report";

const INK = "FF202B36";
const MUTED = "FF56636F";
const BORDER = "FFDCE2E8";
const SURFACE = "FFF3F5F7";
const GREEN = "FF1F8A5B";
const RED = "FFBE3A3A";
const WHITE = "FFFFFFFF";

function argb(hex: string, fallback = "FF315D79"): string {
  const clean = hex.replace(/^#/, "").trim();
  if (/^[0-9a-f]{6}$/i.test(clean)) return `FF${clean.toUpperCase()}`;
  return fallback;
}

function blendArgb(accent: string, whiteRatio: number): string {
  const base = argb(accent);
  const rgb = [1, 3, 5].map((i) => parseInt(base.slice(i, i + 2), 16));
  const blended = rgb.map((c) => Math.round(c + (255 - c) * whiteRatio));
  return `FF${blended.map((c) => c.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

function sheetName(raw: string, used: Set<string>): string {
  let name = raw.replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 31) || "Report";
  let n = 2;
  while (used.has(name)) {
    const suffix = ` (${n++})`;
    name = `${name.slice(0, 31 - suffix.length)}${suffix}`;
  }
  used.add(name);
  return name;
}

function kpiNumFmt(format: ExecKpi["format"]): string {
  switch (format) {
    case "pct":
      return '0"%"';
    case "score":
      return "0.0";
    case "currency":
      return "#,##0";
    case "minutes":
      return "#,##0";
    default:
      return "#,##0";
  }
}

function kpiUnit(format: ExecKpi["format"]): string {
  switch (format) {
    case "pct":
      return "%";
    case "score":
      return "out of 5";
    case "currency":
      return "NGN";
    case "minutes":
      return "minutes";
    default:
      return "count";
  }
}

function kpiTrend(k: ExecKpi): string {
  if (k.growth === null) return "—";
  if (k.growth === 0) return "Flat";
  if (k.goodDirection === "neutral") return k.growth > 0 ? "Increased" : "Decreased";
  const favorable =
    (k.goodDirection === "up" && k.growth > 0) ||
    (k.goodDirection === "down" && k.growth < 0);
  return favorable ? "Favourable" : "Unfavourable";
}

export async function renderExecutiveXlsx(
  report: ExecutiveReport,
  logo: BrandLogo,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = report.brand.brandName;
  wb.lastModifiedBy = report.meta.generatedBy.name;
  wb.created = new Date(report.meta.generatedAt);
  wb.modified = new Date(report.meta.generatedAt);
  wb.company = report.brand.name;
  wb.subject = `${report.title} - ${report.meta.periodLabel} - ${report.meta.label}`;
  wb.title = `${report.title} - ${report.brand.brandName}`;
  wb.keywords = "DeskNaija, executive report, support operations";

  const accent = argb(report.brand.accentColor);
  const accentSoft = blendArgb(report.brand.accentColor, 0.88);
  const accentMid = blendArgb(report.brand.accentColor, 0.45);
  const usedNames = new Set<string>();

  const thinBorder: Partial<ExcelJS.Borders> = {
    top: { style: "thin", color: { argb: BORDER } },
    left: { style: "thin", color: { argb: BORDER } },
    bottom: { style: "thin", color: { argb: BORDER } },
    right: { style: "thin", color: { argb: BORDER } },
  };

  function cellText(
    ws: ExcelJS.Worksheet,
    row: number,
    col: number,
    value: string | number,
    opts: {
      bold?: boolean;
      size?: number;
      color?: string;
      fill?: string;
      wrap?: boolean;
      align?: "left" | "center" | "right";
      border?: boolean;
      numFmt?: string;
      italic?: boolean;
    } = {},
  ) {
    const cell = ws.getCell(row, col);
    cell.value = value;
    cell.font = {
      name: "Calibri",
      size: opts.size ?? 10,
      bold: opts.bold ?? false,
      italic: opts.italic ?? false,
      color: { argb: opts.color ?? INK },
    };
    if (opts.fill) {
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: opts.fill } };
    }
    if (opts.border) cell.border = thinBorder;
    cell.alignment = {
      vertical: "middle",
      horizontal: opts.align ?? "left",
      wrapText: opts.wrap ?? false,
    };
    if (opts.numFmt) cell.numFmt = opts.numFmt;
    return cell;
  }

  function mergeText(
    ws: ExcelJS.Worksheet,
    row: number,
    colStart: number,
    colEnd: number,
    value: string,
    opts: Parameters<typeof cellText>[4] & { height?: number } = {},
  ) {
    ws.mergeCells(row, colStart, row, colEnd);
    cellText(ws, row, colStart, value, { ...opts, wrap: opts.wrap ?? true });
    if (opts.height) ws.getRow(row).height = opts.height;
    return ws.getRow(row);
  }

  function writeKpiTable(
    ws: ExcelJS.Worksheet,
    startRow: number,
    kpis: ExecKpi[],
    maxCol: number,
  ): number {
    let row = startRow;
    const headers = [
      "Metric", "Value", "Display", "Previous", "Growth %", "Trend", "Context / Notes",
    ];
    headers.forEach((h, i) => {
      cellText(ws, row, i + 1, h.toUpperCase(), {
        bold: true,
        size: 9,
        color: WHITE,
        fill: accent,
        border: true,
      });
    });
    if (maxCol > headers.length) {
      for (let c = headers.length + 1; c <= maxCol; c++) {
        cellText(ws, row, c, "", { fill: accent, border: true });
      }
    }
    ws.getRow(row).height = 20;
    row += 1;
    kpis.forEach((k, idx) => {
      const bg = idx % 2 === 1 ? SURFACE : WHITE;
      cellText(ws, row, 1, k.label, { bold: true, border: true, fill: bg });
      cellText(ws, row, 2, k.value, {
        border: true,
        fill: bg,
        align: "right",
        numFmt: kpiNumFmt(k.format),
      });
      cellText(ws, row, 3, formatExecKpiValue(k.value, k.format), {
        border: true,
        fill: bg,
        align: "right",
      });
      if (k.previous === null) {
        cellText(ws, row, 4, "—", { border: true, fill: bg, align: "right" });
      } else {
        cellText(ws, row, 4, k.previous, {
          border: true,
          fill: bg,
          align: "right",
          numFmt: kpiNumFmt(k.format),
        });
      }
      if (k.growth === null) {
        cellText(ws, row, 5, "—", { border: true, fill: bg, align: "right" });
      } else {
        const favorable =
          k.goodDirection !== "neutral" &&
          ((k.goodDirection === "up" && k.growth >= 0) ||
            (k.goodDirection === "down" && k.growth <= 0));
        cellText(ws, row, 5, k.growth / 100, {
          border: true,
          fill: bg,
          align: "right",
          numFmt: "+0%;-0%;0%",
          color:
            k.goodDirection === "neutral" ? MUTED : favorable ? GREEN : RED,
          bold: true,
        });
      }
      cellText(ws, row, 6, kpiTrend(k), {
        border: true,
        fill: bg,
        color:
          kpiTrend(k) === "Favourable"
            ? GREEN
            : kpiTrend(k) === "Unfavourable"
              ? RED
              : MUTED,
      });
      cellText(
        ws,
        row,
        7,
        [k.sub, `Previous: ${k.previous !== null ? formatExecKpiValue(k.previous, k.format) : "n/a"}`, `Unit: ${kpiUnit(k.format)}`]
          .filter(Boolean)
          .join(" · "),
        { border: true, fill: bg, wrap: true, color: MUTED, size: 9 },
      );
      if (maxCol > 7) {
        for (let c = 8; c <= maxCol; c++) {
          cellText(ws, row, c, "", { border: true, fill: bg });
        }
      }
      row += 1;
    });
    return row;
  }

  function writeBreakdown(
    ws: ExcelJS.Worksheet,
    startRow: number,
    b: ExecBreakdown,
  ): number {
    let row = startRow;
    const total = b.items.reduce((s, i) => s + i.value, 0);
    mergeText(ws, row, 1, 3, b.title.toUpperCase(), {
      bold: true,
      size: 10,
      color: accent,
    });
    row += 1;
    ["Item", "Count", "Share"].forEach((h, i) => {
      cellText(ws, row, i + 1, h, {
        bold: true,
        size: 9,
        color: WHITE,
        fill: accentMid,
        border: true,
      });
    });
    row += 1;
    b.items.forEach((item, idx) => {
      const bg = idx % 2 === 1 ? SURFACE : WHITE;
      cellText(ws, row, 1, item.label, { border: true, fill: bg });
      cellText(ws, row, 2, item.value, { border: true, fill: bg, align: "right", numFmt: "#,##0" });
      cellText(ws, row, 3, total > 0 ? item.value / total : 0, {
        border: true,
        fill: bg,
        align: "right",
        numFmt: "0%",
      });
      row += 1;
    });
    if (!b.items.length) {
      cellText(ws, row, 1, "No records for this period.", {
        italic: true,
        color: MUTED,
        border: true,
      });
      cellText(ws, row, 2, "", { border: true });
      cellText(ws, row, 3, "", { border: true });
      row += 1;
    }
    return row + 1;
  }

  function writeSeries(ws: ExcelJS.Worksheet, startRow: number, s: ExecSeries): number {
    let row = startRow;
    mergeText(ws, row, 1, 1 + s.series.length, s.title.toUpperCase(), {
      bold: true,
      size: 10,
      color: accent,
    });
    row += 1;
    cellText(ws, row, 1, "Period", {
      bold: true,
      size: 9,
      color: WHITE,
      fill: accentMid,
      border: true,
    });
    s.series.forEach((ser, si) => {
      cellText(ws, row, si + 2, ser.name, {
        bold: true,
        size: 9,
        color: WHITE,
        fill: accentMid,
        border: true,
        align: "right",
      });
    });
    row += 1;
    s.labels.forEach((label, idx) => {
      const bg = idx % 2 === 1 ? SURFACE : WHITE;
      cellText(ws, row, 1, label, { border: true, fill: bg });
      s.series.forEach((ser, si) => {
        cellText(ws, row, si + 2, ser.values[idx] ?? 0, {
          border: true,
          fill: bg,
          align: "right",
          numFmt: "#,##0",
        });
      });
      row += 1;
    });
    if (!s.labels.length) {
      cellText(ws, row, 1, "No activity in this period.", {
        italic: true,
        color: MUTED,
        border: true,
      });
      for (let c = 2; c <= 1 + s.series.length; c++) cellText(ws, row, c, "", { border: true });
      row += 1;
    }
    return row + 1;
  }

  function writeTable(
    ws: ExcelJS.Worksheet,
    startRow: number,
    table: ExecTable,
  ): number {
    let row = startRow;
    const lastCol = Math.max(1, table.columns.length);
    mergeText(ws, row, 1, lastCol, table.title.toUpperCase(), {
      bold: true,
      size: 10,
      color: accent,
    });
    row += 1;
    if (table.description) {
      mergeText(ws, row, 1, lastCol, table.description, {
        italic: true,
        size: 9,
        color: MUTED,
      });
      row += 1;
    }
    table.columns.forEach((col, ci) => {
      cellText(ws, row, ci + 1, col, {
        bold: true,
        size: 9,
        color: WHITE,
        fill: accentMid,
        border: true,
        wrap: true,
        align: table.numericColumns?.includes(ci) ? "right" : "left",
      });
    });
    const headerRow = row;
    row += 1;
    table.rows.forEach((r, ridx) => {
      const bg = ridx % 2 === 1 ? SURFACE : WHITE;
      table.columns.forEach((_, ci) => {
        const raw = r[ci];
        const isNum = typeof raw === "number" && Number.isFinite(raw);
        cellText(ws, row, ci + 1, raw === null || raw === undefined ? "" : raw, {
          border: true,
          fill: bg,
          align: table.numericColumns?.includes(ci) || isNum ? "right" : "left",
          numFmt: isNum
            ? Number.isInteger(raw)
              ? "#,##0"
              : "#,##0.0"
            : undefined,
          wrap: !isNum,
        });
      });
      row += 1;
    });
    if (!table.rows.length) {
      mergeText(ws, row, 1, lastCol, "No records for this period.", {
        italic: true,
        color: MUTED,
        border: true,
      });
      row += 1;
    }
    // Auto-filter covers the table header through final row.
    if (table.rows.length) {
      ws.autoFilter = {
        from: { row: headerRow, column: 1 },
        to: { row: row - 1, column: lastCol },
      };
    }
    return row + 1;
  }

  /* --------------------------------- Cover -------------------------------- */
  const cover = wb.addWorksheet(sheetName("Executive Summary", usedNames), {
    properties: { tabColor: { argb: accent } },
    pageSetup: { orientation: "portrait", fitToPage: true, fitToWidth: 1 },
    views: [{ showGridLines: false }],
  });
  cover.columns = [
    { width: 32 },
    { width: 24 },
    { width: 24 },
    { width: 18 },
    { width: 14 },
    { width: 14 },
    { width: 48 },
  ];

  let logoImageId: number | null = null;
  if (logo && logo.extension !== "webp") {
    try {
      logoImageId = wb.addImage({
        base64: logo.buffer.toString("base64"),
        extension: logo.extension,
      });
    } catch {
      logoImageId = null;
    }
  }

  if (logoImageId !== null) {
    cover.addImage(logoImageId, {
      tl: { col: 0.15, row: 0.2 },
      ext: { width: 140, height: 48 },
    });
    cover.getRow(1).height = 14;
    cover.getRow(2).height = 14;
    cover.getRow(3).height = 14;
  }

  const brandRow = logoImageId !== null ? 5 : 2;
  mergeText(cover, brandRow, 1, 6, report.brand.brandName, {
    bold: true,
    size: 22,
    color: accent,
    height: 32,
  });
  mergeText(cover, brandRow + 1, 1, 6, report.brand.tagline, {
    italic: true,
    size: 10,
    color: MUTED,
  });
  mergeText(cover, brandRow + 3, 1, 6, "EXECUTIVE REPORT", {
    bold: true,
    size: 28,
    color: INK,
    height: 38,
  });
  mergeText(
    cover,
    brandRow + 4,
    1,
    6,
    `${report.meta.periodLabel}  ·  ${report.meta.label}`,
    { size: 13, color: accent, bold: true },
  );

  let row = brandRow + 6;
  const metaPairs: [string, string][] = [
    ["Company", report.brand.name],
    ["Reporting period", `${report.meta.from} to ${report.meta.to}`],
    ["Comparison period", `${report.meta.previousFrom} to ${report.meta.previousTo} (${report.meta.previousLabel})`],
    ["Department filter", report.meta.filters.departmentName ?? "All departments"],
    ["Agent filter", report.meta.filters.agentName ?? "All agents"],
    ["Prepared for", "Executive leadership"],
    ["Prepared by", `${report.meta.generatedBy.name} <${report.meta.generatedBy.email}>`],
    ["Generated at", `${report.meta.generatedAt.slice(0, 19).replace("T", " ")} UTC`],
  ];
  for (const [label, value] of metaPairs) {
    cellText(cover, row, 1, label.length ? label.toUpperCase() : "", {
      bold: true,
      size: 9,
      color: MUTED,
      fill: SURFACE,
      border: true,
    });
    cover.mergeCells(row, 2, row, 6);
    cellText(cover, row, 2, value, { border: true, wrap: true });
    row += 1;
  }

  row += 1;
  mergeText(cover, row, 1, 6, "EXECUTIVE SUMMARY", {
    bold: true,
    size: 12,
    color: accent,
  });
  row += 1;
  mergeText(cover, row, 1, 6, report.headline.summary, {
    size: 11,
    wrap: true,
    height: 56,
    fill: accentSoft,
    border: true,
  });
  row += 2;

  mergeText(cover, row, 1, 7, "KEY PERFORMANCE INDICATORS", {
    bold: true,
    size: 12,
    color: accent,
  });
  row += 1;
  row = writeKpiTable(cover, row, report.kpis, 7);
  row += 1;

  const blocks: [string, string[], string][] = [
    ["HIGHLIGHTS", report.headline.highlights, GREEN],
    ["RISKS & WATCH ITEMS", report.headline.concerns, RED],
    ["RECOMMENDED ACTIONS", report.headline.recommendations, accent],
  ];
  for (const [title, items, color] of blocks) {
    mergeText(cover, row, 1, 6, title, { bold: true, size: 11, color });
    row += 1;
    for (const item of items) {
      mergeText(cover, row, 1, 6, `•  ${item}`, { wrap: true, border: true, height: 30 });
      row += 1;
    }
    row += 1;
  }

  // Contents table
  mergeText(cover, row, 1, 6, "REPORT CONTENTS", {
    bold: true,
    size: 12,
    color: accent,
  });
  row += 1;
  cellText(cover, row, 1, "#", {
    bold: true,
    color: WHITE,
    fill: accent,
    border: true,
  });
  cover.mergeCells(row, 2, row, 6);
  cellText(cover, row, 2, "Section", {
    bold: true,
    color: WHITE,
    fill: accent,
    border: true,
  });
  row += 1;
  report.sections.forEach((s, idx) => {
    cellText(cover, row, 1, idx + 1, { border: true, align: "center", fill: idx % 2 ? SURFACE : WHITE });
    cover.mergeCells(row, 2, row, 6);
    cellText(cover, row, 2, `${s.title} — ${s.summary}`, {
      border: true,
      wrap: true,
      fill: idx % 2 ? SURFACE : WHITE,
    });
    row += 1;
  });

  /* ------------------------------ Data sheets ----------------------------- */
  for (const section of report.sections) {
    const ws = wb.addWorksheet(sheetName(section.title, usedNames), {
      properties: { tabColor: { argb: accent } },
      pageSetup: {
        orientation: "landscape",
        fitToPage: true,
        fitToWidth: 1,
        paperSize: 9,
      },
      views: [{ showGridLines: false }],
    });
    const maxCols = Math.max(
      7,
      ...section.tables.map((t) => t.columns.length),
      ...section.breakdowns.map(() => 3),
      ...section.series.map((s) => 1 + s.series.length),
    );
    const colWidths: number[] = Array.from({ length: maxCols }, (_, i) => (i === 0 ? 34 : 18));

    let r = 1;
    mergeText(ws, r, 1, maxCols, section.title, {
      bold: true,
      size: 20,
      color: accent,
      height: 30,
    });
    r += 1;
    mergeText(ws, r, 1, maxCols, section.summary, {
      size: 11,
      color: MUTED,
      wrap: true,
      height: 38,
      fill: accentSoft,
    });
    r += 2;

    if (section.kpis.length) {
      mergeText(ws, r, 1, maxCols, "KEY METRICS", { bold: true, size: 11, color: accent });
      r += 1;
      r = writeKpiTable(ws, r, section.kpis, maxCols);
      r += 1;
    }

    if (section.insights.length) {
      mergeText(ws, r, 1, maxCols, "KEY OBSERVATIONS", { bold: true, size: 11, color: accent });
      r += 1;
      for (const insight of section.insights) {
        mergeText(ws, r, 1, maxCols, `•  ${insight}`, { wrap: true, border: true, height: 24 });
        r += 1;
      }
      r += 1;
    }

    for (const s of section.series) {
      r = writeSeries(ws, r, s);
    }
    for (const b of section.breakdowns) {
      r = writeBreakdown(ws, r, b);
    }
    for (const t of section.tables) {
      r = writeTable(ws, r, t);
      // widen columns based on table text length
      t.columns.forEach((col, ci) => {
        const longest = Math.max(
          col.length,
          ...t.rows.map((tr) => String(tr[ci] ?? "").length),
        );
        colWidths[ci] = Math.min(
          48,
          Math.max(colWidths[ci] ?? 18, Math.min(46, longest * 0.95 + 2)),
        );
      });
    }
    colWidths.forEach((w, i) => {
      ws.getColumn(i + 1).width = w;
    });
  }

  const data = await wb.xlsx.writeBuffer();
  return Buffer.from(data);
}
