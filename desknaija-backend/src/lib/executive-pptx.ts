import PptxGenJS from "pptxgenjs";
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

const INK = "202B36";
const MUTED = "56636F";
const LIGHT = "F3F5F7";
const BORDER = "DCE2E8";
const WHITE = "FFFFFF";
const GREEN = "1F8A5B";
const RED = "BE3A3A";

const PALETTE = ["315D79", "6B8FA8", "B08D57", "7FA88B", "C97373", "8B8FA8", "4B6A7D"];

function cleanHex(hex: string, fallback = "315D79"): string {
  const c = hex.replace(/^#/, "").trim();
  return /^[0-9a-f]{6}$/i.test(c) ? c.toUpperCase() : fallback;
}

function blend(hex: string, ratio: number, target = "FFFFFF"): string {
  const c = cleanHex(hex);
  const t = cleanHex(target);
  const rgb = [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16));
  const targetRgb = [0, 2, 4].map((i) => parseInt(t.slice(i, i + 2), 16));
  const out = rgb.map((v, i) => Math.round(v + (targetRgb[i] - v) * ratio));
  return out.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
}

function clip(text: string, max = 90): string {
  const s = String(text ?? "");
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function tableColWidths(
  columns: string[],
  rows: (string | number | null)[][],
  totalWidth: number,
  numeric?: number[],
): number[] {
  const weights = columns.map((col, ci) => {
    const longest = Math.max(
      col.length,
      ...rows.slice(0, 40).map((r) => String(r[ci] ?? "").length),
    );
    if (numeric?.includes(ci)) return Math.min(10, Math.max(5, longest * 0.7));
    return Math.min(34, Math.max(8, longest));
  });
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  return weights.map((w) => (w / sum) * totalWidth);
}

export async function renderExecutivePptx(
  report: ExecutiveReport,
  logo: BrandLogo,
): Promise<Buffer> {
  const pptx = new PptxGenJS();
  const accent = cleanHex(report.brand.accentColor);
  const accentSoft = blend(accent, 0.86);
  const accentMid = blend(accent, 0.45);
  const chartColors = [accent, "6B8FA8", "B08D57", "7FA88B", "C97373", "8B8FA8"];

  pptx.layout = "LAYOUT_WIDE";
  pptx.author = report.brand.brandName;
  pptx.company = report.brand.name;
  pptx.subject = `${report.title} - ${report.meta.periodLabel} - ${report.meta.label}`;
  pptx.title = `${report.title} - ${report.brand.brandName}`;
  pptx.theme = {
    headFontFace: "Calibri",
    bodyFontFace: "Calibri",
  };

  const W = 13.333;
  const H = 7.5;
  const M = 0.6;
  const CW = W - M * 2;
  let pageNo = 0;

  const logoData = logo?.dataUrl ?? null;

  function chrome(slide: PptxGenJS.Slide, dark = false) {
    pageNo += 1;
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: W,
      h: 0.1,
      fill: { color: accent },
      line: { color: accent, width: 0 },
    });
    slide.addShape(pptx.ShapeType.line, {
      x: M,
      y: H - 0.42,
      w: CW,
      h: 0,
      line: { color: dark ? blend(accent, 0.6) : BORDER, width: 0.75 },
    });
    slide.addText(
      `${report.brand.footer}  ·  ${report.brand.brandName}`,
      {
        x: M,
        y: H - 0.36,
        w: CW * 0.8,
        h: 0.24,
        fontSize: 8,
        color: dark ? "DDE4EA" : MUTED,
        fontFace: "Calibri",
        margin: 0,
      },
    );
    slide.addText(String(pageNo), {
      x: W - M - 0.6,
      y: H - 0.36,
      w: 0.6,
      h: 0.24,
      fontSize: 8,
      color: dark ? "DDE4EA" : MUTED,
      align: "right",
      fontFace: "Calibri",
      margin: 0,
    });
  }

  function newSlide() {
    const slide = pptx.addSlide();
    slide.background = { color: WHITE };
    chrome(slide);
    return slide;
  }

  function slideTitle(
    slide: PptxGenJS.Slide,
    title: string,
    subtitle?: string,
    eyebrow?: string,
  ) {
    if (eyebrow) {
      slide.addText(eyebrow.toUpperCase(), {
        x: M,
        y: 0.34,
        w: CW - 1.8,
        h: 0.24,
        fontSize: 9,
        bold: true,
        color: accent,
        charSpacing: 1.2,
        margin: 0,
      });
    }
    slide.addText(title, {
      x: M,
      y: eyebrow ? 0.56 : 0.36,
      w: CW - 1.8,
      h: 0.55,
      fontSize: 25,
      bold: true,
      color: INK,
      fontFace: "Calibri",
      margin: 0,
      fit: "shrink",
    });
    if (subtitle) {
      slide.addText(subtitle, {
        x: M,
        y: eyebrow ? 1.12 : 0.96,
        w: CW,
        h: 0.36,
        fontSize: 11,
        color: MUTED,
        margin: 0,
        fit: "shrink",
      });
    }
    if (logoData) {
      slide.addImage({
        data: logoData,
        x: W - M - 1.35,
        y: 0.38,
        sizing: { type: "contain", w: 1.35, h: 0.46 },
      });
    }
  }

  function addKpiCards(
    slide: PptxGenJS.Slide,
    kpis: ExecKpi[],
    x: number,
    y: number,
    w: number,
    opts: { cols?: number; cardH?: number; gap?: number; compact?: boolean } = {},
  ): number {
    const cols = opts.cols ?? 4;
    const gap = opts.gap ?? 0.14;
    const cardH = opts.cardH ?? 0.95;
    const cardW = (w - gap * (cols - 1)) / cols;
    kpis.forEach((k, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const cx = x + col * (cardW + gap);
      const cy = y + row * (cardH + gap);
      slide.addShape(pptx.ShapeType.roundRect, {
        x: cx,
        y: cy,
        w: cardW,
        h: cardH,
        rectRadius: 0.06,
        fill: { color: LIGHT },
        line: { color: BORDER, width: 0.75 },
      });
      slide.addShape(pptx.ShapeType.rect, {
        x: cx,
        y: cy,
        w: 0.055,
        h: cardH,
        fill: { color: accent },
        line: { color: accent, width: 0 },
      });
      slide.addText(clip(k.label.toUpperCase(), 34), {
        x: cx + 0.14,
        y: cy + 0.09,
        w: cardW - 0.22,
        h: 0.22,
        fontSize: opts.compact ? 7 : 7.5,
        bold: true,
        color: MUTED,
        charSpacing: 0.4,
        margin: 0,
        fit: "shrink",
      });
      slide.addText(formatExecKpiValue(k.value, k.format), {
        x: cx + 0.14,
        y: cy + 0.3,
        w: cardW - 0.22,
        h: cardH * 0.36,
        fontSize: opts.compact ? 17 : 19,
        bold: true,
        color: INK,
        margin: 0,
        fit: "shrink",
      });
      const growth = k.growth;
      const favorable =
        growth !== null &&
        k.goodDirection !== "neutral" &&
        ((k.goodDirection === "up" && growth >= 0) ||
          (k.goodDirection === "down" && growth <= 0));
      const foot =
        growth !== null
          ? `${formatExecGrowth(growth)} vs previous`
          : clip(k.sub ?? "", 44);
      slide.addText(foot, {
        x: cx + 0.14,
        y: cy + cardH - 0.28,
        w: cardW - 0.22,
        h: 0.2,
        fontSize: opts.compact ? 7.5 : 8,
        color:
          growth === null
            ? MUTED
            : k.goodDirection === "neutral"
              ? MUTED
              : favorable
                ? GREEN
                : RED,
        bold: growth !== null && favorable,
        margin: 0,
        fit: "shrink",
      });
    });
    const rows = Math.ceil(kpis.length / cols);
    return y + rows * cardH + (rows - 1) * gap;
  }

  function bulletList(
    slide: PptxGenJS.Slide,
    items: string[],
    x: number,
    y: number,
    w: number,
    h: number,
    opts: { color?: string; size?: number; bulletColor?: string } = {},
  ) {
    if (!items.length) return;
    const paragraphs = items.map((item) => ({
      text: item,
      options: {
        bullet: { code: "25CF" },
        breakLine: true,
        paraSpaceAfter: 5,
      },
    }));
    slide.addText(paragraphs, {
      x,
      y,
      w,
      h,
      fontSize: opts.size ?? 11,
      color: opts.color ?? INK,
      fontFace: "Calibri",
      valign: "top",
      margin: 0,
      fit: "shrink",
      lineSpacingMultiple: 1.05,
    });
  }

  /* -------------------------------- Title slide --------------------------- */
  {
    const slide = pptx.addSlide();
    slide.background = { color: accent };
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: H - 0.5,
      w: W,
      h: 0.12,
      fill: { color: accentMid },
      line: { color: accentMid, width: 0 },
    });
    // decorative blocks
    slide.addShape(pptx.ShapeType.rect, {
      x: W - 3.4,
      y: 0,
      w: 3.4,
      h: H - 0.5,
      fill: { color: accentMid, transparency: 55 },
      line: { color: accentMid, width: 0 },
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: W - 2.2,
      y: 0,
      w: 2.2,
      h: H - 0.5,
      fill: { color: blend(accent, 0.18), transparency: 25 },
      line: { color: accent, width: 0 },
    });

    if (logoData) {
      slide.addShape(pptx.ShapeType.roundRect, {
        x: M,
        y: 0.55,
        w: 1.85,
        h: 0.82,
        rectRadius: 0.08,
        fill: { color: WHITE },
        line: { color: WHITE, width: 0 },
      });
      slide.addImage({
        data: logoData,
        x: M + 0.14,
        y: 0.67,
        sizing: { type: "contain", w: 1.57, h: 0.58 },
      });
    }
    slide.addText(report.brand.brandName, {
      x: M + (logoData ? 2.08 : 0),
      y: 0.72,
      w: CW * 0.6,
      h: 0.46,
      fontSize: 16,
      bold: true,
      color: WHITE,
      margin: 0,
      fit: "shrink",
    });
    if (report.brand.tagline) {
      slide.addText(report.brand.tagline, {
        x: M + (logoData ? 2.08 : 0),
        y: 1.12,
        w: CW * 0.6,
        h: 0.25,
        fontSize: 9.5,
        color: blend(WHITE, 0.2, accent),
        margin: 0,
      });
    }

    slide.addText("EXECUTIVE REPORT", {
      x: M,
      y: 2.6,
      w: CW - 2.6,
      h: 0.45,
      fontSize: 13,
      bold: true,
      color: blend(WHITE, 0.25, accent),
      charSpacing: 3,
      margin: 0,
    });
    slide.addText(report.meta.periodLabel.replace(" Report", ""), {
      x: M,
      y: 3.05,
      w: CW - 2.8,
      h: 1.1,
      fontSize: 54,
      bold: true,
      color: WHITE,
      margin: 0,
      fit: "shrink",
    });
    slide.addText(report.meta.label, {
      x: M,
      y: 4.25,
      w: CW - 3,
      h: 0.5,
      fontSize: 20,
      color: blend(WHITE, 0.15, accent),
      margin: 0,
    });
    slide.addText(
      `Compare to ${report.meta.previousLabel}  ·  ${report.meta.from} to ${report.meta.to}`,
      {
        x: M,
        y: 4.85,
        w: CW - 3,
        h: 0.3,
        fontSize: 11,
        color: blend(WHITE, 0.3, accent),
        margin: 0,
      },
    );

    slide.addShape(pptx.ShapeType.line, {
      x: M,
      y: 5.5,
      w: 5.5,
      h: 0,
      line: { color: blend(WHITE, 0.45, accent), width: 1 },
    });
    slide.addText(
      `Prepared for Executive Leadership\nPrepared by ${report.meta.generatedBy.name} · ${report.brand.name}`,
      {
        x: M,
        y: 5.66,
        w: CW - 3,
        h: 0.7,
        fontSize: 11,
        color: WHITE,
        margin: 0,
        lineSpacingMultiple: 1.3,
      },
    );
    slide.addText("CONFIDENTIAL", {
      x: W - 2.45,
      y: H - 0.95,
      w: 2,
      h: 0.3,
      fontSize: 9,
      bold: true,
      color: WHITE,
      align: "right",
      charSpacing: 1.5,
      margin: 0,
    });
  }

  /* ---------------------------- Executive summary ------------------------- */
  {
    const slide = newSlide();
    slideTitle(
      slide,
      "Executive summary",
      `${report.meta.periodLabel} · ${report.meta.label}${report.meta.filters.departmentName ? ` · ${report.meta.filters.departmentName}` : ""}${report.meta.filters.agentName ? ` · ${report.meta.filters.agentName}` : ""}`,
      report.headline.eyebrow,
    );
    slide.addText(report.headline.summary, {
      x: M,
      y: 1.55,
      w: CW,
      h: 0.58,
      fontSize: 11.5,
      color: MUTED,
      margin: 0,
      fit: "shrink",
      lineSpacingMultiple: 1.15,
    });

    const shown = report.kpis.slice(0, 8);
    const kpiEnd = addKpiCards(slide, shown, M, 2.2, CW, {
      cols: 4,
      cardH: 1.0,
      gap: 0.14,
    });
    // Highlights at the bottom, in two columns.
    const listY = Math.min(kpiEnd + 0.18, 4.72);
    slide.addText("HIGHLIGHTS", {
      x: M,
      y: listY,
      w: 5.8,
      h: 0.25,
      fontSize: 9.5,
      bold: true,
      color: GREEN,
      charSpacing: 1,
      margin: 0,
    });
    const highlightItems = report.headline.highlights.slice(0, 4);
    const half = Math.ceil(highlightItems.length / 2);
    bulletList(slide, highlightItems.slice(0, half), M, listY + 0.3, 5.85, 1.55, { size: 10 });
    bulletList(slide, highlightItems.slice(half), M + 6.1, listY + 0.3, 5.85, 1.55, { size: 10 });
  }

  /* ------------------------- Risks & recommendations ---------------------- */
  {
    const slide = newSlide();
    slideTitle(
      slide,
      "Risks, watch items & recommended actions",
      "What needs leadership attention and the actions proposed for the next period.",
      "Executive brief",
    );
    const colW = (CW - 0.35) / 2;
    // Left card: concerns
    slide.addShape(pptx.ShapeType.roundRect, {
      x: M,
      y: 1.6,
      w: colW,
      h: 4.55,
      rectRadius: 0.08,
      fill: { color: "FCF4F4" },
      line: { color: "EBC7C7", width: 0.75 },
    });
    slide.addText("RISKS & WATCH ITEMS", {
      x: M + 0.25,
      y: 1.8,
      w: colW - 0.5,
      h: 0.28,
      fontSize: 10,
      bold: true,
      color: RED,
      charSpacing: 1,
      margin: 0,
    });
    bulletList(slide, report.headline.concerns, M + 0.25, 2.2, colW - 0.5, 3.75, {
      size: 12,
      color: INK,
    });

    // Right card: recommendations
    slide.addShape(pptx.ShapeType.roundRect, {
      x: M + colW + 0.35,
      y: 1.6,
      w: colW,
      h: 4.55,
      rectRadius: 0.08,
      fill: { color: accentSoft },
      line: { color: blend(accent, 0.7), width: 0.75 },
    });
    slide.addText("RECOMMENDED ACTIONS", {
      x: M + colW + 0.6,
      y: 1.8,
      w: colW - 0.5,
      h: 0.28,
      fontSize: 10,
      bold: true,
      color: accent,
      charSpacing: 1,
      margin: 0,
    });
    bulletList(slide, report.headline.recommendations, M + colW + 0.6, 2.2, colW - 0.5, 3.75, {
      size: 12,
      color: INK,
    });
  }

  /* --------------------------------- Agenda ------------------------------- */
  {
    const slide = newSlide();
    slideTitle(
      slide,
      "Report agenda",
      "A complete view across every operational module for the reporting period.",
      "Contents",
    );
    const items = report.sections;
    const perCol = Math.ceil(items.length / 2);
    const colW = (CW - 0.4) / 2;
    items.forEach((s, i) => {
      const col = Math.floor(i / perCol);
      const row = i % perCol;
      const x = M + col * (colW + 0.4);
      const y = 1.66 + row * 0.72;
      slide.addText(String(i + 1).padStart(2, "0"), {
        x,
        y,
        w: 0.55,
        h: 0.45,
        fontSize: 18,
        bold: true,
        color: accentMid,
        margin: 0,
      });
      slide.addText(s.title, {
        x: x + 0.62,
        y: y - 0.02,
        w: colW - 0.62,
        h: 0.28,
        fontSize: 13,
        bold: true,
        color: INK,
        margin: 0,
        fit: "shrink",
      });
      slide.addText(clip(s.summary, 120), {
        x: x + 0.62,
        y: y + 0.26,
        w: colW - 0.62,
        h: 0.32,
        fontSize: 8.5,
        color: MUTED,
        margin: 0,
        fit: "shrink",
      });
    });
  }

  /* ------------------------------- Sections ------------------------------- */
  function addSeriesChart(slide: PptxGenJS.Slide, s: ExecSeries, x: number, y: number, w: number, h: number) {
    if (!s.labels.length || !s.series.length) {
      slide.addText("No activity recorded in this period.", {
        x,
        y,
        w,
        h,
        fontSize: 10,
        italic: true,
        color: MUTED,
        margin: 0,
      });
      return;
    }
    const data = s.series.map((ser, idx) => ({
      name: ser.name,
      labels: s.labels.map((l) => clip(l, 16)),
      values: ser.values,
    }));
    slide.addChart(pptx.ChartType.bar, data, {
      x,
      y,
      w,
      h,
      barDir: "col",
      barGrouping: "clustered",
      barGapWidthPct: 55,
      chartColors,
      showLegend: s.series.length > 1,
      legendPos: "b",
      legendFontSize: 8,
      catAxisLabelFontSize: 7,
      catAxisLabelColor: MUTED,
      valAxisLabelFontSize: 7,
      valAxisLabelColor: MUTED,
      valGridLine: { color: BORDER, style: "solid", size: 0.5 },
      catGridLine: { style: "none" },
      showValue: false,
      border: { color: BORDER, pt: 0.75 },
      plotArea: { fill: { color: WHITE } },
      title: s.title,
      showTitle: true,
      titleFontSize: 10,
      titleColor: INK,
      titleAlign: "left",
    });
  }

  function addBreakdownChart(
    slide: PptxGenJS.Slide,
    b: ExecBreakdown,
    x: number,
    y: number,
    w: number,
    h: number,
    kind: "bar" | "doughnut" = "bar",
  ) {
    const items = b.items.filter((i) => i.value > 0)
    const shown = kind === "doughnut" ? items.slice(0, 6) : items.slice(0, 8);
    if (!shown.length) {
      slide.addText("No records for this period.", {
        x,
        y,
        w,
        h,
        fontSize: 10,
        italic: true,
        color: MUTED,
        margin: 0,
      });
      return;
    }
    const data = [
      {
        name: b.title,
        labels: shown.map((it) => clip(it.label, 18)),
        values: shown.map((it) => it.value),
      },
    ];
    if (kind === "doughnut") {
      slide.addChart(pptx.ChartType.doughnut, data, {
        x,
        y,
        w,
        h,
        chartColors,
        holeSize: 55,
        showLegend: true,
        legendPos: "r",
        legendFontSize: 8,
        showPercent: true,
        showValue: false,
        dataLabelFontSize: 7,
        dataLabelColor: WHITE,
        title: b.title,
        showTitle: true,
        titleFontSize: 10,
        titleColor: INK,
        titleAlign: "left",
      });
    } else {
      slide.addChart(pptx.ChartType.bar, data, {
        x,
        y,
        w,
        h,
        barDir: "bar",
        barGrouping: "clustered",
        barGapWidthPct: 50,
        chartColors,
        showLegend: false,
        showValue: true,
        dataLabelFontSize: 7,
        dataLabelColor: MUTED,
        catAxisLabelFontSize: 8,
        catAxisLabelColor: INK,
        valAxisLabelFontSize: 7,
        valAxisLabelColor: MUTED,
        valGridLine: { color: BORDER, style: "solid", size: 0.5 },
        border: { color: BORDER, pt: 0.75 },
        plotArea: { fill: { color: WHITE } },
        title: b.title,
        showTitle: true,
        titleFontSize: 10,
        titleColor: INK,
        titleAlign: "left",
      });
    }
  }

  function addTableSlides(sectionTitle: string, table: ExecTable) {
    if (!table.rows.length) return;
    const rowsPerSlide = table.columns.length > 8 ? 9 : 11;
    const chunks: (string | number | null)[][][] = [];
    for (let i = 0; i < table.rows.length; i += rowsPerSlide) {
      chunks.push(table.rows.slice(i, i + rowsPerSlide));
    }
    chunks.forEach((chunk, ci) => {
      const slide = newSlide();
      slideTitle(
        slide,
        table.title,
        `${sectionTitle}${table.description ? ` · ${table.description}` : ""}${chunks.length > 1 ? ` · ${ci + 1}/${chunks.length}` : ""}`,
        "Detailed data",
      );
      const header: PptxGenJS.TableRow = table.columns.map((col, idx) => ({
        text: clip(col, 26),
        options: {
          bold: true,
          color: WHITE,
          fill: { color: accent },
          fontSize: table.columns.length > 8 ? 7 : 8,
          align: table.numericColumns?.includes(idx) ? "right" : "left",
          valign: "middle",
        },
      }));
      const body: PptxGenJS.TableRow[] = chunk.map((r, ridx) =>
        table.columns.map((_, idx) => {
          const raw = r[idx];
          const isNum = typeof raw === "number";
          return {
            text: clip(raw === null || raw === undefined ? "" : String(raw), 70),
            options: {
              color: INK,
              fill: { color: ridx % 2 === 1 ? LIGHT : WHITE },
              fontSize: table.columns.length > 8 ? 7 : 8,
              align: table.numericColumns?.includes(idx) || isNum ? "right" : "left",
              valign: "middle",
            },
          };
        }),
      );
      const widths = tableColWidths(table.columns, chunk, CW, table.numericColumns);
      slide.addTable([header, ...body], {
        x: M,
        y: 1.55,
        w: CW,
        colW: widths,
        rowH: table.columns.length > 8 ? 0.34 : 0.38,
        border: { type: "solid", pt: 0.5, color: BORDER },
        fontFace: "Calibri",
        valign: "middle",
        margin: 0.05,
      });
      slide.addText(
        `Showing ${ci * rowsPerSlide + 1}-${ci * rowsPerSlide + chunk.length} of ${table.rows.length} rows. Full data set available in the Excel backup.`,
        {
          x: M,
          y: H - 0.78,
          w: CW,
          h: 0.25,
          fontSize: 8,
          italic: true,
          color: MUTED,
          margin: 0,
        },
      );
    });
  }

  function addSectionOverview(section: ExecSection) {
    const slide = newSlide();
    slideTitle(slide, section.title, section.summary, report.meta.periodLabel);

    let cursorY = 1.56;
    if (section.kpis.length) {
      const kpis = section.kpis.slice(0, 8);
      const end = addKpiCards(slide, kpis, M, cursorY, CW, {
        cols: 4,
        cardH: 0.86,
        gap: 0.12,
        compact: true,
      });
      cursorY = end + 0.2;
    }

    const bottomH = H - 0.55 - cursorY;
    const insightW = 4.25;
    const visualW = CW - insightW - 0.25;

    if (section.series.length) {
      addSeriesChart(slide, section.series[0], M, cursorY, visualW, Math.max(2.0, bottomH));
    } else if (section.breakdowns.length) {
      addBreakdownChart(
        slide,
        section.breakdowns[0],
        M,
        cursorY,
        visualW,
        Math.max(2.0, bottomH),
        "bar",
      );
    } else {
      // fall back to a big callout of the first KPI
      slide.addShape(pptx.ShapeType.roundRect, {
        x: M,
        y: cursorY,
        w: visualW,
        h: Math.max(1.9, bottomH - 0.1),
        rectRadius: 0.08,
        fill: { color: accentSoft },
        line: { color: BORDER, width: 0.5 },
      });
      slide.addText(section.title, {
        x: M + 0.3,
        y: cursorY + 0.35,
        w: visualW - 0.6,
        h: 0.5,
        fontSize: 18,
        bold: true,
        color: accent,
        margin: 0,
      });
      slide.addText(section.summary, {
        x: M + 0.3,
        y: cursorY + 0.95,
        w: visualW - 0.6,
        h: Math.max(0.9, bottomH - 1.3),
        fontSize: 11,
        color: INK,
        margin: 0,
        fit: "shrink",
      });
    }

    // Insights panel on the right
    const ix = M + visualW + 0.25;
    slide.addShape(pptx.ShapeType.roundRect, {
      x: ix,
      y: cursorY,
      w: insightW,
      h: Math.max(1.95, bottomH),
      rectRadius: 0.06,
      fill: { color: LIGHT },
      line: { color: BORDER, width: 0.75 },
    });
    slide.addText("KEY OBSERVATIONS", {
      x: ix + 0.2,
      y: cursorY + 0.16,
      w: insightW - 0.4,
      h: 0.24,
      fontSize: 9,
      bold: true,
      color: accent,
      charSpacing: 1,
      margin: 0,
    });
    bulletList(
      slide,
      section.insights.length ? section.insights : [section.summary],
      ix + 0.2,
      cursorY + 0.5,
      insightW - 0.4,
      Math.max(1.2, bottomH - 0.65),
      { size: 10 },
    );
  }

  for (const section of report.sections) {
    if (!section.available) continue;
    addSectionOverview(section);

    // Additional breakdown slides (first breakdown is charted on the overview
    // when there is no series; otherwise include all breakdowns here).
    const breakdownsToChart = section.series.length
      ? section.breakdowns
      : section.breakdowns.slice(1);
    for (let i = 0; i < breakdownsToChart.length; i += 2) {
      const pair = breakdownsToChart.slice(i, i + 2);
      const slide = newSlide();
      slideTitle(
        slide,
        `${section.title} — mix & distribution`,
        "Breakdown of activity for the reporting period.",
        "Segment analysis",
      );
      const colW = pair.length === 1 ? CW : (CW - 0.3) / 2;
      pair.forEach((b, idx) => {
        addBreakdownChart(
          slide,
          b,
          M + idx * (colW + 0.3),
          1.6,
          colW,
          4.9,
          idx === 0 ? "doughnut" : "bar",
        );
      });
    }

    for (const table of section.tables) {
      addTableSlides(section.title, table);
    }
  }

  /* ------------------------------- Closing slide -------------------------- */
  {
    const slide = pptx.addSlide();
    slide.background = { color: accent };
    slide.addShape(pptx.ShapeType.rect, {
      x: W - 3.2,
      y: 0,
      w: 3.2,
      h: H,
      fill: { color: accentMid, transparency: 60 },
      line: { color: accentMid, width: 0 },
    });
    slide.addText("NEXT STEPS", {
      x: M,
      y: 0.9,
      w: CW - 3,
      h: 0.35,
      fontSize: 12,
      bold: true,
      color: blend(WHITE, 0.25, accent),
      charSpacing: 2,
      margin: 0,
    });
    slide.addText("Turning insight into action", {
      x: M,
      y: 1.35,
      w: CW - 3.2,
      h: 0.85,
      fontSize: 34,
      bold: true,
      color: WHITE,
      margin: 0,
      fit: "shrink",
    });
    bulletList(slide, report.headline.recommendations, M, 2.55, CW - 3.4, 3.1, {
      size: 13,
      color: WHITE,
    });
    slide.addText(
      `${report.brand.brandName}  ·  ${report.meta.periodLabel}  ·  ${report.meta.label}`,
      {
        x: M,
        y: H - 0.9,
        w: CW - 3,
        h: 0.3,
        fontSize: 10,
        color: blend(WHITE, 0.25, accent),
        margin: 0,
      },
    );
    slide.addText("CONFIDENTIAL", {
      x: W - 2.6,
      y: H - 0.9,
      w: 2,
      h: 0.3,
      fontSize: 9,
      bold: true,
      color: WHITE,
      align: "right",
      charSpacing: 1.5,
      margin: 0,
    });
  }

  const output = await pptx.write({ outputType: "nodebuffer" });
  if (Buffer.isBuffer(output)) return output;
  if (output instanceof ArrayBuffer) return Buffer.from(output);
  if (typeof output === "string") return Buffer.from(output, "binary");
  return Buffer.from(output as Uint8Array);
}
