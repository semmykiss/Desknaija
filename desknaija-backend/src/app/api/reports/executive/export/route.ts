/**
 * Executive Report exports.
 *
 * `GET /api/reports/executive/export?format=pdf|xlsx|pptx&period=monthly&date=2026-12-28`
 *
 * All three formats are rendered from the exact same `ExecutiveReport`
 * service as the on-screen page, so the numbers, branding and period always
 * match. PDF is board-ready, PPTX is a presentation deck, and XLSX is a
 * well-formatted data backup workbook.
 */
import { guardPermission } from "@/lib/authz/http";
import {
  getExecutiveReport,
  parseExecutiveParams,
} from "@/lib/services/executive-report";
import { loadBrandLogo } from "@/lib/executive-brand";
import { renderExecutivePdf } from "@/lib/executive-pdf";
import { renderExecutiveXlsx } from "@/lib/executive-xlsx";
import { renderExecutivePptx } from "@/lib/executive-pptx";

const FORMATS = new Set(["pdf", "xlsx", "pptx"]);

export async function GET(request: Request) {
  const guard = await guardPermission("report.executive");
  if (!guard.ok) return guard.response;

  const url = new URL(request.url);
  const format = (url.searchParams.get("format") ?? "pdf").toLowerCase();
  if (!FORMATS.has(format)) {
    return new Response(
      JSON.stringify({ error: "Unsupported export format. Use pdf, xlsx or pptx." }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  const params = parseExecutiveParams(url.searchParams);

  try {
    const report = await getExecutiveReport(guard.actor, params);
    if (report.meta.period !== params.period) {
      return new Response(
        JSON.stringify({ error: "Invalid reporting period." }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }

    const logo = await loadBrandLogo(report.brand.logoUrl);
    let file: Buffer;
    let contentType: string;
    if (format === "pdf") {
      file = await renderExecutivePdf(report, logo);
      contentType = "application/pdf";
    } else if (format === "xlsx") {
      file = await renderExecutiveXlsx(report, logo);
      contentType =
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    } else {
      file = await renderExecutivePptx(report, logo);
      contentType =
        "application/vnd.openxmlformats-officedocument.presentationml.presentation";
    }

    const filename = `desknaija-executive-${params.period}-${report.meta.from}-to-${report.meta.to}.${format}`;
    return new Response(new Uint8Array(file), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Content-Length": String(file.length),
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Executive report export failed", error);
    return new Response(
      JSON.stringify({ error: "Unable to generate the executive report export" }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
}
