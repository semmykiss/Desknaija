/**
 * Shared HTTP helper for the AI copilot API (A).
 *
 * Routes are gated by RBAC (`ai.use`) AND the per-tenant `aiCopilot` feature
 * flag; the module is dark (404) when the flag is off for the workspace.
 */
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { isFeatureEnabled } from "@/lib/features";

export async function requireAiFeature(
  tenantId: string,
): Promise<NextResponse | null> {
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant || !isFeatureEnabled("aiCopilot", tenant.settings)) {
    return NextResponse.json(
      { error: "Reply suggestions are not enabled for this workspace" },
      { status: 404 },
    );
  }
  return null;
}
