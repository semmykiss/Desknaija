import { NextResponse } from "next/server";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import {
  deleteWorkflow,
  getWorkflow,
  updateWorkflow,
} from "@/lib/services/workflows";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  const guard = await guardPermission("workflow.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json({ row: await getWorkflow(guard.actor, id) });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  const guard = await guardPermission("workflow.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    return NextResponse.json({
      row: await updateWorkflow(guard.actor, id, body),
    });
  } catch (e) {
    return errorResponse(e);
  }
}

/**
 * Deletes a workflow. Run history is kept (workflow_id becomes null) so the
 * ledger survives rule deletion, matching the automation-rule behaviour.
 */
export async function DELETE(_req: Request, { params }: Params) {
  const guard = await guardPermission("workflow.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    await deleteWorkflow(guard.actor, id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
