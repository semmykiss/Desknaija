import { NextResponse } from "next/server";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import { testWorkflow } from "@/lib/services/workflows";

/**
 * Dry-runs a workflow (saved by `workflowId`, or an inline unsaved
 * definition) against a sample ticket context. Read-only: no writes, no
 * notifications, no ledger rows.
 */
export async function POST(req: Request) {
  const guard = await guardPermission("workflow.manage");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    return NextResponse.json({ result: await testWorkflow(guard.actor, body) });
  } catch (e) {
    return errorResponse(e);
  }
}
