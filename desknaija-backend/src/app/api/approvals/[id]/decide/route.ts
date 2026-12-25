import { NextResponse } from "next/server";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import { decideApprovalRequest } from "@/lib/services/approvals";

type Params = { params: Promise<{ id: string }> };

/** Approves or rejects a pending approval request. */
export async function POST(req: Request, { params }: Params) {
  const guard = await guardPermission("approval.decide");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    return NextResponse.json({
      row: await decideApprovalRequest(guard.actor, id, body),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
