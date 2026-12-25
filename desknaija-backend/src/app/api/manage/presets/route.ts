import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import {
  applyIndustryPreset,
  workspacePresets,
} from "@/lib/services/workspace-studio";

/** Industry pack catalogue. */
export async function GET() {
  const guard = await guardPermission("customize.manage");
  if (!guard.ok) return guard.response;
  return NextResponse.json({ presets: workspacePresets() });
}

/** Apply an industry pack (additive + idempotent). */
export async function POST(req: Request) {
  const guard = await guardPermission("customize.manage");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const key = typeof body.key === "string" ? body.key.trim() : "";
  if (!key)
    return NextResponse.json(
      { error: "Preset key is required" },
      { status: 400 },
    );
  try {
    const result = await applyIndustryPreset(guard.actor, key);
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
