import { requirePermission } from "@/lib/authz/actor";
import { listResources } from "@/lib/services/resources";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { getSettings } from "@/lib/settings";
import { SlaManager } from "@/components/sla-manager";

export const dynamic = "force-dynamic";

export default async function SlaPage() {
  const actor = await requirePermission("sla.view");
  const [policies, tenantRow] = await Promise.all([
    listResources("sla-policies", actor),
    db.select().from(tenants).where(eq(tenants.id, actor.tenantId)).limit(1),
  ]);
  const settings = getSettings(tenantRow[0]?.settings);

  return (
    <SlaManager
      policies={policies.map((p: any) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        firstResponseMinutes: p.firstResponseMinutes,
        resolutionMinutes: p.resolutionMinutes,
        targets: p.targets ?? {},
        businessHoursOnly: p.businessHoursOnly,
        pauseOnPending: p.pauseOnPending,
        isDefault: p.isDefault,
      }))}
      businessHours={settings.businessHours}
      holidays={settings.holidays}
    />
  );
}
