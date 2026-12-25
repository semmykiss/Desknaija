import { requirePermission } from "@/lib/authz/actor";
import { hasPermission } from "@/lib/authz/policy";
import {
  listCustomModules,
  listCustomModuleRecords,
} from "@/lib/services/custom-modules";
import {
  CustomModulesManager,
  type ModuleItem,
  type RecordItem,
} from "@/components/custom-modules-manager";

export const dynamic = "force-dynamic";

export default async function CustomModulesPage({
  searchParams,
}: {
  searchParams: Promise<{ module?: string }>;
}) {
  const actor = await requirePermission("record.view");
  const { module: moduleSlug } = await searchParams;

  const modules = await listCustomModules(actor);
  const selected = moduleSlug
    ? (modules.find((m) => m.slug === moduleSlug) ?? null)
    : null;

  let records: RecordItem[] = [];
  if (selected) {
    try {
      const res = await listCustomModuleRecords(actor, selected.id, 200);
      records = res.records.map((r) => ({
        id: r.id,
        moduleId: r.moduleId,
        title: r.title,
        data: (r.data ?? {}) as Record<string, unknown>,
        customerId: r.customerId,
        ticketId: r.ticketId,
        customerName: r.customerName,
        ticketNumber: r.ticketNumber,
        createdAt: new Date(r.createdAt).toISOString(),
        updatedAt: new Date(r.updatedAt).toISOString(),
      }));
    } catch {
      records = [];
    }
  }

  const moduleItems: ModuleItem[] = modules.map((m) => ({
    id: m.id,
    name: m.name,
    slug: m.slug,
    description: m.description,
    icon: m.icon,
    fields: m.fields,
    isActive: m.isActive,
    position: m.position,
    recordCount: m.recordCount,
  }));

  return (
    <CustomModulesManager
      modules={moduleItems}
      selectedModule={
        selected
          ? (moduleItems.find((m) => m.id === selected.id) ?? null)
          : null
      }
      records={records}
      canManageModules={hasPermission(actor, "customize.manage")}
      canManageRecords={hasPermission(actor, "record.manage")}
    />
  );
}
