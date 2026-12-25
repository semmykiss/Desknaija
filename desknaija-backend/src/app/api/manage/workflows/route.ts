import { NextResponse } from "next/server";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import { createWorkflow, listWorkflows } from "@/lib/services/workflows";

/** Tenant-scoped workflow list (scoped rows the actor may view). */
export async function GET() {
  const guard = await guardPermission("workflow.view");
  if (!guard.ok) return guard.response;
  try {
    return NextResponse.json({ rows: await listWorkflows(guard.actor) });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Creates a workflow. The full step list is validated before anything is stored. */
export async function POST(req: Request) {
  const guard = await guardPermission("workflow.manage");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const row = await createWorkflow(guard.actor, body);
    return NextResponse.json({ row }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
