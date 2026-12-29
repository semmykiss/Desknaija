import Link from "next/link";
import { requirePermission } from "@/lib/authz/actor";
import { hasPermission } from "@/lib/authz/policy";
import { isFeatureEnabled } from "@/lib/features";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { getTransferOverview } from "@/lib/services/data-transfer";
import {
  DATA_ENTITIES,
  DATA_ENTITY_DEFS,
  type DataEntity,
} from "@/lib/data-transfer";
import {
  DataTransferManager,
  type TransferEntityOption,
} from "@/components/data-transfer-manager";

export const dynamic = "force-dynamic";

export default async function DataTransferPage() {
  const actor = await requirePermission("data.export");
  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, actor.tenantId))
    .limit(1);
  const enabled = isFeatureEnabled("importExport", tenant?.settings);

  if (!enabled) {
    return (
      <div className="space-y-5">
        <h1 className="font-display text-[2rem] font-normal tracking-[-0.015em] text-foreground">Import / Export</h1>
        <div className="rounded-xl border border-border bg-muted/40 p-6 text-sm text-muted-foreground">
          Import / export is not enabled for this workspace. Ask an admin to
          turn on the
          <code className="mx-1 rounded bg-muted px-1.5 py-0.5 text-foreground">
            importExport
          </code>
          feature flag in{""}
          <Link
            href="/dashboard/settings"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            Settings → Modules
          </Link>
          .
        </div>
      </div>
    );
  }

  const overview = await getTransferOverview(actor);
  const entities: TransferEntityOption[] = DATA_ENTITIES.map(
    (entity: DataEntity) => {
      const def = DATA_ENTITY_DEFS[entity];
      return {
        entity,
        label: def.label,
        plural: def.plural,
        description: def.description,
        count: overview.counts[entity],
        canExport: hasPermission(actor, def.viewPermission),
        canImport: hasPermission(actor, def.managePermission),
      };
    },
  );

  return (
    <DataTransferManager
      entities={entities}
      jobs={overview.jobs}
      canExport={hasPermission(actor, "data.export")}
      canImport={hasPermission(actor, "data.import")}
    />
  );
}
