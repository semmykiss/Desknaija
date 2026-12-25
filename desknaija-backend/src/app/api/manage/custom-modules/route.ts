import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import {
  createCustomModule,
  listCustomModules,
} from "@/lib/services/custom-modules";

/** List custom modules with record counts. */
export async function GET() {
  const guard = await guardPermission("record.view");
  if (!guard.ok) {
    // Module designers with customize.manage may not hold record.view in custom roles.
    const alt = await guardPermission("customize.manage");
    if (!alt.ok) return guard.response;
    try {
      return NextResponse.json({ modules: await listCustomModules(alt.actor) });
    } catch (e) {
      return errorResponse(e);
    }
  }
  try {
    const modules = await listCustomModules(guard.actor);
    return NextResponse.json({ modules });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Create a custom module definition. */
export async function POST(req: Request) {
  const guard = await guardPermission("customize.manage");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const module = await createCustomModule(guard.actor, body);
    return NextResponse.json({ module }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
