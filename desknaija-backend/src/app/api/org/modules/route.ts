import { NextResponse } from "next/server";
import { guardPermission } from "@/lib/authz/http";
import { ACCESS_MODULES, MODULE_PRESETS } from "@/lib/authz/modules";

/** Job-description module catalogue for direct per-agent access assignment. */
export async function GET() {
  const guard = await guardPermission("user.view");
  if (!guard.ok) return guard.response;
  return NextResponse.json({
    modules: ACCESS_MODULES,
    presets: MODULE_PRESETS,
  });
}
