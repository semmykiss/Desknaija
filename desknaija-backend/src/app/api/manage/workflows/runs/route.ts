import { NextResponse } from "next/server";
import { errorResponse, guardPermission } from "@/lib/authz/http";
import { listWorkflowRuns } from "@/lib/services/workflows";

/** Workflow run ledger, newest first; filter by workflowId or ticketId. */
export async function GET(req: Request) {
  const guard = await guardPermission("workflow.view");
  if (!guard.ok) return guard.response;
  const url = new URL(req.url);
  try {
    const rows = await listWorkflowRuns(guard.actor, {
      workflowId: url.searchParams.get("workflowId"),
      ticketId: url.searchParams.get("ticketId"),
      limit: Number(url.searchParams.get("limit") ?? 50) || 50,
    });
    return NextResponse.json({ rows });
  } catch (e) {
    return errorResponse(e);
  }
}
