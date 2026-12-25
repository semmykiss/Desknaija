import { NextResponse } from "next/server";
import { guardActor, errorResponse } from "@/lib/authz/http";
import { hasPermission } from "@/lib/authz/policy";
import {
  getTransferOverview,
  requireTransferEnabled,
} from "@/lib/services/data-transfer";

/** Import/export overview: entity counts and recent transfer history. */
export async function GET() {
  const guard = await guardActor();
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  if (
    !hasPermission(actor, "data.export") &&
    !hasPermission(actor, "data.import")
  ) {
    return NextResponse.json(
      { error: "Missing permission: data.export" },
      { status: 403 },
    );
  }
  try {
    await requireTransferEnabled(actor.tenantId);
    return NextResponse.json(await getTransferOverview(actor));
  } catch (e) {
    return errorResponse(e);
  }
}
