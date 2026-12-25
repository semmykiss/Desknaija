import { NextResponse } from "next/server";
import { errorResponse, guardPermission } from "@/lib/authz/http";
import {
  cancelApprovalRequest,
  getApprovalRequest,
} from "@/lib/services/approvals";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  const guard = await guardPermission("approval.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json({
      row: await getApprovalRequest(guard.actor, id),
    });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Cancels a pending request (requester or approver). */
export async function DELETE(_req: Request, { params }: Params) {
  const guard = await guardPermission("approval.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json({
      row: await cancelApprovalRequest(guard.actor, id),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
