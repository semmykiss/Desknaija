import PDFDocument from "pdfkit";
import type { BrandLogo } from "@/lib/executive-brand";
import {
  asciiSafe,
  formatExecGrowth,
  formatExecKpiValue,
} from "@/lib/executive-format";
import type {
  ExecBreakdown,
  ExecKpi,
  ExecSeries,
  ExecTable,
  ExecutiveReport,
} from "@/lib/services/executive-report";

type RGB = [number, number, number];

function parseHex(hex: string, fallback: RGB): RGB {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return fallback;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function blend(color: RGB, target: RGB, ratio: number): RGB {
  return [
    Math.round(color[0] + (target[0] - color[0]) * ratio),
    Math.round(color[1] + (target[1] - color[1]) * ratio),
    Math.round(color[2] + (target[2] - color[2]) * ratio),
  ];
}

const INK: RGB = [32, 43, 54];
const MUTED: RGB = [86, 99, 111];
const BORDER: RGB = [220, 226, 232];
const SURFACE: RGB = [243, 245, 247];
const WHITE: RGB = [255, 255, 255];
const GREEN: RGB = [31, 138, 91];
const RED: RGB = [190, 58, 58];

function kpiValueText(k: ExecKpi): string {
  return asciiSafe(formatExecKpiValue(k.value, k.format));
}

export async function renderExecutivePdf(
  report: ExecutiveReport,
  logo: BrandLogo,
): Promise<Buffer> {
  const accent = parseHex(report.brand.accentColor, [49, 93, 121]);
  const accentSoft = blend(accent, WHITE, 0.9);
  const accentMid = blend(accent, WHITE, 0.55);

  const doc = new PDFDocument({
    size: "A4",
    margins: { top: 46, bottom: 46, left: 42, right: 42 },
    bufferPages: true,
    info: {
      Title: `${report.title} - ${report.brand.brandName}`,
      Author: report.brand.brandName,
      Subject: `${report.meta.periodLabel} (${report.meta.label})`,
      Creator: "DeskNaija Executive Reports",
    },
  });

  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const completed = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const left = doc.page.margins.left;
  const contentWidth = doc.page.width - left - doc.page.margins.right;
  const bottomLimit = () => doc.page.height - 54;

  function runningHeader() {
    doc.rect(0, 0, doc.page.width, 6).fill(accent);
    doc
      .font("Helvetica-Bold")
      .fontSize(8.5)
      .fillColor(INK)
      .text(asciiSafe(report.brand.brandName), left, 22, {
        width: contentWidth * 0.6,
        lineBreak: false,
      });
    doc
      .font("Helvetica")
      .fontSize(8)
      .fillColor(MUTED)
      .text(
        asciiSafe(`${report.meta.periodLabel} · ${report.meta.label}`),
        left + contentWidth * 0.5,
        22,
        { width: contentWidth * 0.5, align: "right", lineBreak: false },
      );
    doc
      .moveTo(left, 36)
      .lineTo(left + contentWidth, 36)
      .lineWidth(0.5)
      .strokeColor(BORDER)
      .stroke();
    doc.y = 50;
  }

  function newContentPage() {
    doc.addPage();
    runningHeader();
  }

  function ensureSpace(needed: number, onBreak?: () => void): number {
    if (doc.y + needed > bottomLimit()) {
      newContentPage();
      onBreak?.();
    }
    return doc.y;
  }

  function paragraph(
    text: string,
    opts: {
      font?: string;
      size?: number;
      color?: RGB;
      x?: number;
      y?: number;
      width?: number;
      gap?: number;
      align?: "left" | "right" | "center" | "justify";
    } = {},
  ) {
    const x = opts.x ?? left;
    const width = opts.width ?? contentWidth;
    doc
      .font(opts.font ?? "Helvetica")
      .fontSize(opts.size ?? 10)
      .fillColor(opts.color ?? INK)
      .text(asciiSafe(text), x, opts.y ?? doc.y, {
        width,
        align: opts.align ?? "left",
        lineGap: 1.5,
      });
    doc.x = left;
    doc.y += opts.gap ?? 4;
  }

  /* ------------------------------- Cover page ----------------------------- */
  const coverHeight = 250;
  doc.rect(0, 0, doc.page.width, coverHeight).fill(accent);
  doc.rect(0, coverHeight, doc.page.width, 5).fill(accentMid);

  if (logo && (logo.extension === "png" || logo.extension === "jpeg")) {
    try {
      doc.image(logo.buffer, left, 38, { fit: [128, 46], valign: "center" });
      doc
        .font("Helvetica-Bold")
        .fontSize(11)
        .fillColor(WHITE)
        .text(asciiSafe(report.brand.brandName), left, 92, {
          width: contentWidth,
          lineBreak: false,
        });
    } catch {
      doc
        .font("Helvetica-Bold")
        .fontSize(13)
        .fillColor(WHITE)
        .text(asciiSafe(report.brand.brandName), left, 48, { width: contentWidth });
    }
  } else {
    doc
      .font("Helvetica-Bold")
      .fontSize(13)
      .fillColor(WHITE)
      .text(asciiSafe(report.brand.brandName), left, 45, { width: contentWidth });
  }

  doc
    .font("Helvetica-Bold")
    .fontSize(34)
    .fillColor(WHITE)
    .text("Executive Report", left, 132, { width: contentWidth });
  doc
    .font("Helvetica")
    .fontSize(15)
    .fillColor(blend(WHITE, accent, 0.18))
    .text(asciiSafe(`${report.meta.periodLabel}  |  ${report.meta.label}`), left, 178, {
      width: contentWidth,
    });
  if (report.brand.tagline) {
    doc
      .font("Helvetica")
      .fontSize(10)
      .fillColor(blend(WHITE, accent, 0.3))
      .text(asciiSafe(report.brand.tagline), left, 214, { width: contentWidth });
  }

  let y = coverHeight + 34;
  doc.y = y;

  // Meta blocks (2 columns)
  const metaCols: [string, string][][] = [
    [
      ["Company", report.brand.name],
      ["Reporting period", `${report.meta.from} to ${report.meta.to}`],
      [
        "Scope",
        [
          report.meta.filters.departmentName
            ? `Department: ${report.meta.filters.departmentName}`
            : "All departments",
          report.meta.filters.agentName ? `Agent: ${report.meta.filters.agentName}` : "All agents",
        ].join(" · "),
      ],
    ],
    [
      ["Prepared for", "Executive leadership"],
      ["Prepared by", `${report.meta.generatedBy.name} <${report.meta.generatedBy.email}>`],
      ["Generated", `${report.meta.generatedAt.slice(0, 19).replace("T", " ")} UTC`],
    ],
  ];
  const colW = (contentWidth - 24) / 2;
  metaCols.forEach((col, ci) => {
    let my = y;
    const cx = left + ci * (colW + 24);
    for (const [label, value] of col) {
      doc
        .font("Helvetica-Bold")
        .fontSize(7)
        .fillColor(MUTED)
        .text(label.toUpperCase(), cx, my, { width: colW, characterSpacing: 0.6 });
      doc
        .font("Helvetica")
        .fontSize(10)
        .fillColor(INK)
        .text(asciiSafe(value), cx, my + 11, { width: colW });
      my = doc.y + 7;
    }
  });
  doc.y = Math.max(doc.y, y) + 8;

  // Executive summary paragraph
  y = doc.y;
  doc
    .font("Helvetica-Bold")
    .fontSize(13)
    .fillColor(INK)
    .text("Executive summary", left, y, { width: contentWidth });
  y = doc.y + 5;
  doc
    .font("Helvetica")
    .fontSize(10)
    .fillColor(MUTED)
    .text(asciiSafe(report.headline.summary), left, y, {
      width: contentWidth,
      lineGap: 2,
    });
  doc.y += 14;

  // KPI cards 3 columns
  const cardGap = 8;
  const cardCols = 3;
  const cardW = (contentWidth - cardGap * (cardCols - 1)) / cardCols;
  const cardH = 60;
  for (let i = 0; i < report.kpis.length; i += cardCols) {
    const row = report.kpis.slice(i, i + cardCols);
    const rowY = doc.y;
    row.forEach((k, ci) => {
      const cx = left + ci * (cardW + cardGap);
      doc.roundedRect(cx, rowY, cardW, cardH, 4).fill(SURFACE);
      doc.rect(cx, rowY, 3, cardH).fill(accent);
      doc
        .font("Helvetica-Bold")
        .fontSize(6.6)
        .fillColor(MUTED)
        .text(asciiSafe(k.label.toUpperCase()), cx + 10, rowY + 8, {
          width: cardW - 16,
          characterSpacing: 0.4,
        });
      doc
        .font("Helvetica-Bold")
        .fontSize(16)
        .fillColor(INK)
        .text(kpiValueText(k), cx + 10, rowY + 21, { width: cardW - 16 });
      const growth = k.growth;
      const favorable =
        growth !== null &&
        k.goodDirection !== "neutral" &&
        ((k.goodDirection === "up" && growth >= 0) || (k.goodDirection === "down" && growth <= 0));
      doc
        .font("Helvetica")
        .fontSize(7.2)
        .fillColor(
          growth === null ? MUTED : k.goodDirection === "neutral" ? MUTED : favorable ? GREEN : RED,
        )
        .text(
          asciiSafe(growth === null ? k.sub ?? "" : `${formatExecGrowth(growth)} vs previous`),
          cx + 10,
          rowY + 42,
          { width: cardW - 16, height: 13, ellipsis: true },
        );
    });
    doc.y = rowY + cardH + cardGap;
  }

  doc.y += 8;
  ensureSpace(150);

  // Highlights / concerns / recommendations
  const drawBulletBlock = (title: string, items: string[], accentColor: RGB) => {
    ensureSpace(28);
    doc
      .font("Helvetica-Bold")
      .fontSize(10.5)
      .fillColor(accentColor)
      .text(asciiSafe(title), left, doc.y, { width: contentWidth });
    doc.y += 3;
    for (const item of items) {
      const text = asciiSafe(item);
      doc.font("Helvetica").fontSize(9);
      const h = doc.heightOfString(text, { width: contentWidth - 12 });
      ensureSpace(h + 5);
      const iy = doc.y;
      doc.circle(left + 3, iy + 4, 1.6).fill(accentColor);
      doc
        .font("Helvetica")
        .fontSize(9)
        .fillColor(INK)
        .text(text, left + 12, iy, { width: contentWidth - 12, lineGap: 1.5 });
      doc.x = left;
      doc.y = iy + h + 4;
    }
    doc.y += 6;
  };
  drawBulletBlock("Highlights", report.headline.highlights, GREEN);
  drawBulletBlock("Risks & watch items", report.headline.concerns, RED);
  drawBulletBlock("Recommended actions", report.headline.recommendations, accent);

  /* --------------------------------- Helpers ------------------------------ */
  function drawKpiRow(kpis: ExecKpi[], cols = 4) {
    const gap = 8;
    const w = (contentWidth - gap * (cols - 1)) / cols;
    const h = 50;
    for (let i = 0; i < kpis.length; i += cols) {
      const row = kpis.slice(i, i + cols);
      ensureSpace(h + gap);
      const rowY = doc.y;
      row.forEach((k, ci) => {
        const cx = left + ci * (w + gap);
        doc.roundedRect(cx, rowY, w, h, 3).fill(SURFACE);
        doc.rect(cx, rowY, 2.5, h).fill(accent);
        doc
          .font("Helvetica-Bold")
          .fontSize(6.4)
          .fillColor(MUTED)
          .text(asciiSafe(k.label.toUpperCase()), cx + 8, rowY + 7, {
            width: w - 14,
            characterSpacing: 0.3,
            height: 9,
            ellipsis: true,
          });
        doc
          .font("Helvetica-Bold")
          .fontSize(13)
          .fillColor(INK)
          .text(kpiValueText(k), cx + 8, rowY + 19, {
            width: w - 14,
            height: 17,
            ellipsis: true,
          });
        const sub =
          k.growth !== null
            ? `${formatExecGrowth(k.growth)} vs previous (${asciiSafe(formatExecKpiValue(k.previous ?? 0, k.format))})`
            : k.sub ?? "";
        if (sub) {
          doc
            .font("Helvetica")
            .fontSize(6.6)
            .fillColor(MUTED)
            .text(asciiSafe(sub), cx + 8, rowY + 37, {
              width: w - 14,
              height: 9,
              ellipsis: true,
            });
        }
      });
      doc.y = rowY + h + gap;
    }
  }

  function drawSeries(title: string, s: ExecSeries) {
    const chartH = 118;
    ensureSpace(chartH + 38);
    let y0 = doc.y;
    doc
      .font("Helvetica-Bold")
      .fontSize(10)
      .fillColor(INK)
      .text(asciiSafe(title.toUpperCase()), left, y0, { width: contentWidth });
    y0 = doc.y + 4;
    // legend
    let lx = left;
    const palette: RGB[] = [accent, accentMid, blend(accent, INK, 0.35), [176, 141, 87]];
    s.series.forEach((ser, si) => {
      doc.rect(lx, y0 + 1, 7, 7).fill(palette[si % palette.length]);
      doc
        .font("Helvetica")
        .fontSize(7.5)
        .fillColor(MUTED)
        .text(asciiSafe(ser.name), lx + 10, y0, { lineBreak: false });
      lx += doc.widthOfString(asciiSafe(ser.name)) + 26;
    });
    const chartY = y0 + 16;
    const chartBottom = chartY + chartH;
    const n = Math.max(1, s.labels.length);
    const allValues = s.series.flatMap((ser) => ser.values);
    const max = Math.max(1, ...allValues);
    doc
      .moveTo(left, chartBottom)
      .lineTo(left + contentWidth, chartBottom)
      .lineWidth(0.6)
      .strokeColor(BORDER)
      .stroke();
    const groupW = contentWidth / n;
    const barW = Math.max(1, (groupW * 0.66) / Math.max(1, s.series.length));
    for (let i = 0; i < n; i++) {
      const groupX = left + i * groupW + (groupW - barW * s.series.length) / 2;
      s.series.forEach((ser, si) => {
        const value = ser.values[i] ?? 0;
        const h = (value / max) * (chartH - 8);
        if (h > 0) {
          doc
            .rect(groupX + si * barW, chartBottom - h, Math.max(0.8, barW - 0.6), h)
            .fill(palette[si % palette.length]);
        }
      });
      const step = Math.ceil(n / 9);
      if (i % step === 0 || i === n - 1) {
        const label = asciiSafe(s.labels[i] ?? "");
        doc
          .font("Helvetica")
          .fontSize(6)
          .fillColor(MUTED)
          .text(label, left + i * groupW - 10, chartBottom + 4, {
            width: groupW + 20,
            align: "center",
            lineBreak: false,
          });
      }
    }
    doc.y = chartBottom + 22;
  }

  function drawBreakdowns(items: ExecBreakdown[]) {
    if (!items.length) return;
    const gap = 10;
    const cardW = (contentWidth - gap) / 2;
    for (let i = 0; i < items.length; i += 2) {
      const pair = items.slice(i, i + 2);
      const maxRows = Math.max(...pair.map((b) => Math.min(6, b.items.length)));
      const cardH = 24 + Math.max(1, maxRows) * 15 + 6;
      ensureSpace(cardH + 8);
      const top = doc.y;
      pair.forEach((b, ci) => {
        const cx = left + ci * (cardW + gap);
        doc.roundedRect(cx, top, cardW, cardH, 3).strokeColor(BORDER).lineWidth(0.6).stroke();
        doc
          .font("Helvetica-Bold")
          .fontSize(8)
          .fillColor(INK)
          .text(asciiSafe(b.title.toUpperCase()), cx + 9, top + 8, {
            width: cardW - 18,
            characterSpacing: 0.3,
            height: 10,
            ellipsis: true,
          });
        const rows = b.items.slice(0, 6);
        const total = b.items.reduce((sum, it) => sum + it.value, 0) || 1;
        const max = Math.max(1, ...rows.map((r) => r.value));
        rows.forEach((row, ri) => {
          const ry = top + 24 + ri * 15;
          doc
            .font("Helvetica")
            .fontSize(7)
            .fillColor(INK)
            .text(asciiSafe(row.label), cx + 9, ry, {
              width: 82,
              height: 10,
              ellipsis: true,
              lineBreak: false,
            });
          const barX = cx + 94;
          const barMax = cardW - 94 - 38;
          doc.roundedRect(barX, ry + 1, barMax, 6, 2).fill(SURFACE);
          const bw = Math.max(2, (row.value / max) * barMax);
          doc.roundedRect(barX, ry + 1, bw, 6, 2).fill(accent);
          doc
            .font("Helvetica")
            .fontSize(6.8)
            .fillColor(MUTED)
            .text(
              asciiSafe(`${row.value} (${Math.round((row.value / total) * 100)}%)`),
              cx + cardW - 38,
              ry,
              { width: 32, align: "right", lineBreak: false },
            );
        });
      });
      doc.y = top + cardH + 8;
    }
  }

  function drawTable(table: ExecTable) {
    ensureSpace(42);
    doc
      .font("Helvetica-Bold")
      .fontSize(10)
      .fillColor(INK)
      .text(asciiSafe(table.title.toUpperCase()), left, doc.y, { width: contentWidth });
    doc.y += 2;
    if (table.description) {
      doc
        .font("Helvetica")
        .fontSize(8)
        .fillColor(MUTED)
        .text(asciiSafe(table.description), left, doc.y, { width: contentWidth });
      doc.y += 2;
    }
    doc.y += 4;
    if (!table.rows.length) {
      paragraph("No records for this period.", { size: 8.5, color: MUTED, gap: 10 });
      return;
    }

    const colCount = table.columns.length;
    const weights = table.columns.map((col, ci) => {
      const cells = table.rows.map((r) => String(r[ci] ?? ""));
      const longest = Math.max(col.length, ...cells.map((c) => c.length));
      if (table.numericColumns?.includes(ci)) return Math.min(11, Math.max(5, longest * 0.7));
      return Math.min(34, Math.max(7, longest));
    });
    const totalW = weights.reduce((a, b) => a + b, 0) || 1;
    const widths = weights.map((w) => (w / totalW) * contentWidth);
    const fontHeader = 6.8;
    const fontCell = 7.2;
    const pad = 3.2;

    const drawHeader = () => {
      const yH = doc.y;
      const h = 17;
      doc.rect(left, yH, contentWidth, h).fill(accent);
      let x = left;
      table.columns.forEach((col, ci) => {
        doc
          .font("Helvetica-Bold")
          .fontSize(fontHeader)
          .fillColor(WHITE)
          .text(asciiSafe(col.toUpperCase()), x + pad, yH + 5.5, {
            width: widths[ci] - pad * 2,
            height: 10,
            ellipsis: true,
            lineBreak: false,
            align: table.numericColumns?.includes(ci) ? "right" : "left",
          });
        x += widths[ci];
      });
      doc.y = yH + h;
    };

    drawHeader();
    let zebra = false;
    for (const row of table.rows) {
      const cells = table.columns.map((_, ci) => asciiSafe(String(row[ci] ?? "")));
      doc.font("Helvetica").fontSize(fontCell);
      const heights = cells.map(
        (text, ci) =>
          doc.heightOfString(text || " ", {
            width: Math.max(8, widths[ci] - pad * 2),
            lineGap: 1,
          }) + pad * 2,
      );
      const rowH = Math.max(14, Math.min(90, ...heights));
      if (doc.y + rowH > bottomLimit()) {
        newContentPage();
        drawHeader();
        zebra = false;
      }
      const rowY = doc.y;
      if (zebra) doc.rect(left, rowY, contentWidth, rowH).fill(SURFACE);
      let x = left;
      cells.forEach((text, ci) => {
        doc
          .font("Helvetica")
          .fontSize(fontCell)
          .fillColor(INK)
          .text(text, x + pad, rowY + pad, {
            width: Math.max(8, widths[ci] - pad * 2),
            height: rowH - pad * 2,
            ellipsis: true,
            lineGap: 1,
            align: table.numericColumns?.includes(ci) ? "right" : "left",
          });
        x += widths[ci];
      });
      doc
        .moveTo(left, rowY + rowH)
        .lineTo(left + contentWidth, rowY + rowH)
        .lineWidth(0.4)
        .strokeColor(BORDER)
        .stroke();
      doc.y = rowY + rowH;
      zebra = !zebra;
    }
    doc.x = left;
    doc.y += 12;
  }

  /* ------------------------------- Sections ------------------------------- */
  for (const section of report.sections) {
    newContentPage();
    const top = doc.y;
    doc.rect(left, top, 3, 33).fill(accent);
    doc
      .font("Helvetica-Bold")
      .fontSize(18)
      .fillColor(INK)
      .text(asciiSafe(section.title), left + 12, top - 1, { width: contentWidth - 12 });
    doc
      .font("Helvetica")
      .fontSize(9)
      .fillColor(MUTED)
      .text(asciiSafe(section.summary), left + 12, top + 20, {
        width: contentWidth - 12,
        lineGap: 1.5,
      });
    doc.x = left;
    doc.y = Math.max(doc.y, top + 30) + 12;

    if (section.kpis.length) drawKpiRow(section.kpis, 4);
    doc.y += 4;

    if (section.insights.length) {
      ensureSpace(20);
      doc
        .font("Helvetica-Bold")
        .fontSize(8.5)
        .fillColor(accent)
        .text("KEY OBSERVATIONS", left, doc.y, { width: contentWidth, characterSpacing: 0.5 });
      doc.y += 3;
      for (const insight of section.insights) {
        const text = asciiSafe(insight);
        doc.font("Helvetica").fontSize(8.5);
        const h = doc.heightOfString(text, { width: contentWidth - 12 });
        ensureSpace(h + 5);
        const iy = doc.y;
        doc.circle(left + 3, iy + 4, 1.4).fill(accent);
        doc
          .font("Helvetica")
          .fontSize(8.5)
          .fillColor(INK)
          .text(text, left + 12, iy, { width: contentWidth - 12, lineGap: 1.5 });
        doc.x = left;
        doc.y = iy + h + 4;
      }
      doc.y += 6;
    }

    for (const s of section.series) drawSeries(s.title, s);
    drawBreakdowns(section.breakdowns);
    for (const table of section.tables) drawTable(table);
  }

  /* -------------------------------- Footers ------------------------------- */
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const oldBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc
      .moveTo(left, doc.page.height - 34)
      .lineTo(left + contentWidth, doc.page.height - 34)
      .lineWidth(0.5)
      .strokeColor(BORDER)
      .stroke();
    doc
      .font("Helvetica")
      .fontSize(7.2)
      .fillColor(MUTED)
      .text(
        asciiSafe(`${report.brand.footer} · ${report.brand.brandName}`),
        left,
        doc.page.height - 27,
        { width: contentWidth * 0.7, lineBreak: false },
      );
    doc
      .font("Helvetica")
      .fontSize(7.2)
      .fillColor(MUTED)
      .text(`Page ${i - range.start + 1} of ${range.count}`, left + contentWidth * 0.7, doc.page.height - 27, {
        width: contentWidth * 0.3,
        align: "right",
        lineBreak: false,
      });
    doc.page.margins.bottom = oldBottom;
  }

  doc.end();
  return completed;
}
