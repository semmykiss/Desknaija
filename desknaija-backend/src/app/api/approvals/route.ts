import { NextResponse } from "next/server";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import {
  createApprovalRequest,
  listApprovalRequests,
} from "@/lib/services/approvals";

/** Approval requests for the tenant; filter by status/ticketId. */
export async function GET(req: Request) {
  const guard = await guardPermission("approval.view");
  if (!guard.ok) return guard.response;
  const url = new URL(req.url);
  try {
    const rows = await listApprovalRequests(guard.actor, {
      status: url.searchParams.get("status"),
      ticketId: url.searchParams.get("ticketId"),
      limit: Number(url.searchParams.get("limit") ?? 100) || 100,
    });
    return NextResponse.json({ rows });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Raises an approval request on a ticket the actor can see. */
export async function POST(req: Request) {
  const guard = await guardPermission("approval.request");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const row = await createApprovalRequest(guard.actor, body);
    return NextResponse.json({ row }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
