import { NextResponse } from "next/server";
import { guardPermission } from "@/lib/authz/http";
import {
  getExecutiveReport,
  parseExecutiveParams,
} from "@/lib/services/executive-report";

/** JSON feed for the branded Executive Report (same data as exports). */
export async function GET(request: Request) {
  const guard = await guardPermission("report.executive");
  if (!guard.ok) return guard.response;

  const url = new URL(request.url);
  const params = parseExecutiveParams(url.searchParams);
  try {
    const report = await getExecutiveReport(guard.actor, params);
    return NextResponse.json(report, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("Executive report failed", error);
    return NextResponse.json(
      { error: "Unable to generate the executive report" },
      { status: 500 },
    );
  }
}
