import { requireAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { slaPolicies, tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { getSettings } from "@/lib/settings";
import { SlaManager } from "@/components/sla-manager";

export const dynamic = "force-dynamic";

export default async function SlaPage() {
  const user = await requireAdmin();
  const [policies, tenantRow] = await Promise.all([
    db.select().from(slaPolicies).where(eq(slaPolicies.tenantId, user.tenantId)).orderBy(slaPolicies.createdAt),
    db.select().from(tenants).where(eq(tenants.id, user.tenantId)).limit(1),
  ]);
  const settings = getSettings(tenantRow[0]?.settings);

  return (
    <SlaManager
      policies={policies.map((p) => ({
        id: p.id, name: p.name, description: p.description, firstResponseMinutes: p.firstResponseMinutes,
        resolutionMinutes: p.resolutionMinutes, targets: p.targets ?? {}, businessHoursOnly: p.businessHoursOnly,
        pauseOnPending: p.pauseOnPending, isDefault: p.isDefault,
      }))}
      businessHours={settings.businessHours}
      holidays={settings.holidays}
    />
  );
}
