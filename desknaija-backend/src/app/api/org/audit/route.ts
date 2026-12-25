import { NextResponse } from "next/server";
import { guardTenantPermission } from "@/lib/authz/http";
import { listAudit } from "@/lib/services/rbac";

/** Audit log (tenant scope only). The log is append-only at the database level. */
export async function GET(req: Request) {
  const guard = await guardTenantPermission("audit.view");
  if (!guard.ok) return guard.response;
  const { searchParams } = new URL(req.url);
  const limit = Math.min(
    200,
    Math.max(1, Number(searchParams.get("limit") ?? 100) || 100),
  );
  const rows = await listAudit(guard.actor.tenantId, limit);
  return NextResponse.json({ entries: rows });
}
